// Package googletest is a fake Google for the calendars block's tests (ADR 0045): OAuth (an
// authorization endpoint that approves at once or answers a scripted error, a token endpoint for
// codes with PKCE and for refresh tokens, a JWKS, revocation) and the Calendar API the client uses
// (the calendar list and events with sync tokens, paging and 410, watch and stop, scripted
// failures). It lives in a non-test package so the block's and the API's tests can import it;
// production code must never import it.
package googletest

import (
	"crypto/rand"
	"crypto/rsa"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"net/url"
	"sort"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/go-jose/go-jose/v4"
	"github.com/go-jose/go-jose/v4/jwt"
)

// ScopeCalendar is the calendar scope the fake grants unless Scopes says otherwise.
const ScopeCalendar = "https://www.googleapis.com/auth/calendar.readonly"

const keyID = "fake-google-key"

// Channel is a push channel the fake was asked to make or stop.
type Channel struct {
	ID, Token, Address, ResourceID string
	Calendar                       string // "" for the calendar list's channel
	Expiration                     time.Time
}

type item struct {
	data    map[string]any
	version int
	deleted bool
}

type collection struct {
	version int
	items   map[string]*item
	// floor: sync tokens older than this answer 410.
	floor int
}

func newCollection() *collection { return &collection{items: map[string]*item{}} }

type grant struct{ challenge string }

// Server is the fake. Script it through its methods and exported fields before the requests.
type Server struct {
	// Subject and Email are the next connected account's ID token claims.
	Subject, Email string
	// Scopes is the granted scope string of the next code exchange (default: openid email and the
	// calendar scope).
	Scopes string
	// AuthError, when set, makes the authorization endpoint return to the app with error=AuthError.
	AuthError string
	// Clock is the fake's time (channel expiries); time.Now when nil.
	Clock func() time.Time

	srv *httptest.Server
	key *rsa.PrivateKey

	mu        sync.Mutex
	codes     map[string]grant
	refresh   map[string]bool   // live refresh tokens
	access    map[string]string // access token → its refresh token
	revoked   []string
	list      *collection
	events    map[string]*collection
	failures  []failure
	watches   []Channel
	stopped   []Channel
	requests  []string
	pageLimit int
}

type failure struct {
	path   string
	status int
	reason string
	left   int
}

// New starts the fake; it stops with the test.
func New(t testing.TB) *Server {
	t.Helper()
	key, err := rsa.GenerateKey(rand.Reader, 2048)
	if err != nil {
		t.Fatal(err)
	}
	s := &Server{Subject: "google-sub-1", Email: "work@example.com", key: key, codes: map[string]grant{},
		refresh: map[string]bool{}, access: map[string]string{}, list: newCollection(), events: map[string]*collection{}}
	mux := http.NewServeMux()
	mux.HandleFunc("GET /auth", s.handleAuth)
	mux.HandleFunc("POST /token", s.handleToken)
	mux.HandleFunc("POST /revoke", s.handleRevoke)
	mux.HandleFunc("GET /jwks", s.handleJWKS)
	mux.HandleFunc("GET /calendar/v3/users/me/calendarList", s.handleList)
	mux.HandleFunc("POST /calendar/v3/users/me/calendarList/watch", s.handleWatch)
	mux.HandleFunc("GET /calendar/v3/calendars/{cal}/events", s.handleEvents)
	mux.HandleFunc("POST /calendar/v3/calendars/{cal}/events/watch", s.handleWatch)
	mux.HandleFunc("POST /calendar/v3/channels/stop", s.handleStop)
	s.srv = httptest.NewServer(mux)
	t.Cleanup(s.srv.Close)
	return s
}

// URL is the fake's origin: the API base and the issuer.
func (s *Server) URL() string { return s.srv.URL }

// AuthURL, TokenURL, RevokeURL and JWKSURL are its OAuth endpoints.
func (s *Server) AuthURL() string   { return s.srv.URL + "/auth" }
func (s *Server) TokenURL() string  { return s.srv.URL + "/token" }
func (s *Server) RevokeURL() string { return s.srv.URL + "/revoke" }
func (s *Server) JWKSURL() string   { return s.srv.URL + "/jwks" }

// PageLimit makes every list answer at most n items a page (0: the request's maxResults).
func (s *Server) PageLimit(n int) { s.mu.Lock(); s.pageLimit = n; s.mu.Unlock() }

// IssueRefresh registers a refresh token as granted (for tests that skip the connect flow).
func (s *Server) IssueRefresh(token string) { s.mu.Lock(); s.refresh[token] = true; s.mu.Unlock() }

// RevokeGrant revokes a refresh token at the "provider" (the person removed the app's access).
func (s *Server) RevokeGrant(token string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	delete(s.refresh, token)
	for a, r := range s.access {
		if r == token {
			delete(s.access, a)
		}
	}
}

// Revoked are the tokens the app revoked through the revocation endpoint.
func (s *Server) Revoked() []string {
	s.mu.Lock()
	defer s.mu.Unlock()
	return append([]string(nil), s.revoked...)
}

// Watches and Stopped are the channels made and stopped.
func (s *Server) Watches() []Channel {
	s.mu.Lock()
	defer s.mu.Unlock()
	return append([]Channel(nil), s.watches...)
}
func (s *Server) Stopped() []Channel {
	s.mu.Lock()
	defer s.mu.Unlock()
	return append([]Channel(nil), s.stopped...)
}

// Requests are the API and token requests served, as "METHOD path".
func (s *Server) Requests() []string {
	s.mu.Lock()
	defer s.mu.Unlock()
	return append([]string(nil), s.requests...)
}

// Fail makes the next n requests whose path contains path answer status (with reason, Google's
// error reason such as rateLimitExceeded, when not empty).
func (s *Server) Fail(path string, status int, reason string, n int) {
	s.mu.Lock()
	s.failures = append(s.failures, failure{path: path, status: status, reason: reason, left: n})
	s.mu.Unlock()
}

// ClearFailures drops every scripted failure.
func (s *Server) ClearFailures() { s.mu.Lock(); s.failures = nil; s.mu.Unlock() }

func (s *Server) now() time.Time {
	if s.Clock != nil {
		return s.Clock()
	}
	return time.Now()
}

// AddCalendar puts a calendar list entry (Google's fields: summary, backgroundColor, timeZone,
// primary, selected, accessRole, ...).
func (s *Server) AddCalendar(id string, fields map[string]any) {
	s.mu.Lock()
	defer s.mu.Unlock()
	data := map[string]any{"id": id, "summary": id, "accessRole": "owner", "selected": true}
	for k, v := range fields {
		data[k] = v
	}
	put(s.list, id, data)
	if s.events[id] == nil {
		s.events[id] = newCollection()
	}
}

// RemoveCalendar takes a calendar out of the list (unshared or deleted at Google).
func (s *Server) RemoveCalendar(id string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	remove(s.list, id)
}

// PutEvent creates or replaces an event of a calendar (Google's event JSON; "id" required).
func (s *Server) PutEvent(cal string, ev map[string]any) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.events[cal] == nil {
		s.events[cal] = newCollection()
	}
	if _, ok := ev["status"]; !ok {
		ev["status"] = "confirmed"
	}
	put(s.events[cal], ev["id"].(string), ev)
}

// DeleteEvent deletes an event (an incremental fetch then sees it cancelled).
func (s *Server) DeleteEvent(cal, id string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	remove(s.events[cal], id)
}

// ExpireSyncTokens makes every sync token of a calendar ("" for the list) answer 410.
func (s *Server) ExpireSyncTokens(cal string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	c := s.list
	if cal != "" {
		c = s.events[cal]
	}
	c.floor = c.version + 1
}

func put(c *collection, id string, data map[string]any) {
	c.version++
	c.items[id] = &item{data: data, version: c.version}
}

func remove(c *collection, id string) {
	if it, ok := c.items[id]; ok {
		c.version++
		it.deleted, it.version = true, c.version
	}
}

func (s *Server) record(r *http.Request) {
	s.mu.Lock()
	s.requests = append(s.requests, r.Method+" "+r.URL.Path)
	s.mu.Unlock()
}

// fail answers a scripted failure for r, if one is due.
func (s *Server) fail(w http.ResponseWriter, r *http.Request) bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	for i := range s.failures {
		f := &s.failures[i]
		if f.left > 0 && strings.Contains(r.URL.Path, f.path) {
			f.left--
			apiError(w, f.status, f.reason)
			return true
		}
	}
	return false
}

func apiError(w http.ResponseWriter, status int, reason string) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	body := map[string]any{"code": status, "message": http.StatusText(status)}
	if reason != "" {
		body["errors"] = []map[string]string{{"reason": reason}}
	}
	_ = json.NewEncoder(w).Encode(map[string]any{"error": body})
}

func writeJSON(w http.ResponseWriter, v any) {
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(v)
}

// authorized checks the bearer token; it answers 401 itself when it is not live.
func (s *Server) authorized(w http.ResponseWriter, r *http.Request) bool {
	tok := strings.TrimPrefix(r.Header.Get("Authorization"), "Bearer ")
	s.mu.Lock()
	refresh, ok := s.access[tok]
	live := ok && s.refresh[refresh]
	s.mu.Unlock()
	if !live {
		apiError(w, http.StatusUnauthorized, "authError")
	}
	return live
}

func (s *Server) handleAuth(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	redirect, err := url.Parse(q.Get("redirect_uri"))
	if err != nil || redirect.Scheme == "" {
		http.Error(w, "bad redirect_uri", http.StatusBadRequest)
		return
	}
	rq := redirect.Query()
	rq.Set("state", q.Get("state"))
	if s.AuthError != "" {
		rq.Set("error", s.AuthError)
	} else {
		b := make([]byte, 16)
		_, _ = rand.Read(b)
		code := hex.EncodeToString(b)
		s.mu.Lock()
		s.codes[code] = grant{challenge: q.Get("code_challenge")}
		s.mu.Unlock()
		rq.Set("code", code)
	}
	redirect.RawQuery = rq.Encode()
	http.Redirect(w, r, redirect.String(), http.StatusFound)
}

func tokenError(w http.ResponseWriter, code string) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(http.StatusBadRequest)
	_ = json.NewEncoder(w).Encode(map[string]string{"error": code})
}

func randomToken(prefix string) string {
	b := make([]byte, 12)
	_, _ = rand.Read(b)
	return prefix + hex.EncodeToString(b)
}

func (s *Server) handleToken(w http.ResponseWriter, r *http.Request) {
	s.record(r)
	if s.fail(w, r) {
		return
	}
	if err := r.ParseForm(); err != nil {
		tokenError(w, "invalid_request")
		return
	}
	switch r.PostForm.Get("grant_type") {
	case "refresh_token":
		rt := r.PostForm.Get("refresh_token")
		s.mu.Lock()
		live := s.refresh[rt]
		at := randomToken("at-")
		if live {
			s.access[at] = rt
		}
		s.mu.Unlock()
		if !live {
			tokenError(w, "invalid_grant")
			return
		}
		writeJSON(w, map[string]any{"access_token": at, "token_type": "Bearer", "expires_in": 3600})
	case "authorization_code":
		s.mu.Lock()
		g, ok := s.codes[r.PostForm.Get("code")]
		delete(s.codes, r.PostForm.Get("code"))
		s.mu.Unlock()
		if !ok {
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
		id, err := s.idToken(r.PostForm.Get("client_id"))
		if err != nil {
			http.Error(w, "sign", http.StatusInternalServerError)
			return
		}
		rt, at := randomToken("rt-"), randomToken("at-")
		scopes := s.Scopes
		if scopes == "" {
			scopes = "openid email " + ScopeCalendar
		}
		s.mu.Lock()
		s.refresh[rt], s.access[at] = true, rt
		s.mu.Unlock()
		writeJSON(w, map[string]any{"access_token": at, "refresh_token": rt, "token_type": "Bearer",
			"expires_in": 3600, "id_token": id, "scope": scopes})
	default:
		tokenError(w, "unsupported_grant_type")
	}
}

func (s *Server) idToken(clientID string) (string, error) {
	signer, err := jose.NewSigner(jose.SigningKey{Algorithm: jose.RS256, Key: s.key},
		(&jose.SignerOptions{}).WithType("JWT").WithHeader("kid", keyID))
	if err != nil {
		return "", err
	}
	now := time.Now()
	return jwt.Signed(signer).Claims(map[string]any{"iss": s.srv.URL, "sub": s.Subject, "aud": clientID,
		"iat": now.Unix(), "exp": now.Add(time.Hour).Unix(), "email": s.Email, "email_verified": true}).Serialize()
}

func (s *Server) handleJWKS(w http.ResponseWriter, _ *http.Request) {
	writeJSON(w, jose.JSONWebKeySet{Keys: []jose.JSONWebKey{{Key: &s.key.PublicKey, KeyID: keyID,
		Algorithm: string(jose.RS256), Use: "sig"}}})
}

func (s *Server) handleRevoke(w http.ResponseWriter, r *http.Request) {
	s.record(r)
	if s.fail(w, r) {
		return
	}
	_ = r.ParseForm()
	tok := r.Form.Get("token")
	s.mu.Lock()
	known := s.refresh[tok]
	s.revoked = append(s.revoked, tok)
	s.mu.Unlock()
	if !known {
		tokenError(w, "invalid_token")
		return
	}
	s.RevokeGrant(tok)
	w.WriteHeader(http.StatusOK)
}

// page answers the items of c changed since the request's sync token (all live ones without
// one), maxResults at a time.
func (s *Server) page(w http.ResponseWriter, r *http.Request, c *collection, deletedField bool) {
	q := r.URL.Query()
	s.mu.Lock()
	defer s.mu.Unlock()
	since, offset := 0, 0
	full := true
	if tok := q.Get("pageToken"); tok != "" {
		a, b, _ := strings.Cut(tok, "|")
		offset, _ = strconv.Atoi(a)
		since, _ = strconv.Atoi(b)
		full = since == 0
	} else if tok := q.Get("syncToken"); tok != "" {
		v, err := strconv.Atoi(strings.TrimPrefix(tok, "v"))
		if err != nil || v < c.floor {
			apiError(w, http.StatusGone, "fullSyncRequired")
			return
		}
		since, full = v, false
	}
	var ids []string
	for id, it := range c.items {
		if it.version > since && (!full || !it.deleted) {
			ids = append(ids, id)
		}
	}
	sort.Slice(ids, func(i, j int) bool { return c.items[ids[i]].version < c.items[ids[j]].version })
	limit, _ := strconv.Atoi(q.Get("maxResults"))
	if s.pageLimit > 0 && (limit == 0 || s.pageLimit < limit) {
		limit = s.pageLimit
	}
	if limit <= 0 {
		limit = 250
	}
	end := min(offset+limit, len(ids))
	out := []map[string]any{}
	for _, id := range ids[offset:end] {
		it := c.items[id]
		if it.deleted {
			if deletedField {
				out = append(out, map[string]any{"id": id, "deleted": true})
			} else {
				d := map[string]any{"id": id, "status": "cancelled"}
				for _, k := range []string{"recurringEventId", "originalStartTime"} {
					if v, ok := it.data[k]; ok {
						d[k] = v
					}
				}
				out = append(out, d)
			}
			continue
		}
		out = append(out, it.data)
	}
	body := map[string]any{"items": out}
	if !deletedField {
		body["timeZone"] = "UTC"
	}
	if end < len(ids) {
		body["nextPageToken"] = fmt.Sprintf("%d|%d", end, since)
	} else {
		body["nextSyncToken"] = fmt.Sprintf("v%d", c.version)
	}
	writeJSON(w, body)
}

func (s *Server) handleList(w http.ResponseWriter, r *http.Request) {
	s.record(r)
	if s.fail(w, r) || !s.authorized(w, r) {
		return
	}
	s.page(w, r, s.list, true)
}

func (s *Server) handleEvents(w http.ResponseWriter, r *http.Request) {
	s.record(r)
	if s.fail(w, r) || !s.authorized(w, r) {
		return
	}
	s.mu.Lock()
	c, ok := s.events[r.PathValue("cal")]
	listed := ok && s.list.items[r.PathValue("cal")] != nil && !s.list.items[r.PathValue("cal")].deleted
	s.mu.Unlock()
	if !listed {
		apiError(w, http.StatusNotFound, "notFound")
		return
	}
	s.page(w, r, c, false)
}

func (s *Server) handleWatch(w http.ResponseWriter, r *http.Request) {
	s.record(r)
	if s.fail(w, r) || !s.authorized(w, r) {
		return
	}
	var req struct {
		ID, Type, Address, Token string
		Params                   struct {
			TTL string `json:"ttl"`
		} `json:"params"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil || req.Type != "web_hook" || !strings.HasPrefix(req.Address, "https://") {
		apiError(w, http.StatusBadRequest, "invalid")
		return
	}
	ttl := 7 * 24 * time.Hour
	if n, err := strconv.Atoi(req.Params.TTL); err == nil {
		ttl = time.Duration(n) * time.Second
	}
	ch := Channel{ID: req.ID, Token: req.Token, Address: req.Address, ResourceID: "res-" + req.ID,
		Calendar: r.PathValue("cal"), Expiration: s.now().Add(ttl).Truncate(time.Millisecond)}
	s.mu.Lock()
	s.watches = append(s.watches, ch)
	s.mu.Unlock()
	writeJSON(w, map[string]any{"kind": "api#channel", "id": ch.ID, "resourceId": ch.ResourceID,
		"expiration": strconv.FormatInt(ch.Expiration.UnixMilli(), 10)})
}

func (s *Server) handleStop(w http.ResponseWriter, r *http.Request) {
	s.record(r)
	if s.fail(w, r) || !s.authorized(w, r) {
		return
	}
	var req struct{ ID, ResourceID string }
	_ = json.NewDecoder(r.Body).Decode(&req)
	s.mu.Lock()
	s.stopped = append(s.stopped, Channel{ID: req.ID, ResourceID: req.ResourceID})
	s.mu.Unlock()
	w.WriteHeader(http.StatusNoContent)
}
