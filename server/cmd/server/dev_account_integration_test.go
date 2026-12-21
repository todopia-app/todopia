//go:build integration

package main

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"net/http"
	"os"
	"regexp"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
	"google.golang.org/protobuf/proto"

	"todopia/server/internal/identity/secret"
	"todopia/server/internal/identity/session"
	"todopia/server/internal/platform/db/dbtest"
	pb "todopia/server/internal/platform/pb/todopia/sync/v1"
	"todopia/server/internal/sync/protocol"
)

func TestMain(m *testing.M) { os.Exit(dbtest.Main(m)) }

const (
	devOrigin   = "http://localhost:5173"
	devEmail    = "dev@todopia.test"
	devPassword = "a long dev stand password"
)

// stand is one running server: a dev stand of its own database.
type stand struct {
	t    *testing.T
	url  string
	out  *syncBuf
	stop func()
}

func startStand(t *testing.T, dbURL, token string, extra map[string]string) *stand {
	t.Helper()
	env := map[string]string{"TP_HTTP_ADDR": "127.0.0.1:0", "TP_PUBLIC_ORIGIN": devOrigin, "DATABASE_URL": dbURL,
		"TP_DEV_ACCOUNT_EMAIL": devEmail, "TP_DEV_ACCOUNT_PASSWORD": devPassword, "TP_DEV_ACCOUNT_TOKEN": token}
	for k, v := range extra {
		env[k] = v
	}
	out := &syncBuf{}
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan error, 1)
	go func() { done <- run(ctx, func(k string) string { return env[k] }, out) }()
	s := &stand{t: t, out: out}
	stopped := false
	s.stop = func() {
		if stopped {
			return
		}
		stopped = true
		cancel()
		if err := <-done; err != nil {
			t.Errorf("run: %v", err)
		}
		if l := out.String(); strings.Contains(l, devPassword) || strings.Contains(l, token) {
			t.Error("the log shows the dev account's password or token")
		}
	}
	t.Cleanup(s.stop)
	re := regexp.MustCompile(`msg=listening addr="?([^"\s]+)`)
	for deadline := time.Now().Add(20 * time.Second); s.url == ""; time.Sleep(10 * time.Millisecond) {
		select {
		case err := <-done:
			stopped = true
			t.Fatalf("the server stopped: %v", err)
		default:
		}
		if time.Now().After(deadline) {
			t.Fatal("the server never listened")
		}
		if m := re.FindStringSubmatch(out.String()); m != nil {
			s.url = "http://" + m[1]
		}
	}
	return s
}

func (s *stand) do(method, path, cookie string, body any) (int, []byte, *http.Cookie) {
	s.t.Helper()
	b, err := json.Marshal(body)
	if err != nil {
		s.t.Fatal(err)
	}
	req, err := http.NewRequestWithContext(context.Background(), method, s.url+path, bytes.NewReader(b))
	if err != nil {
		s.t.Fatal(err)
	}
	req.Header.Set("Origin", devOrigin)
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set(protocol.HeaderName, strconv.FormatUint(uint64(protocol.Version), 10))
	if cookie != "" {
		req.AddCookie(&http.Cookie{Name: session.CookieName, Value: cookie})
	}
	resp, err := (&http.Client{Transport: &http.Transport{DisableKeepAlives: true}}).Do(req)
	if err != nil {
		s.t.Fatal(err)
	}
	defer func() { _ = resp.Body.Close() }()
	out, err := io.ReadAll(resp.Body)
	if err != nil {
		s.t.Fatal(err)
	}
	for _, c := range resp.Cookies() {
		if c.Name == session.CookieName {
			return resp.StatusCode, out, c
		}
	}
	return resp.StatusCode, out, nil
}

// signIn signs in by email and password and returns the session cookie's token.
func (s *stand) signIn() string {
	s.t.Helper()
	code, body, c := s.do("POST", "/api/auth/signin", "", map[string]string{"email": devEmail, "password": devPassword})
	if code != http.StatusOK || c == nil {
		s.t.Fatalf("sign in = %d %s", code, body)
	}
	return c.Value
}

func (s *stand) me(cookie string) (workspace string, ok bool) {
	s.t.Helper()
	code, body, _ := s.do("GET", "/api/auth/me", cookie, nil)
	if code == http.StatusUnauthorized {
		return "", false
	}
	var me struct {
		User        struct{ Email string }
		WorkspaceID string `json:"workspaceId"`
	}
	if err := json.Unmarshal(body, &me); err != nil || code != http.StatusOK || me.User.Email != devEmail {
		s.t.Fatalf("me = %d %s (%v)", code, body, err)
	}
	return me.WorkspaceID, true
}

func (s *stand) bootstrap(cookie string) *pb.Snapshot {
	s.t.Helper()
	ws, ok := s.me(cookie)
	if !ok {
		s.t.Fatal("not signed in")
	}
	code, body, _ := s.do("GET", "/sync/bootstrap?ws="+ws, cookie, nil)
	var snap pb.Snapshot
	if err := proto.Unmarshal(body, &snap); err != nil || code != http.StatusOK {
		s.t.Fatalf("bootstrap = %d (%v)", code, err)
	}
	return &snap
}

func newToken(t *testing.T) string {
	t.Helper()
	tok, err := secret.New()
	if err != nil {
		t.Fatal(err)
	}
	return tok
}

// Two stands, each its own database: one sign-in serves both, and signing out on one leaves the other's account and
// the first's able to sign in again with the same session.
func TestDevAccountOneSessionOnEveryStand(t *testing.T) {
	tok := newToken(t)
	a := startStand(t, dbtest.MigratedURL(t), tok, nil)
	b := startStand(t, dbtest.MigratedURL(t), tok, nil)

	if got := a.signIn(); got != tok {
		t.Fatal("the sign-in's cookie is not the shared token")
	}
	for _, s := range []*stand{a, b} {
		if _, ok := s.me(tok); !ok {
			t.Fatal("a stand does not know the shared session")
		}
		if _, ok := s.me(newToken(t)); ok {
			t.Fatal("a stand took an unknown token")
		}
	}

	code, body, c := a.do("POST", "/api/auth/signout", tok, nil)
	if code >= 300 || c == nil || c.MaxAge >= 0 || c.Value != "" {
		t.Fatalf("sign out = %d %s, cookie %v; want the cookie cleared", code, body, c)
	}
	if got := b.signIn(); got != tok {
		t.Fatal("the sign-in after a sign-out gave another token")
	}
	if _, ok := a.me(tok); !ok {
		t.Fatal("signing out on a stand broke its shared session")
	}
}

func TestDevAccountSeededOnceAndLeftAlone(t *testing.T) {
	for name, extra := range map[string]map[string]string{
		"billing off": nil,
		"billing on": {"TP_PADDLE_API_KEY": "k", "TP_PADDLE_WEBHOOK_SECRET": "w", "TP_PADDLE_CLIENT_TOKEN": "c",
			"TP_PADDLE_PRICE_MONTHLY": "pri_m", "TP_PADDLE_PRICE_YEARLY": "pri_y", "TP_PADDLE_PRICE_YEAR_PASS": "pri_p", "TP_PADDLE_LIFETIME_PRODUCT": "pro_l", "TP_PADDLE_API_BASE": "http://127.0.0.1:1"},
	} {
		t.Run(name, func(t *testing.T) {
			url, tok := dbtest.MigratedURL(t), newToken(t)
			a := startStand(t, url, tok, extra)
			first := a.bootstrap(tok)
			if len(first.GetLists()) < 3 || len(first.GetTasks()) < 10 {
				t.Fatalf("the seed holds %d lists and %d tasks", len(first.GetLists()), len(first.GetTasks()))
			}
			if us := first.GetUserSettings(); len(us) != 1 || us[0].GetOnboardingPending() {
				t.Fatal("the welcome tour is pending")
			}
			if e := first.GetEntitlements(); len(e) != 1 || e[0].GetAccessUntil() != nil {
				t.Fatalf("entitlement = %v, want access without an end", e)
			}
			a.stop()

			// The person's changes since: a task renamed and the rest deleted, the password changed, the session expired.
			ctx := context.Background()
			pool, err := pgxpool.New(ctx, url)
			if err != nil {
				t.Fatal(err)
			}
			defer pool.Close()
			kept := first.GetTasks()[0].GetId()
			for _, st := range []string{
				`DELETE FROM task WHERE id <> '` + kept + `' AND parent_task_id IS NOT NULL`,
				`DELETE FROM task WHERE id <> '` + kept + `'`,
				`UPDATE task SET title = 'Mine now' WHERE id = '` + kept + `'`,
				`UPDATE app_user SET password_hash = NULL`,
				`UPDATE session SET expires_at = now() - interval '1 day'`,
			} {
				if _, err := pool.Exec(ctx, st); err != nil {
					t.Fatal(err)
				}
			}

			b := startStand(t, url, tok, extra)
			if got := b.signIn(); got != tok {
				t.Fatal("after the restart the sign-in gave another token")
			}
			again := b.bootstrap(tok)
			if ts := again.GetTasks(); len(ts) != 1 || ts[0].GetTitle() != "Mine now" {
				t.Fatalf("the restart touched the person's tasks: %v", ts)
			}
			if again.GetSyncId() != first.GetSyncId() || len(again.GetLists()) != len(first.GetLists()) {
				t.Fatalf("the restart wrote changes: sync id %d, was %d", again.GetSyncId(), first.GetSyncId())
			}
			var users, sessions int
			if err := pool.QueryRow(ctx, `SELECT (SELECT count(*) FROM app_user), (SELECT count(*) FROM session)`).Scan(&users, &sessions); err != nil {
				t.Fatal(err)
			}
			if users != 1 || sessions != 1 {
				t.Fatalf("%d users and %d sessions, want one of each", users, sessions)
			}
		})
	}
}

func TestDevAccountRefusesToStart(t *testing.T) {
	for want, extra := range map[string]map[string]string{
		"not allowed when TP_ENV=prod": {"TP_ENV": "prod"},
		"only for a dev stand":         {"TP_PUBLIC_ORIGIN": "https://todopia.app"},
	} {
		env := map[string]string{"TP_HTTP_ADDR": "127.0.0.1:0", "DATABASE_URL": "postgres://dummy", "TP_DEV_ACCOUNT_EMAIL": devEmail,
			"TP_DEV_ACCOUNT_PASSWORD": devPassword, "TP_DEV_ACCOUNT_TOKEN": newToken(t)}
		for k, v := range extra {
			env[k] = v
		}
		err := run(context.Background(), func(k string) string { return env[k] }, &syncBuf{})
		if err == nil || !strings.Contains(err.Error(), want) {
			t.Errorf("run = %v, want %q", err, want)
		}
	}
}
