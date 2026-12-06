// Package connect connects and disconnects a Google account (spec 2026-11-27 §5.1, §5.8, §6.5):
// its own OAuth flow (not the sign-in's) with state and PKCE kept in calendar_connect, the ID
// token verified, the granted scopes checked, the refresh token sealed (platform/secretbox, bound to
// the account id) and the account written through the sync engine. Disconnect purges what the
// account brought and queues its token for revocation.
package connect

import (
	"context"
	"crypto/rand"
	"encoding/base64"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"slices"
	"strings"
	"time"

	"github.com/coreos/go-oidc/v3/oidc"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/jackc/pgx/v5/pgxpool"
	"golang.org/x/oauth2"
	"google.golang.org/protobuf/types/known/fieldmaskpb"

	"todopia/server/internal/calendars/diff"
	"todopia/server/internal/calendars/google"
	"todopia/server/internal/planner/calendar"
	"todopia/server/internal/platform/db/q"
	pb "todopia/server/internal/platform/pb/todopia/sync/v1"
	"todopia/server/internal/platform/secretbox"
	"todopia/server/internal/sync/engine"
)

// Result is how a connect ended, for the app's notice (the callback's fragment).
type Result string

// Results of Finish.
const (
	Connected    Result = "connected"
	Denied       Result = "denied"
	AdminBlocked Result = "admin_blocked"
	ScopeMissing Result = "scope_missing"
	Limit        Result = "limit"
	Expired      Result = "expired"
)

// MaxAccounts is how many Google accounts one person may connect (spec §5.1).
const MaxAccounts = 5

// stateTTL is how long a connect may take (spec §6.5).
const stateTTL = 10 * time.Minute

// writeChunk is the most mutations one transaction writes (spec §6.3 step 6: the syncer's 200, measured against the
// lock's 50 ms).
const writeChunk = 200

// ErrNotFound: no such account of this person in this workspace.
var ErrNotFound = errors.New("connect: calendar account not found")

// Jobs makes an account's work due now (the calendars loop).
type Jobs interface {
	MakeDue(ctx context.Context, account uuid.UUID) error
}

// Config builds a Service. The OAuth endpoints default to Google's; Issuer and JWKSURL verify the
// ID token.
type Config struct {
	Pool                   *pgxpool.Pool
	Engine                 *engine.Engine
	Box                    *secretbox.Box
	Jobs                   Jobs
	Now                    func() time.Time
	Log                    *slog.Logger
	ClientID, ClientSecret string
	// RedirectURL is {TP_PUBLIC_ORIGIN}/api/calendars/google/callback.
	RedirectURL                        string
	AuthURL, TokenURL, Issuer, JWKSURL string
}

// Service is the connect flow. Use it by pointer.
type Service struct {
	pool     *pgxpool.Pool
	engine   *engine.Engine
	box      *secretbox.Box
	jobs     Jobs
	now      func() time.Time
	log      *slog.Logger
	oauth    oauth2.Config
	verifier *oidc.IDTokenVerifier
	client   *http.Client
}

// New builds the service.
func New(c Config) *Service {
	authURL, tokenURL, issuer, jwks := c.AuthURL, c.TokenURL, c.Issuer, c.JWKSURL
	if authURL == "" {
		authURL, tokenURL, issuer, jwks = google.DefaultAuthURL, google.DefaultTokenURL, "https://accounts.google.com", "https://www.googleapis.com/oauth2/v3/certs"
	}
	log := c.Log
	if log == nil {
		log = slog.Default()
	}
	client := &http.Client{Timeout: 15 * time.Second}
	keys := oidc.NewRemoteKeySet(oidc.ClientContext(context.Background(), client), jwks)
	return &Service{
		pool: c.Pool, engine: c.Engine, box: c.Box, jobs: c.Jobs, now: c.Now, log: log, client: client,
		oauth: oauth2.Config{ClientID: c.ClientID, ClientSecret: c.ClientSecret, RedirectURL: c.RedirectURL,
			Scopes:   []string{oidc.ScopeOpenID, "email", google.ScopeCalendar},
			Endpoint: oauth2.Endpoint{AuthURL: authURL, TokenURL: tokenURL, AuthStyle: oauth2.AuthStyleInParams}},
		verifier: oidc.NewVerifier(issuer, keys, &oidc.Config{ClientID: c.ClientID}),
	}
}

func pgu(u uuid.UUID) pgtype.UUID { return pgtype.UUID{Bytes: u, Valid: true} }

// Begin starts a connect for user in ws and returns Google's consent URL (offline access, consent
// and the account chooser every time, so the refresh token comes and a work account can be picked).
func (s *Service) Begin(ctx context.Context, user, ws uuid.UUID) (string, error) {
	b := make([]byte, 32)
	if _, err := rand.Read(b); err != nil {
		return "", fmt.Errorf("connect: state: %w", err)
	}
	state, verifier := base64.RawURLEncoding.EncodeToString(b), oauth2.GenerateVerifier()
	if err := q.New(s.pool).InsertCalendarConnect(ctx, q.InsertCalendarConnectParams{State: state, UserID: pgu(user),
		WorkspaceID: pgu(ws), Verifier: verifier, ExpiresAt: pgtype.Timestamptz{Time: s.now().Add(stateTTL), Valid: true}}); err != nil {
		return "", fmt.Errorf("connect: store state: %w", err)
	}
	return s.oauth.AuthCodeURL(state, oauth2.AccessTypeOffline, oauth2.S256ChallengeOption(verifier),
		oauth2.SetAuthURLParam("prompt", "consent select_account"), oauth2.SetAuthURLParam("include_granted_scopes", "true")), nil
}

// Finish completes a connect from Google's callback for the session's user. A state that is
// unknown, used, late or another user's is Expired; Google's error is Denied (AdminBlocked for a
// Workspace admin's policy). Errors are infrastructure failures (the exchange, the database).
func (s *Service) Finish(ctx context.Context, sessionUser uuid.UUID, state, code, googleErr string) (Result, error) {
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
	tok, err := s.oauth.Exchange(oidc.ClientContext(ctx, s.client), code, oauth2.VerifierOption(row.Verifier))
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
	idt, err := s.verifier.Verify(oidc.ClientContext(ctx, s.client), rawID)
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
	acc, res, err := s.store(ctx, user, ws, idt.Subject, claims.Email, tok.RefreshToken, scopes)
	if err != nil || res != Connected {
		return res, err
	}
	if err := s.jobs.MakeDue(ctx, acc); err != nil {
		s.log.Warn("calendar connect: making the first sync due failed", "account", acc, "err", err)
	}
	return Connected, nil
}

// store creates the account (or refreshes the one of the same Google subject) in one transaction:
// the synced row, its sealed token and its first list job.
func (s *Service) store(ctx context.Context, user, ws uuid.UUID, subject, email, refresh, scopes string) (uuid.UUID, Result, error) {
	var acc uuid.UUID
	res := Connected
	err := s.engine.ApplySystemFn(ctx, ws, func(ctx context.Context, tx *engine.SystemTx) error {
		qs := tx.Queries()
		existing, err := qs.CalendarAccountBySubject(ctx, q.CalendarAccountBySubjectParams{UserID: pgu(user),
			Provider: calendar.ProviderGoogle, Subject: subject})
		found := err == nil && uuid.UUID(existing.WorkspaceID.Bytes) == ws
		if err != nil && !errors.Is(err, pgx.ErrNoRows) {
			return fmt.Errorf("connect: find account: %w", err)
		}
		if found {
			acc = uuid.UUID(existing.AccountID.Bytes)
		} else {
			n, err := qs.CountUserCalendarAccounts(ctx, pgu(user))
			if err != nil {
				return fmt.Errorf("connect: count accounts: %w", err)
			}
			if n >= MaxAccounts {
				res = Limit
				return nil
			}
			if acc, err = uuid.NewV7(); err != nil {
				return err
			}
		}
		sealed, keyID, err := s.box.Seal([]byte(refresh), acc[:])
		if err != nil {
			return err
		}
		m := &pb.Mutation{Entity: pb.EntityKind_ENTITY_KIND_CALENDAR_ACCOUNT, Id: acc.String(),
			Patch: &pb.Mutation_CalendarAccount{CalendarAccount: &pb.CalendarAccount{UserId: user.String(),
				Provider: pb.CalendarProvider_CALENDAR_PROVIDER_GOOGLE, Email: email,
				State: pb.CalendarAccountState_CALENDAR_ACCOUNT_STATE_OK}}}
		if found {
			m.Op, m.Mask = pb.Op_OP_UPDATE, &fieldmaskpb.FieldMask{Paths: []string{"email", "state"}}
		} else {
			m.Op, m.Mask = pb.Op_OP_CREATE, &fieldmaskpb.FieldMask{Paths: []string{"user_id", "provider", "email", "state"}}
		}
		if err := tx.Apply(ctx, []*pb.Mutation{m}); err != nil {
			return err
		}
		if found {
			err = qs.UpdateCalendarAccountToken(ctx, q.UpdateCalendarAccountTokenParams{AccountID: pgu(acc),
				RefreshToken: sealed, TokenKeyID: keyID, Scopes: scopes})
		} else {
			err = qs.InsertCalendarAccountSecret(ctx, q.InsertCalendarAccountSecretParams{AccountID: pgu(acc), UserID: pgu(user),
				Provider: calendar.ProviderGoogle, Subject: subject, RefreshToken: sealed, TokenKeyID: keyID, Scopes: scopes})
		}
		if err != nil {
			return fmt.Errorf("connect: store token: %w", err)
		}
		return qs.UpsertCalendarJob(ctx, q.UpsertCalendarJobParams{TargetID: pgu(acc), Kind: "list", WorkspaceID: pgu(ws),
			AccountID: pgu(acc), DueAt: pgtype.Timestamptz{Time: s.now(), Valid: true}})
	})
	if err != nil {
		return uuid.Nil, "", err
	}
	return acc, res, nil
}

// Disconnect removes user's account from ws (spec §5.8): its events are purged in chunks, then its
// calendars and the account, whose token goes to the revocation outbox in the same transaction (the
// loop revokes it at Google). The push channels are left to expire: the webhook ignores channels it
// no longer knows. ErrNotFound when the account is not the user's in ws.
func (s *Service) Disconnect(ctx context.Context, ws, user, account uuid.UUID) error {
	qs := q.New(s.pool)
	a, err := qs.GetCalendarAccount(ctx, pgu(account))
	if errors.Is(err, pgx.ErrNoRows) || (err == nil && (uuid.UUID(a.WorkspaceID.Bytes) != ws || uuid.UUID(a.UserID.Bytes) != user)) {
		return ErrNotFound
	}
	if err != nil {
		return fmt.Errorf("connect: load account: %w", err)
	}
	cals, err := qs.CalendarIDsOfAccount(ctx, pgu(account))
	if err != nil {
		return fmt.Errorf("connect: calendars: %w", err)
	}
	events, err := qs.ExternalEventIDsOfCalendars(ctx, cals)
	if err != nil {
		return fmt.Errorf("connect: events: %w", err)
	}
	purge := func(kind pb.EntityKind, ids []pgtype.UUID) []*pb.Mutation {
		out := make([]*pb.Mutation, len(ids))
		for i, id := range ids {
			out[i] = &pb.Mutation{Entity: kind, Id: uuid.UUID(id.Bytes).String(), Op: pb.Op_OP_PURGE}
		}
		return out
	}
	for _, chunk := range diff.Chunks(purge(pb.EntityKind_ENTITY_KIND_EXTERNAL_EVENT, events), writeChunk) {
		if err := s.engine.ApplySystemFn(ctx, ws, func(ctx context.Context, tx *engine.SystemTx) error {
			if err := tx.Apply(ctx, chunk); err != nil {
				return err
			}
			return redactPurged(ctx, tx.Queries(), ws, chunk)
		}); err != nil {
			return fmt.Errorf("connect: purge events: %w", err)
		}
	}
	return s.engine.ApplySystemFn(ctx, ws, func(ctx context.Context, tx *engine.SystemTx) error {
		qs := tx.Queries()
		// Under the lock: a concurrent disconnect may have removed the account meanwhile.
		if _, err := qs.GetCalendarAccount(ctx, pgu(account)); errors.Is(err, pgx.ErrNoRows) {
			return ErrNotFound
		} else if err != nil {
			return fmt.Errorf("connect: load account: %w", err)
		}
		// An account without a token (worker dev-calendar-seed) has nothing to revoke.
		sec, err := qs.GetCalendarAccountSecret(ctx, pgu(account))
		switch {
		case errors.Is(err, pgx.ErrNoRows):
		case err != nil:
			return fmt.Errorf("connect: load token: %w", err)
		default:
			if err := qs.EnqueueCalendarRevocation(ctx, q.EnqueueCalendarRevocationParams{AccountID: pgu(account), Provider: sec.Provider,
				RefreshToken: sec.RefreshToken, TokenKeyID: sec.TokenKeyID}); err != nil {
				return fmt.Errorf("connect: queue revocation: %w", err)
			}
		}
		if err := qs.DeleteCalendarJobsOfAccount(ctx, pgu(account)); err != nil {
			return fmt.Errorf("connect: delete jobs: %w", err)
		}
		// Read again under the workspace lock: a sync may have added a calendar or events since.
		cals, err := qs.CalendarIDsOfAccount(ctx, pgu(account))
		if err != nil {
			return fmt.Errorf("connect: calendars: %w", err)
		}
		left, err := qs.ExternalEventIDsOfCalendars(ctx, cals)
		if err != nil {
			return fmt.Errorf("connect: events: %w", err)
		}
		muts := append(purge(pb.EntityKind_ENTITY_KIND_EXTERNAL_EVENT, left), purge(pb.EntityKind_ENTITY_KIND_EXTERNAL_CALENDAR, cals)...)
		muts = append(muts, &pb.Mutation{Entity: pb.EntityKind_ENTITY_KIND_CALENDAR_ACCOUNT, Id: account.String(), Op: pb.Op_OP_PURGE})
		if err := tx.Apply(ctx, muts); err != nil {
			return err
		}
		if err := redactPurged(ctx, qs, ws, muts); err != nil {
			return err
		}
		return qs.NotifyCalendarJobs(ctx)
	})
}

// redactPurged drops the content of the purged external rows' earlier changes (spec §5.8, §8), in the purge's own
// transaction: nothing of a dropped or disconnected meeting stays in the change log.
func redactPurged(ctx context.Context, qs *q.Queries, ws uuid.UUID, muts []*pb.Mutation) error {
	if len(muts) == 0 {
		return nil
	}
	entities := make([]int16, 0, 3)
	ids := make([]pgtype.UUID, 0, len(muts))
	for _, m := range muts {
		if !slices.Contains(entities, int16(m.Entity)) {
			entities = append(entities, int16(m.Entity))
		}
		ids = append(ids, pgtype.UUID{Bytes: uuid.MustParse(m.Id), Valid: true})
	}
	if _, err := qs.RedactExternalChanges(ctx, q.RedactExternalChangesParams{WorkspaceID: pgtype.UUID{Bytes: ws, Valid: true}, Entities: entities, Ids: ids}); err != nil {
		return fmt.Errorf("redact purged changes: %w", err)
	}
	return nil
}
