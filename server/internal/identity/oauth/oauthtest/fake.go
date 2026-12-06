// Package oauthtest is a fake OAuth provider for tests: an httptest server
// that acts as an OpenID Connect provider (authorization, token and JWKS
// endpoints, RS256 ID tokens) and as the GitHub REST API. It is a regular
// package so the identity and api tests can import it, but production code
// must never import it.
package oauthtest

import (
	"crypto/rand"
	"crypto/rsa"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strconv"
	"sync"
	"testing"
	"time"

	"todopia/server/internal/identity/oauth"

	"github.com/go-jose/go-jose/v4"
	"github.com/go-jose/go-jose/v4/jwt"
)

const (
	keyID       = "fake-key-1"
	accessToken = "fake-access-token"
)

// The signing key is shared by every Fake in the process: RSA generation is
// slow and the key protects nothing.
var (
	keyOnce sync.Once
	key     *rsa.PrivateKey
)

func signingKey() *rsa.PrivateKey {
	keyOnce.Do(func() {
		k, err := rsa.GenerateKey(rand.Reader, 2048)
		if err != nil {
			panic(err)
		}
		key = k
	})
	return key
}

// GitHubEmail is one entry of the fake's GET /user/emails.
type GitHubEmail struct {
	Email             string
	Primary, Verified bool
}

// Fake scripts the next login through its exported fields. Set them before the
// token exchange; they are read when the token endpoint is hit. A Fake is not
// safe to reconfigure while a request is in flight.
type Fake struct {
	// Subject is the user's id: the ID token "sub" and the GitHub numeric id,
	// so it must be decimal for GitHub. Default "1001".
	Subject string
	// Email and EmailVerified are the ID token claims. Default
	// "user@example.com", true. For GitHub they define the single primary email
	// unless GitHubEmails is set.
	Email         string
	EmailVerified bool
	// GitHubEmails, when non-nil, is the whole GET /user/emails answer.
	GitHubEmails []GitHubEmail
	// Nonce, when non-empty, replaces the nonce in the ID token. Otherwise the
	// token carries the nonce of the authorization request that minted the code
	// (codes from Code() have none, so such tests must set Nonce).
	Nonce string
	// Audience, when non-empty, replaces the ID token "aud" (default: the
	// client_id sent to the token endpoint).
	Audience string

	srv *httptest.Server

	mu    sync.Mutex
	codes map[string]*grant // outstanding and used codes
}

type grant struct {
	nonce     string
	challenge string // PKCE S256 challenge, empty if the request had none
	used      bool
}

// New starts the fake provider; it stops with the test.
func New(t *testing.T) *Fake {
	t.Helper()
	f := &Fake{
		Subject:       "1001",
		Email:         "user@example.com",
		EmailVerified: true,
		codes:         map[string]*grant{},
	}
	mux := http.NewServeMux()
	mux.HandleFunc("GET /auth", f.handleAuth)
	mux.HandleFunc("POST /token", f.handleToken)
	mux.HandleFunc("GET /jwks", f.handleJWKS)
	mux.HandleFunc("GET /api/user", f.handleGitHubUser)
	mux.HandleFunc("GET /api/user/emails", f.handleGitHubEmails)
	f.srv = httptest.NewServer(mux)
	t.Cleanup(f.srv.Close)
	return f
}

// Endpoints points a provider constructor at the fake.
func (f *Fake) Endpoints() *oauth.Endpoints {
	return &oauth.Endpoints{
		Issuer:   f.srv.URL,
		AuthURL:  f.srv.URL + "/auth",
		TokenURL: f.srv.URL + "/token",
		JWKSURL:  f.srv.URL + "/jwks",
		APIURL:   f.srv.URL + "/api",
	}
}

// Code mints a one-time authorization code. Redeeming it twice makes the token
// endpoint answer 400, like a real provider.
func (f *Fake) Code() string { return f.mint("", "") }

func (f *Fake) mint(nonce, challenge string) string {
	b := make([]byte, 16)
	_, _ = rand.Read(b)
	code := hex.EncodeToString(b)
	f.mu.Lock()
	f.codes[code] = &grant{nonce: nonce, challenge: challenge}
	f.mu.Unlock()
	return code
}

// handleAuth is the authorization endpoint: it approves at once and redirects
// back with a code bound to the request's nonce and PKCE challenge.
func (f *Fake) handleAuth(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	redirect, err := url.Parse(q.Get("redirect_uri"))
	if err != nil || redirect.Scheme == "" {
		http.Error(w, "bad redirect_uri", http.StatusBadRequest)
		return
	}
	if q.Get("code_challenge") != "" && q.Get("code_challenge_method") != "S256" {
		http.Error(w, "bad code_challenge_method", http.StatusBadRequest)
		return
	}
	rq := redirect.Query()
	rq.Set("code", f.mint(q.Get("nonce"), q.Get("code_challenge")))
	rq.Set("state", q.Get("state"))
	redirect.RawQuery = rq.Encode()
	http.Redirect(w, r, redirect.String(), http.StatusFound)
}

func (f *Fake) handleToken(w http.ResponseWriter, r *http.Request) {
	if err := r.ParseForm(); err != nil || r.PostForm.Get("grant_type") != "authorization_code" {
		tokenError(w, "invalid_request")
		return
	}
	clientID := r.PostForm.Get("client_id")
	if id, _, ok := r.BasicAuth(); ok {
		clientID = id
	}

	f.mu.Lock()
	g := f.codes[r.PostForm.Get("code")]
	replayed := g == nil || g.used
	if g != nil {
		g.used = true
	}
	f.mu.Unlock()
	if replayed {
		tokenError(w, "invalid_grant")
		return
	}
	if g.challenge != "" {
		sum := sha256.Sum256([]byte(r.PostForm.Get("code_verifier")))
		if base64.RawURLEncoding.EncodeToString(sum[:]) != g.challenge {
			tokenError(w, "invalid_grant")
			return
		}
	}

	id, err := f.idToken(clientID, g.nonce)
	if err != nil {
		http.Error(w, "sign", http.StatusInternalServerError)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(map[string]any{
		"access_token": accessToken,
		"token_type":   "Bearer",
		"expires_in":   3600,
		"id_token":     id,
	})
}

func tokenError(w http.ResponseWriter, code string) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(http.StatusBadRequest)
	_ = json.NewEncoder(w).Encode(map[string]string{"error": code})
}

func (f *Fake) idToken(clientID, codeNonce string) (string, error) {
	nonce := codeNonce
	if f.Nonce != "" {
		nonce = f.Nonce
	}
	aud := clientID
	if f.Audience != "" {
		aud = f.Audience
	}
	signer, err := jose.NewSigner(
		jose.SigningKey{Algorithm: jose.RS256, Key: signingKey()},
		(&jose.SignerOptions{}).WithType("JWT").WithHeader("kid", keyID),
	)
	if err != nil {
		return "", err
	}
	now := time.Now()
	claims := map[string]any{
		"iss":            f.srv.URL,
		"sub":            f.Subject,
		"aud":            aud,
		"iat":            now.Unix(),
		"exp":            now.Add(time.Hour).Unix(),
		"email":          f.Email,
		"email_verified": f.EmailVerified,
	}
	if nonce != "" {
		claims["nonce"] = nonce
	}
	return jwt.Signed(signer).Claims(claims).Serialize()
}

func (f *Fake) handleJWKS(w http.ResponseWriter, _ *http.Request) {
	set := jose.JSONWebKeySet{Keys: []jose.JSONWebKey{{
		Key: &signingKey().PublicKey, KeyID: keyID, Algorithm: string(jose.RS256), Use: "sig",
	}}}
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(set)
}

func authorized(w http.ResponseWriter, r *http.Request) bool {
	if r.Header.Get("Authorization") != "Bearer "+accessToken {
		http.Error(w, `{"message":"Bad credentials"}`, http.StatusUnauthorized)
		return false
	}
	return true
}

func (f *Fake) handleGitHubUser(w http.ResponseWriter, r *http.Request) {
	if !authorized(w, r) {
		return
	}
	id, err := strconv.ParseInt(f.Subject, 10, 64)
	if err != nil {
		http.Error(w, "Subject must be decimal for GitHub", http.StatusInternalServerError)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(map[string]any{"id": id, "login": "fake-user"})
}

func (f *Fake) handleGitHubEmails(w http.ResponseWriter, r *http.Request) {
	if !authorized(w, r) {
		return
	}
	emails := f.GitHubEmails
	if emails == nil {
		emails = []GitHubEmail{{Email: f.Email, Primary: true, Verified: f.EmailVerified}}
	}
	out := make([]map[string]any, 0, len(emails))
	for _, e := range emails {
		out = append(out, map[string]any{"email": e.Email, "primary": e.Primary, "verified": e.Verified, "visibility": nil})
	}
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(out)
}
