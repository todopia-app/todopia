// Package msgraphtest is a stand-in Microsoft for tests: the sign-in (a consent page that allows at once
// or answers an error, a token endpoint that checks the code, PKCE, the secret and the return address)
// and Microsoft Graph's To Do lists and tasks with pages, broken pages, rate limits and failures.
// Production code must never import it.
package msgraphtest

import (
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strconv"
	"strings"
	"sync"
	"testing"
)

// ClientID and ClientSecret are the registration the fake knows.
const (
	ClientID     = "fake-app"
	ClientSecret = "fake-secret"
)

// Object is a Graph JSON object, as Graph would send it.
type Object = map[string]any

type failure struct {
	path, code        string
	status, left      int
	retryAfterSeconds int
}

// Server is the fake. Set its fields and lists before the requests.
type Server struct {
	// Lists are the To Do lists, in order; Tasks the tasks of a list by its id.
	Lists []Object
	Tasks map[string][]Object
	// ChangedLists are the lists /lists/delta names; nil is Lists.
	ChangedLists []Object
	// Broken are the ids of tasks whose page stops in the middle of them, with an error in place of their links.
	Broken map[string]bool
	// Raw are bodies answered as they are, with a 200, by the end of the path.
	Raw map[string]string
	// Scope is the granted scope string; AuthError makes the consent page return error=AuthError.
	Scope, AuthError string
	// PageSize is how many items a page holds (default 2).
	PageSize int
	// Hold, when set, is waited for by every read of tasks.
	Hold chan struct{}

	srv      *httptest.Server
	mu       sync.Mutex
	n        int
	codes    map[string]grant
	tokens   map[string]bool
	failures []*failure
	requests []string
	prefer   []string
}

type grant struct{ challenge, redirect string }

// New starts a fake that ends with the test.
func New(t testing.TB) *Server {
	t.Helper()
	s := &Server{Tasks: map[string][]Object{}, Broken: map[string]bool{}, Scope: "https://graph.microsoft.com/Tasks.Read",
		PageSize: 2, codes: map[string]grant{}, tokens: map[string]bool{}}
	s.srv = httptest.NewServer(http.HandlerFunc(s.serve))
	t.Cleanup(s.srv.Close)
	return s
}

// AuthBase and GraphBase are the client's bases.
func (s *Server) AuthBase() string { return s.srv.URL + "/oauth2/v2.0" }

// GraphBase is the fake's Graph.
func (s *Server) GraphBase() string { return s.srv.URL + "/v1.0" }

// Fail makes the next n requests whose path ends with suffix answer status with Graph's error code, and a
// Retry-After when it is positive.
func (s *Server) Fail(suffix string, status int, code string, retryAfter, n int) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.failures = append(s.failures, &failure{path: suffix, code: code, status: status, left: n, retryAfterSeconds: retryAfter})
}

// Requests are the paths asked for so far, with their queries.
func (s *Server) Requests() []string {
	s.mu.Lock()
	defer s.mu.Unlock()
	return append([]string(nil), s.requests...)
}

// Prefer are the Prefer headers of the Graph reads so far.
func (s *Server) Prefer() []string {
	s.mu.Lock()
	defer s.mu.Unlock()
	return append([]string(nil), s.prefer...)
}

// Token is an access token the fake accepts, without a sign-in.
func (s *Server) Token() string {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.issue()
}

// Revoke makes every access token invalid.
func (s *Server) Revoke() {
	s.mu.Lock()
	defer s.mu.Unlock()
	clear(s.tokens)
}

func (s *Server) issue() string {
	s.n++
	tok := "access-" + strconv.Itoa(s.n)
	s.tokens[tok] = true
	return tok
}

// SignIn opens the consent page as a browser does and returns the query Microsoft sends back to the app.
func (s *Server) SignIn(t testing.TB, authURL string) url.Values {
	t.Helper()
	c := &http.Client{CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	req, err := http.NewRequestWithContext(t.Context(), http.MethodGet, authURL, nil)
	if err != nil {
		t.Fatal(err)
	}
	resp, err := c.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	_ = resp.Body.Close()
	loc, err := resp.Location()
	if err != nil {
		t.Fatalf("the consent page answered %d without a redirect: %v", resp.StatusCode, err)
	}
	return loc.Query()
}

func answer(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}

func graphError(w http.ResponseWriter, status int, code string) {
	answer(w, status, Object{"error": Object{"code": code, "message": "a message naming someone@example.com"}})
}

func (s *Server) serve(w http.ResponseWriter, r *http.Request) {
	s.mu.Lock()
	s.requests = append(s.requests, r.URL.RequestURI())
	for _, f := range s.failures {
		if f.left > 0 && strings.HasSuffix(r.URL.Path, f.path) {
			f.left--
			s.mu.Unlock()
			if f.retryAfterSeconds > 0 {
				w.Header().Set("Retry-After", strconv.Itoa(f.retryAfterSeconds))
			}
			graphError(w, f.status, f.code)
			return
		}
	}
	for suffix, body := range s.Raw {
		if strings.HasSuffix(r.URL.Path, suffix) {
			s.mu.Unlock()
			_, _ = io.WriteString(w, body)
			return
		}
	}
	s.mu.Unlock()
	switch p := r.URL.Path; {
	case p == "/oauth2/v2.0/authorize":
		s.authorize(w, r)
	case p == "/oauth2/v2.0/token":
		s.token(w, r)
	case strings.HasPrefix(p, "/v1.0/"):
		s.graph(w, r, strings.Split(strings.TrimPrefix(p, "/v1.0/me/todo/"), "/"))
	default:
		http.NotFound(w, r)
	}
}

func (s *Server) authorize(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	if q.Get("client_id") != ClientID || q.Get("code_challenge_method") != "S256" || q.Get("response_type") != "code" {
		http.Error(w, "a bad authorization request", http.StatusBadRequest)
		return
	}
	back := url.Values{"state": {q.Get("state")}}
	s.mu.Lock()
	if s.AuthError != "" {
		back.Set("error", s.AuthError)
		back.Set("error_description", "described")
	} else {
		s.n++
		code := "code-" + strconv.Itoa(s.n)
		s.codes[code] = grant{q.Get("code_challenge"), q.Get("redirect_uri")}
		back.Set("code", code)
	}
	s.mu.Unlock()
	http.Redirect(w, r, q.Get("redirect_uri")+"?"+back.Encode(), http.StatusFound)
}

func (s *Server) token(w http.ResponseWriter, r *http.Request) {
	s.mu.Lock()
	defer s.mu.Unlock()
	code := r.PostFormValue("code")
	g, ok := s.codes[code]
	delete(s.codes, code)
	sum := sha256.Sum256([]byte(r.PostFormValue("code_verifier")))
	switch {
	case r.PostFormValue("client_id") != ClientID || r.PostFormValue("client_secret") != ClientSecret:
		answer(w, http.StatusUnauthorized, Object{"error": "invalid_client", "error_description": "AADSTS7000215"})
	case !ok || g.redirect != r.PostFormValue("redirect_uri") || g.challenge != base64.RawURLEncoding.EncodeToString(sum[:]):
		answer(w, http.StatusBadRequest, Object{"error": "invalid_grant", "error_description": "AADSTS70008"})
	default:
		answer(w, http.StatusOK, Object{"token_type": "Bearer", "scope": s.Scope, "expires_in": 3600, "access_token": s.issue()})
	}
}

// graph serves lists, lists/delta and lists/{id}/tasks.
func (s *Server) graph(w http.ResponseWriter, r *http.Request, parts []string) {
	s.mu.Lock()
	ok := s.tokens[strings.TrimPrefix(r.Header.Get("Authorization"), "Bearer ")]
	s.prefer = append(s.prefer, r.Header.Values("Prefer")...)
	hold := s.Hold
	var items []Object
	found := true
	switch {
	case len(parts) == 1 && parts[0] == "lists":
		items = s.Lists
	case len(parts) == 3 && parts[2] == "tasks":
		items, found = s.Tasks[parts[1]]
	case len(parts) == 2 && parts[1] == "delta":
		if items = s.ChangedLists; items == nil {
			items = s.Lists
		}
	default:
		found = false
	}
	s.mu.Unlock()
	switch {
	case !ok:
		graphError(w, http.StatusUnauthorized, "InvalidAuthenticationToken")
		return
	case !found:
		graphError(w, http.StatusNotFound, "ErrorItemNotFound")
		return
	}
	if hold != nil && len(parts) == 3 {
		select {
		case <-hold:
		case <-r.Context().Done():
			return
		}
	}
	from, _ := strconv.Atoi(r.URL.Query().Get("$skip"))
	from = min(from, len(items))
	to := min(from+s.PageSize, len(items))
	for i, it := range items[from:to] {
		if id, _ := it["id"].(string); s.Broken[id] {
			breakOff(w, items[from:from+i], it)
			return
		}
	}
	out := Object{"@odata.context": "fake", "value": append([]Object{}, items[from:to]...)}
	if to < len(items) {
		q := r.URL.Query()
		q.Set("$skip", strconv.Itoa(to))
		out["@odata.nextLink"] = fmt.Sprintf("http://%s%s?%s", r.Host, r.URL.EscapedPath(), q.Encode())
	}
	answer(w, http.StatusOK, out)
}

// breakOff answers 200 with the tasks before broken and the beginning of it, as Graph was seen to do.
func breakOff(w http.ResponseWriter, before []Object, broken Object) {
	var b strings.Builder
	b.WriteString(`{"@odata.context":"fake","value":[`)
	for _, it := range before {
		raw, _ := json.Marshal(it)
		b.Write(raw)
		b.WriteByte(',')
	}
	raw, _ := json.Marshal(broken)
	b.WriteString(strings.TrimSuffix(string(raw), "}"))
	b.WriteString(`,"linkedResources":[{"error":{"code":"InternalServerError"}}`)
	w.Header().Set("Content-Type", "application/json")
	_, _ = w.Write([]byte(b.String()))
}
