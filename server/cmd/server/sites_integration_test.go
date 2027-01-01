//go:build integration

package main

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"sync"
	"testing"

	"github.com/coder/websocket"
	"github.com/jackc/pgx/v5/pgxpool"

	"todopia/server/internal/identity/session"
	"todopia/server/internal/platform/db/dbtest"
	"todopia/server/internal/sync/protocol"
)

const (
	todopiaHost = "localhost:5173"
	chillHost   = "chill.localhost:5173"
)

// twoSites is a dev server that answers as both sites, with a fake Paddle's settings so that Chill is sold.
type twoSites struct {
	*stand
	pool *pgxpool.Pool
	mail string
}

func startTwoSites(t *testing.T, extra map[string]string) *twoSites {
	t.Helper()
	pool := dbtest.Pool(t)
	mail := filepath.Join(t.TempDir(), "mail.jsonl")
	env := map[string]string{"TP_CHILL_ORIGIN": "http://" + chillHost, "TP_CHILL_MAIL_FROM": "Chill Planner <hi@chill.test>",
		"TP_MAIL_CAPTURE_FILE": mail,
		"TP_PADDLE_API_KEY":    "pdl_sdbx_apikey_fake", "TP_PADDLE_WEBHOOK_SECRET": "pdl_ntfset_fake", "TP_PADDLE_CLIENT_TOKEN": "test_fake",
		"TP_PADDLE_PRICE_MONTHLY": "pri_m", "TP_PADDLE_PRICE_YEARLY": "pri_y", "TP_PADDLE_PRICE_YEAR_PASS": "pri_p",
		"TP_PADDLE_LIFETIME_PRODUCT": "pro_l", "TP_PADDLE_API_BASE": "http://127.0.0.1:1",
		// Chill is sold by the second site's own till alone (ADR 0113).
		"TP_DODO_API_KEY": "dodo_test_fake", "TP_DODO_WEBHOOK_SECRET": "whsec_YWFhYWFhYWFh", "TP_DODO_PRODUCT_CHILL": "pdt_chill",
		"TP_DODO_PRODUCT_YEAR": "pdt_year", "TP_DODO_PRODUCT_FULL": "pdt_full", "TP_DODO_API_BASE": "http://127.0.0.1:1",
	}
	for k, v := range extra {
		env[k] = v
	}
	return &twoSites{stand: startStand(t, pool.Config().ConnString(), newToken(t), env), pool: pool, mail: mail}
}

// answer is what the tests read of a response.
type answer struct {
	StatusCode int
	Header     http.Header
	cookies    []*http.Cookie
}

// at sends a request to host with the Origin header origin ("" = none) and the session cookie.
func (s *twoSites) at(method, host, path, origin, cookie string, body any) (answer, string) {
	s.t.Helper()
	b, err := json.Marshal(body)
	if err != nil {
		s.t.Fatal(err)
	}
	req, err := http.NewRequestWithContext(context.Background(), method, s.url+path, bytes.NewReader(b))
	if err != nil {
		s.t.Fatal(err)
	}
	req.Host = host
	// What a client claims about the host is never read.
	req.Header.Set("X-Forwarded-Host", chillHost)
	if origin != "" {
		req.Header.Set("Origin", origin)
	}
	if cookie != "" {
		req.AddCookie(&http.Cookie{Name: session.CookieName, Value: cookie})
	}
	resp, err := (&http.Client{Transport: &http.Transport{DisableKeepAlives: true},
		CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}).Do(req)
	if err != nil {
		s.t.Fatal(err)
	}
	defer func() { _ = resp.Body.Close() }()
	out, err := io.ReadAll(resp.Body)
	if err != nil {
		s.t.Fatal(err)
	}
	return answer{resp.StatusCode, resp.Header, resp.Cookies()}, string(out)
}

// codeSignIn signs in at host with a mailed code and returns the session token and the mail.
func (s *twoSites) codeSignIn(host, email string) (string, map[string]any) {
	s.t.Helper()
	if resp, body := s.at(http.MethodPost, host, "/api/auth/code", "http://"+host, "", map[string]string{"email": email}); resp.StatusCode != 202 {
		s.t.Fatalf("code at %s = %d %s", host, resp.StatusCode, body)
	}
	raw, err := os.ReadFile(s.mail)
	if err != nil {
		s.t.Fatal(err)
	}
	lines := strings.Split(strings.TrimSpace(string(raw)), "\n")
	var m map[string]any
	if err := json.Unmarshal([]byte(lines[len(lines)-1]), &m); err != nil {
		s.t.Fatal(err)
	}
	code := strings.ReplaceAll(regexp.MustCompile(`\d{3} \d{3}`).FindString(lines[len(lines)-1]), " ", "")
	resp, body := s.at(http.MethodPost, host, "/api/auth/code/verify", "http://"+host, "", map[string]string{"email": email, "code": code})
	if resp.StatusCode != 200 {
		s.t.Fatalf("verify at %s = %d %s", host, resp.StatusCode, body)
	}
	for _, c := range resp.cookies {
		if c.Name == session.CookieName {
			if c.Domain != "" {
				s.t.Fatalf("the session cookie names a domain: %q", c.Domain)
			}
			return c.Value, m
		}
	}
	s.t.Fatal("no session cookie")
	return "", nil
}

// The boundary (ADR 0111): a page of any other origin, the other site's included, changes nothing and opens no socket; a
// host that is no site's gets nothing at all.
func TestSitesRefuseForeignOrigins(t *testing.T) {
	s := startTwoSites(t, nil)
	tok, _ := s.codeSignIn(todopiaHost, "ana@example.test")
	sites := map[string]string{todopiaHost: "http://" + todopiaHost, chillHost: "http://" + chillHost}
	for host, own := range sites {
		for _, origin := range []string{"http://" + todopiaHost, "http://" + chillHost, "https://evil.example", "http://evil." + host, "null", ""} {
			for _, path := range []string{"/api/auth/signout", "/api/billing/checkout", "/api/push/subscription", "/api/assistants/requests/x"} {
				method := http.MethodPost
				if path == "/api/push/subscription" {
					method = http.MethodPut
				}
				if origin == own && path == "/api/auth/signout" {
					continue // it would work: the session is needed below
				}
				resp, body := s.at(method, host, path, origin, tok, map[string]string{})
				if refused := resp.StatusCode == http.StatusForbidden && strings.Contains(body, "forbidden_origin"); refused != (origin != own) {
					t.Errorf("%s %s%s from %q = %d %s", method, host, path, origin, resp.StatusCode, body)
				}
			}
			c, resp, err := websocket.Dial(context.Background(), strings.Replace(s.url, "http", "ws", 1)+"/sync/ws", &websocket.DialOptions{Host: host,
				HTTPHeader: http.Header{"Origin": {origin}, "Cookie": {session.CookieName + "=" + tok}, protocol.HeaderName: {"11"}}})
			if resp != nil && resp.Body != nil {
				_ = resp.Body.Close()
			}
			if err == nil {
				_ = c.CloseNow()
			}
			if opened := err == nil; opened != (origin == own) && origin != "" {
				t.Errorf("WebSocket %s from %q: opened %v (%v)", host, origin, opened, err)
			}
		}
	}
	for _, host := range []string{"evil.example", "127.0.0.1", "chill.localhost:5173.evil.example", "xchill.localhost:5173"} {
		for _, path := range []string{"/api/auth/me", "/api/auth/providers", "/mcp", "/.well-known/oauth-protected-resource", "/api/billing/offer"} {
			if resp, body := s.at(http.MethodGet, host, path, "http://"+host, tok, nil); resp.StatusCode != http.StatusMisdirectedRequest || strings.Contains(body, "localhost") {
				t.Errorf("%s%s = %d %s, want 421", host, path, resp.StatusCode, body)
			}
		}
		if resp, _ := s.at(http.MethodGet, host, "/healthz", "", "", nil); resp.StatusCode != 200 {
			t.Errorf("%s/healthz = %d", host, resp.StatusCode)
		}
	}
}

// What each site builds from its address, and what an account gets from the site it is made on; it signs in on the other.
func TestSitesMeetAPersonEachInItsOwnWay(t *testing.T) {
	s := startTwoSites(t, map[string]string{"TP_GOOGLE_CLIENT_ID": "id", "TP_GOOGLE_CLIENT_SECRET": "secret"})
	for host, want := range map[string]string{todopiaHost: `{"providers":["google"],"trial":true}`, chillHost: `{"providers":[],"trial":false}`} {
		if _, body := s.at(http.MethodGet, host, "/api/auth/providers", "", "", nil); strings.TrimSpace(body) != want {
			t.Errorf("providers at %s = %s, want %s", host, body, want)
		}
		if _, body := s.at(http.MethodGet, host, "/.well-known/oauth-protected-resource/mcp", "", "", nil); !strings.Contains(body, `"resource":"http://`+host+`/mcp"`) {
			t.Errorf("the assistants' document at %s = %s", host, body)
		}
	}
	if resp, _ := s.at(http.MethodGet, todopiaHost, "/api/auth/oauth/google/start?intent=signin", "", "", nil); !strings.Contains(resp.Header.Get("Location"), "redirect_uri=http%3A%2F%2Flocalhost%3A5173%2Fapi%2Fauth%2Foauth%2Fgoogle%2Fcallback") {
		t.Errorf("Google's start = %d %s", resp.StatusCode, resp.Header.Get("Location"))
	}
	if resp, _ := s.at(http.MethodGet, chillHost, "/api/auth/oauth/google/start?intent=signin", "", "", nil); resp.StatusCode != http.StatusNotFound {
		t.Errorf("Google's start on Chill Planner = %d, want 404", resp.StatusCode)
	}

	type row struct {
		site, source, plan string
		pages              int
		trial              bool
	}
	read := func(email string) row {
		t.Helper()
		var r row
		if err := s.pool.QueryRow(context.Background(), `SELECT u.site, b.source, e.plan, s.life_pages, b.trial_ends_at > now()
			FROM app_user u JOIN billing_account b ON b.user_id = u.id JOIN entitlement e ON e.id = u.id JOIN user_settings s ON s.user_id = u.id
			WHERE u.email = $1`, email).Scan(&r.site, &r.source, &r.plan, &r.pages, &r.trial); err != nil {
			t.Fatal(err)
		}
		return r
	}
	_, m := s.codeSignIn(chillHost, "bea@example.test")
	if m["from"] != "Chill Planner <hi@chill.test>" || !strings.Contains(m["subject"].(string), "Chill Planner") {
		t.Errorf("the code's mail = %v", m)
	}
	if got := read("bea@example.test"); got != (row{"chill", "pay_first", "trial", 0, false}) {
		t.Errorf("an account of Chill Planner = %+v", got)
	}
	_, m = s.codeSignIn(todopiaHost, "cy@example.test")
	if strings.Contains(m["subject"].(string), "Chill") {
		t.Errorf("the code's mail = %v", m)
	}
	if got := read("cy@example.test"); got != (row{"todopia", "signup", "trial", 0, true}) {
		t.Errorf("an account of todopia = %+v", got)
	}
	// One account, on both sites: the same password opens the same workspace.
	var workspaces []string
	for _, host := range []string{todopiaHost, chillHost} {
		resp, body := s.at(http.MethodPost, host, "/api/auth/signin", "http://"+host, "", map[string]string{"email": devEmail, "password": devPassword})
		var me struct {
			WorkspaceID string `json:"workspaceId"`
		}
		if err := json.Unmarshal([]byte(body), &me); err != nil || resp.StatusCode != 200 {
			t.Fatalf("sign in at %s = %d %s", host, resp.StatusCode, body)
		}
		workspaces = append(workspaces, me.WorkspaceID)
	}
	if workspaces[0] == "" || workspaces[0] != workspaces[1] {
		t.Errorf("workspaces = %v", workspaces)
	}
	// The dev account never chose, as any account: that reads as the life pages on (ADR 0111).
	if got := read(devEmail); got.pages != 0 || got.site != "todopia" {
		t.Errorf("the dev account = %+v", got)
	}
}

// The site decides the till (ADR 0113): a checkout opened on Chill Planner's pages is Dodo's, one on todopia's is Paddle's.
func TestTheSiteDecidesTheTill(t *testing.T) {
	var mu sync.Mutex
	var asked []string
	till := func(name string) string {
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			mu.Lock()
			defer mu.Unlock()
			w.Header().Set("Content-Type", "application/json")
			switch {
			case r.URL.Path == "/transactions" || r.URL.Path == "/checkouts":
				asked = append(asked, name)
				_, _ = fmt.Fprintf(w, `{"session_id":"cks_%[1]d","checkout_url":"https://test.checkout.example/session/cks_%[1]d","data":{"id":"txn_1"}}`, len(asked))
			case r.URL.Path == "/customers" && r.Method == http.MethodPost:
				_, _ = w.Write([]byte(`{"data":{"id":"ctm_1"}}`))
			case r.URL.Path == "/customers":
				_, _ = w.Write([]byte(`{"data":[]}`))
			default:
				w.WriteHeader(http.StatusInternalServerError) // Dodo's products cannot be checked: the till stays open
			}
		}))
		t.Cleanup(srv.Close)
		return srv.URL
	}
	s := startTwoSites(t, map[string]string{"TP_PADDLE_API_BASE": till("paddle"), "TP_DODO_API_BASE": till("dodo")})
	for host, want := range map[string]string{todopiaHost: `"transaction_id":"txn_1"`, chillHost: `"provider":"dodo","checkout_url":"https://test.checkout.example/session/cks_1"`} {
		tok, _ := s.codeSignIn(host, map[string]string{todopiaHost: "ana@example.test", chillHost: "bea@example.test"}[host])
		mu.Lock()
		asked = nil
		mu.Unlock()
		resp, body := s.at(http.MethodPost, host, "/api/billing/checkout", "http://"+host, tok, map[string]string{"product": "year-pass", "language": "de"})
		if resp.StatusCode != http.StatusOK || !strings.Contains(body, want) {
			t.Errorf("checkout at %s = %d %s, want %s", host, resp.StatusCode, body, want)
		}
		mu.Lock()
		if name := map[string]string{todopiaHost: "paddle", chillHost: "dodo"}[host]; len(asked) != 1 || asked[0] != name {
			t.Errorf("a checkout at %s asked %v, want %s alone", host, asked, name)
		}
		mu.Unlock()
	}
	if resp, body := s.at(http.MethodPost, chillHost, "/api/billing/buy", "http://"+chillHost, "", map[string]string{"language": "de"}); resp.StatusCode != http.StatusOK || !strings.Contains(body, `"provider":"dodo"`) {
		t.Errorf("buy = %d %s", resp.StatusCode, body)
	}
	for host, chill := range map[string]bool{todopiaHost: false, chillHost: true} {
		if _, body := s.at(http.MethodGet, host, "/api/billing/offer", "", "", nil); strings.Contains(body, `"chill"`) != chill {
			t.Errorf("the offer at %s = %s, want Chill %v", host, body, chill)
		}
	}
	// Dodo's webhook is heard, and only when it signed it.
	if resp, _ := s.at(http.MethodPost, chillHost, "/api/billing/dodo/webhook", "", "", nil); resp.StatusCode != http.StatusUnauthorized {
		t.Errorf("an unsigned webhook = %d, want 401", resp.StatusCode)
	}
}

// Without TP_DODO_* Chill Planner sells nothing: no checkout, no price, no route of a purchase without an account; its
// accounts get the trial instead. todopia sells as always.
func TestChillWithoutItsTillSellsNothing(t *testing.T) {
	s := startTwoSites(t, map[string]string{"TP_DODO_API_KEY": "", "TP_DODO_WEBHOOK_SECRET": "", "TP_DODO_PRODUCT_CHILL": "", "TP_DODO_PRODUCT_YEAR": "", "TP_DODO_PRODUCT_FULL": "", "TP_DODO_API_BASE": "", "TP_PADDLE_PRICE_CHILL": "pri_chill"})
	tok, _ := s.codeSignIn(chillHost, "ana@example.test")
	for _, r := range [][3]string{{http.MethodGet, "/api/billing/offer", "404"}, {http.MethodPost, "/api/billing/buy", "404"}, {http.MethodPost, "/api/billing/dodo/webhook", "404"}, {http.MethodPost, "/api/billing/checkout", "400"}} {
		if resp, body := s.at(r[0], chillHost, r[1], "http://"+chillHost, tok, map[string]string{"product": "chill"}); fmt.Sprint(resp.StatusCode) != r[2] {
			t.Errorf("%s = %d %s, want %s", r[1], resp.StatusCode, body, r[2])
		}
	}
	if _, body := s.at(http.MethodGet, chillHost, "/api/auth/providers", "", "", nil); !strings.Contains(body, `"trial":true`) {
		t.Errorf("providers = %s, want a trial", body)
	}
	if resp, body := s.at(http.MethodGet, todopiaHost, "/api/billing/offer", "", "", nil); resp.StatusCode != http.StatusOK || !strings.Contains(body, `"chill"`) {
		t.Errorf("todopia's offer = %d %s", resp.StatusCode, body)
	}
}
