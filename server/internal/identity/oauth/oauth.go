// Package oauth implements the Google, GitHub and LinkedIn sign-in providers.
// It is pure provider plumbing: building the authorization URL and turning an
// authorization code into verified Claims. State, cookies, accounts and
// sessions belong to the callers.
package oauth

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"strings"
	"time"

	"github.com/coreos/go-oidc/v3/oidc"
	"golang.org/x/oauth2"
)

// Claims is what a provider proved about the user.
type Claims struct {
	Subject string // the provider's stable user id
	Email   string // verified and lowercased
}

// ErrEmailUnverified means the provider returned no verified email address.
var ErrEmailUnverified = errors.New("oauth: no verified email")

// Provider is one sign-in provider.
type Provider interface {
	// Name is "google", "github" or "linkedin".
	Name() string
	// AuthURL is the provider URL to redirect the browser to. It carries the
	// S256 PKCE challenge of verifier only when PKCE() is true, and the OIDC
	// nonce only for OIDC providers. selectAccount asks the provider to show its
	// account chooser instead of approving silently (prompt=select_account, a
	// native sign-in, ADR 0044); a provider that does not document it ignores it.
	AuthURL(state, verifier, nonce string, selectAccount bool) string
	// PKCE reports whether the provider is used with PKCE.
	PKCE() bool
	// Exchange redeems the authorization code and returns verified claims. Its
	// errors never contain tokens or response bodies.
	Exchange(ctx context.Context, code, verifier, nonce string) (Claims, error)
}

// Endpoints overrides a provider's URLs; tests point it at oauthtest.Fake. A
// nil *Endpoints selects the production endpoints.
type Endpoints struct {
	Issuer   string // OIDC issuer the ID token must carry
	AuthURL  string
	TokenURL string
	JWKSURL  string
	APIURL   string // GitHub API base URL
}

// httpTimeout bounds every request to a provider; callers' contexts may be
// shorter.
const httpTimeout = 10 * time.Second

// maxBody caps the provider responses we read.
const maxBody = 1 << 20

func newHTTPClient() *http.Client { return &http.Client{Timeout: httpTimeout} }

// oidcProvider serves the providers that return a verifiable ID token.
type oidcProvider struct {
	name string
	cfg  oauth2.Config
	pkce bool
	// prompt says the provider supports prompt=select_account.
	prompt   bool
	verifier *oidc.IDTokenVerifier
	client   *http.Client
}

func newOIDC(name string, id, secret, redirect string, scopes []string, pkce, prompt bool, ep Endpoints) *oidcProvider {
	client := newHTTPClient()
	// The key set outlives any request: it caches keys, and go-oidc uses its
	// context only for configuration (the HTTP client), never for cancellation.
	keys := oidc.NewRemoteKeySet(oidc.ClientContext(context.Background(), client), ep.JWKSURL)
	return &oidcProvider{
		name: name,
		cfg: oauth2.Config{
			ClientID:     id,
			ClientSecret: secret,
			RedirectURL:  redirect,
			Scopes:       scopes,
			Endpoint:     oauth2.Endpoint{AuthURL: ep.AuthURL, TokenURL: ep.TokenURL, AuthStyle: oauth2.AuthStyleInParams},
		},
		pkce:     pkce,
		prompt:   prompt,
		verifier: oidc.NewVerifier(ep.Issuer, keys, &oidc.Config{ClientID: id}),
		client:   client,
	}
}

func (p *oidcProvider) Name() string { return p.name }
func (p *oidcProvider) PKCE() bool   { return p.pkce }

func (p *oidcProvider) AuthURL(state, verifier, nonce string, selectAccount bool) string {
	return p.cfg.AuthCodeURL(state, authOptions(p.pkce, verifier, nonce, selectAccount && p.prompt)...)
}

func (p *oidcProvider) Exchange(ctx context.Context, code, verifier, nonce string) (Claims, error) {
	// The nonce binds the ID token to this login attempt; an empty one would
	// make the check vacuous.
	if nonce == "" {
		return Claims{}, fmt.Errorf("oauth: %s: missing nonce", p.name)
	}
	tok, err := exchange(ctx, &p.cfg, p.client, p.name, code, verifier, p.pkce)
	if err != nil {
		return Claims{}, err
	}
	raw, _ := tok.Extra("id_token").(string)
	if raw == "" {
		return Claims{}, fmt.Errorf("oauth: %s: no id_token in token response", p.name)
	}
	idt, err := p.verifier.Verify(oidc.ClientContext(ctx, p.client), raw)
	if err != nil {
		return Claims{}, fmt.Errorf("oauth: %s: id token: %w", p.name, err)
	}
	if idt.Nonce != nonce {
		return Claims{}, fmt.Errorf("oauth: %s: id token nonce mismatch", p.name)
	}
	var c struct {
		Email         string   `json:"email"`
		EmailVerified flexBool `json:"email_verified"`
	}
	if err := idt.Claims(&c); err != nil {
		return Claims{}, fmt.Errorf("oauth: %s: id token claims: %w", p.name, err)
	}
	email := normalizeEmail(c.Email)
	if !bool(c.EmailVerified) || email == "" {
		return Claims{}, ErrEmailUnverified
	}
	return Claims{Subject: idt.Subject, Email: email}, nil
}

// authOptions builds the authorization-request parameters shared by all
// providers: the S256 challenge when pkce, the OIDC nonce when given, and
// prompt=select_account when selectAccount.
func authOptions(pkce bool, verifier, nonce string, selectAccount bool) []oauth2.AuthCodeOption {
	var opts []oauth2.AuthCodeOption
	if pkce {
		opts = append(opts, oauth2.S256ChallengeOption(verifier))
	}
	if nonce != "" {
		opts = append(opts, oauth2.SetAuthURLParam("nonce", nonce))
	}
	if selectAccount {
		opts = append(opts, oauth2.SetAuthURLParam("prompt", "select_account"))
	}
	return opts
}

// exchange redeems the code. The library's *oauth2.RetrieveError embeds the
// response body, so it is never wrapped: only the status and the provider's
// short error code are kept.
func exchange(ctx context.Context, cfg *oauth2.Config, client *http.Client, name, code, verifier string, pkce bool) (*oauth2.Token, error) {
	var opts []oauth2.AuthCodeOption
	if pkce {
		opts = append(opts, oauth2.VerifierOption(verifier))
	}
	tok, err := cfg.Exchange(context.WithValue(ctx, oauth2.HTTPClient, client), code, opts...)
	if err == nil {
		return tok, nil
	}
	if ctx.Err() != nil {
		return nil, fmt.Errorf("oauth: %s: token exchange: %w", name, ctx.Err())
	}
	var re *oauth2.RetrieveError
	if errors.As(err, &re) {
		if re.ErrorCode != "" {
			return nil, fmt.Errorf("oauth: %s: token exchange rejected (status %d, %s)", name, re.Response.StatusCode, re.ErrorCode)
		}
		return nil, fmt.Errorf("oauth: %s: token exchange rejected (status %d)", name, re.Response.StatusCode)
	}
	return nil, fmt.Errorf("oauth: %s: token exchange failed", name)
}

func normalizeEmail(s string) string { return strings.ToLower(strings.TrimSpace(s)) }

// flexBool reads a JSON boolean, also accepting the string "true" that some
// providers send for email_verified.
type flexBool bool

func (b *flexBool) UnmarshalJSON(data []byte) error {
	var v any
	if err := json.Unmarshal(data, &v); err != nil {
		return err
	}
	switch x := v.(type) {
	case bool:
		*b = flexBool(x)
	case string:
		*b = flexBool(x == "true")
	default:
		*b = false
	}
	return nil
}
