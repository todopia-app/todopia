package connect

import (
	"context"
	"crypto/rand"
	"encoding/base64"
	"errors"
	"fmt"
	"net/http"
	"strings"
	"time"

	"github.com/coreos/go-oidc/v3/oidc"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
	"golang.org/x/oauth2"

	"todopia/server/internal/calendars/google"
	"todopia/server/internal/planner/calendar"
	"todopia/server/internal/platform/db/q"
)

// googleFlow is Google's OAuth client of the connect (not the sign-in's flow).
type googleFlow struct {
	oauth    oauth2.Config
	verifier *oidc.IDTokenVerifier
	client   *http.Client
}

// newGoogleFlow is nil without an OAuth client: connecting Google is off then.
func newGoogleFlow(c Config) *googleFlow {
	if c.ClientID == "" {
		return nil
	}
	authURL, tokenURL, issuer, jwks := c.AuthURL, c.TokenURL, c.Issuer, c.JWKSURL
	if authURL == "" {
		authURL, tokenURL, issuer, jwks = google.DefaultAuthURL, google.DefaultTokenURL, "https://accounts.google.com", "https://www.googleapis.com/oauth2/v3/certs"
	}
	client := &http.Client{Timeout: 15 * time.Second}
	keys := oidc.NewRemoteKeySet(oidc.ClientContext(context.Background(), client), jwks)
	return &googleFlow{client: client,
		oauth: oauth2.Config{ClientID: c.ClientID, ClientSecret: c.ClientSecret, RedirectURL: c.RedirectURL,
			Scopes:   []string{oidc.ScopeOpenID, "email", google.ScopeCalendar},
			Endpoint: oauth2.Endpoint{AuthURL: authURL, TokenURL: tokenURL, AuthStyle: oauth2.AuthStyleInParams}},
		verifier: oidc.NewVerifier(issuer, keys, &oidc.Config{ClientID: c.ClientID}),
	}
}

// Begin starts a connect for user in ws and returns Google's consent URL (offline access, consent
// and the account chooser every time, so the refresh token comes and a work account can be picked).
func (s *Service) Begin(ctx context.Context, user, ws uuid.UUID) (string, error) {
	if s.google == nil {
		return "", ErrOff
	}
	b := make([]byte, 32)
	if _, err := rand.Read(b); err != nil {
		return "", fmt.Errorf("connect: state: %w", err)
	}
	state, verifier := base64.RawURLEncoding.EncodeToString(b), oauth2.GenerateVerifier()
	if err := q.New(s.pool).InsertCalendarConnect(ctx, q.InsertCalendarConnectParams{State: state, UserID: pgu(user),
		WorkspaceID: pgu(ws), Verifier: verifier, ExpiresAt: pgtype.Timestamptz{Time: s.now().Add(stateTTL), Valid: true}}); err != nil {
		return "", fmt.Errorf("connect: store state: %w", err)
	}
	return s.google.oauth.AuthCodeURL(state, oauth2.AccessTypeOffline, oauth2.S256ChallengeOption(verifier),
		oauth2.SetAuthURLParam("prompt", "consent select_account"), oauth2.SetAuthURLParam("include_granted_scopes", "true")), nil
}

// Finish completes a connect from Google's callback for the session's user. A state that is
// unknown, used, late or another user's is Expired; Google's error is Denied (AdminBlocked for a
// Workspace admin's policy). Errors are infrastructure failures (the exchange, the database).
func (s *Service) Finish(ctx context.Context, sessionUser uuid.UUID, state, code, googleErr string) (Result, error) {
	if s.google == nil {
		return "", ErrOff
	}
	row, err := q.New(s.pool).TakeCalendarConnect(ctx, state)
	switch {
	case errors.Is(err, pgx.ErrNoRows):
		return Expired, nil
	case err != nil:
		return "", fmt.Errorf("connect: take state: %w", err)
	case uuid.UUID(row.UserID.Bytes) != sessionUser || !s.now().Before(row.ExpiresAt.Time):
		return Expired, nil
	case googleErr == "admin_policy_enforced":
		return AdminBlocked, nil
	case googleErr != "" || code == "":
		return Denied, nil
	}
	tok, err := s.google.oauth.Exchange(oidc.ClientContext(ctx, s.google.client), code, oauth2.VerifierOption(row.Verifier))
	if err != nil {
		var re *oauth2.RetrieveError
		if errors.As(err, &re) && re.ErrorCode == "invalid_grant" {
			return Expired, nil
		}
		return "", fmt.Errorf("connect: code exchange: %w", err)
	}
	scopes, _ := tok.Extra("scope").(string)
	if !strings.Contains(" "+scopes+" ", " "+google.ScopeCalendar+" ") {
		return ScopeMissing, nil
	}
	rawID, _ := tok.Extra("id_token").(string)
	idt, err := s.google.verifier.Verify(oidc.ClientContext(ctx, s.google.client), rawID)
	if err != nil {
		return "", fmt.Errorf("connect: id token: %w", err)
	}
	var claims struct {
		Email string `json:"email"`
	}
	if err := idt.Claims(&claims); err != nil || idt.Subject == "" {
		return "", fmt.Errorf("connect: id token claims: %v", err)
	}
	if tok.RefreshToken == "" {
		return "", errors.New("connect: Google gave no refresh token")
	}
	user, ws := uuid.UUID(row.UserID.Bytes), uuid.UUID(row.WorkspaceID.Bytes)
	return s.connected(ctx, user, ws, grant{provider: calendar.ProviderGoogle, subject: idt.Subject, email: claims.Email,
		secret: tok.RefreshToken, scopes: scopes})
}
