package main

import (
	"bytes"
	"context"
	"encoding/base64"
	"io"
	"log/slog"
	"net/http"
	"net/url"
	"path/filepath"
	"reflect"
	"regexp"
	"strings"
	"sync"
	"testing"
	"time"

	"todopia/server/internal/platform/config"
	"todopia/server/internal/platform/mail"
	"todopia/server/internal/platform/push"
)

type syncBuf struct {
	mu sync.Mutex
	b  bytes.Buffer
}

func (s *syncBuf) Write(p []byte) (int, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.b.Write(p)
}

func (s *syncBuf) String() string {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.b.String()
}

func TestRunShutsDownOnCancel(t *testing.T) {
	env := map[string]string{"TP_HTTP_ADDR": "127.0.0.1:0", "DATABASE_URL": "postgres://dummy"}
	out := &syncBuf{}
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()

	done := make(chan error, 1)
	go func() { done <- run(ctx, func(k string) string { return env[k] }, out) }()

	deadline := time.Now().Add(5 * time.Second)
	for !strings.Contains(out.String(), "listening") {
		if time.Now().After(deadline) {
			t.Fatalf("server never logged listening; output: %q", out.String())
		}
		time.Sleep(10 * time.Millisecond)
	}
	cancel()

	select {
	case err := <-done:
		if err != nil {
			t.Fatalf("run returned %v", err)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("run did not return after cancel")
	}
}

func TestRunConfigError(t *testing.T) {
	err := run(context.Background(), func(string) string { return "" }, &syncBuf{})
	if err == nil || !strings.Contains(err.Error(), "DATABASE_URL is required") {
		t.Fatalf("err = %v", err)
	}
}

func TestServerStartsWithoutDB(t *testing.T) {
	env := map[string]string{
		"TP_HTTP_ADDR":            "127.0.0.1:0",
		"DATABASE_URL":            "postgres://todopia@127.0.0.1:1/none",
		"TP_GITHUB_CLIENT_ID":     "fake-github-id",
		"TP_GITHUB_CLIENT_SECRET": "fake-github-secret",
		// A dummy key and an unreachable fake: tests never reach api.unsplash.com.
		"TP_UNSPLASH_ACCESS_KEY": "fake-unsplash-key",
		"TP_UNSPLASH_API_BASE":   "http://127.0.0.1:1",
	}
	out := &syncBuf{}
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()

	done := make(chan error, 1)
	go func() { done <- run(ctx, func(k string) string { return env[k] }, out) }()

	var addr string
	deadline := time.Now().Add(5 * time.Second)
	for addr == "" {
		if time.Now().After(deadline) {
			t.Fatalf("server never logged listening; output: %q", out.String())
		}
		if m := regexp.MustCompile(`addr="?([^"\s]+)`).FindStringSubmatch(out.String()); m != nil {
			addr = m[1]
		}
		time.Sleep(10 * time.Millisecond)
	}

	// No keep-alive: a spare pooled connection that never carries a request would hold up
	// http.Server.Shutdown for 5 s.
	client := &http.Client{
		Transport:     &http.Transport{DisableKeepAlives: true},
		CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, "http://"+addr+"/healthz", nil)
	if err != nil {
		t.Fatal(err)
	}
	resp, err := client.Do(req)
	if err != nil {
		t.Fatalf("GET /healthz: %v", err)
	}
	body, _ := io.ReadAll(resp.Body)
	_ = resp.Body.Close()
	if resp.StatusCode != http.StatusServiceUnavailable || !strings.Contains(string(body), `"status":"degraded"`) {
		t.Fatalf("status %d body %s", resp.StatusCode, body)
	}

	// The sync endpoints are mounted behind the session middleware.
	req, err = http.NewRequestWithContext(ctx, http.MethodGet, "http://"+addr+"/sync/bootstrap?ws=x", nil)
	if err != nil {
		t.Fatal(err)
	}
	resp, err = client.Do(req)
	if err != nil {
		t.Fatalf("GET /sync/bootstrap: %v", err)
	}
	_ = resp.Body.Close()
	if resp.StatusCode != http.StatusUnauthorized {
		t.Fatalf("/sync/bootstrap without session = %d", resp.StatusCode)
	}

	// The cover proxy is mounted behind the session middleware.
	req, err = http.NewRequestWithContext(ctx, http.MethodGet, "http://"+addr+"/api/covers/unsplash/search?q=sea", nil)
	if err != nil {
		t.Fatal(err)
	}
	resp, err = client.Do(req)
	if err != nil {
		t.Fatalf("GET /api/covers/unsplash/search: %v", err)
	}
	_ = resp.Body.Close()
	if resp.StatusCode != http.StatusUnauthorized {
		t.Fatalf("/api/covers/unsplash/search without session = %d", resp.StatusCode)
	}

	// The auth endpoints are mounted with the configured providers only.
	req, err = http.NewRequestWithContext(ctx, http.MethodGet, "http://"+addr+"/api/auth/providers", nil)
	if err != nil {
		t.Fatal(err)
	}
	resp, err = client.Do(req)
	if err != nil {
		t.Fatalf("GET /api/auth/providers: %v", err)
	}
	body, _ = io.ReadAll(resp.Body)
	_ = resp.Body.Close()
	if resp.StatusCode != http.StatusOK || strings.TrimSpace(string(body)) != `{"providers":["github"]}` {
		t.Fatalf("/api/auth/providers = %d %s", resp.StatusCode, body)
	}

	// The GitHub start redirects to github.com with the callback on the public origin.
	req, err = http.NewRequestWithContext(ctx, http.MethodGet, "http://"+addr+"/api/auth/oauth/github/start?intent=signin", nil)
	if err != nil {
		t.Fatal(err)
	}
	resp, err = client.Do(req)
	if err != nil {
		t.Fatalf("GET github start: %v", err)
	}
	_ = resp.Body.Close()
	loc, err := url.Parse(resp.Header.Get("Location"))
	if resp.StatusCode != http.StatusFound || err != nil || loc.Host != "github.com" ||
		loc.Query().Get("redirect_uri") != "http://localhost:5173/api/auth/oauth/github/callback" || loc.Query().Get("client_id") != "fake-github-id" {
		t.Fatalf("github start = %d %q", resp.StatusCode, resp.Header.Get("Location"))
	}

	cancel()
	select {
	case err := <-done:
		if err != nil {
			t.Fatalf("run returned %v", err)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("run did not return after cancel")
	}
	if strings.Contains(out.String(), "fake-unsplash-key") {
		t.Fatalf("the Unsplash key is in the log: %q", out.String())
	}
}

// With a capture file and no VAPID keys push is on: the reminder loop runs (here against a database
// that refuses connections, so it only retries) and /api/push/key answers push_disabled; the server
// still stops within the shutdown grace.
func TestRunWithPushCaptureStopsWithinTheGrace(t *testing.T) {
	env := map[string]string{
		"TP_HTTP_ADDR":         "127.0.0.1:0",
		"DATABASE_URL":         "postgres://todopia@127.0.0.1:1/none",
		"TP_PUSH_CAPTURE_FILE": filepath.Join(t.TempDir(), "push.jsonl"),
	}
	out := &syncBuf{}
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()

	done := make(chan error, 1)
	go func() { done <- run(ctx, func(k string) string { return env[k] }, out) }()

	var addr string
	deadline := time.Now().Add(5 * time.Second)
	for addr == "" || !strings.Contains(out.String(), "reminder loop started") {
		if time.Now().After(deadline) {
			t.Fatalf("server never logged listening and the loop; output: %q", out.String())
		}
		if m := regexp.MustCompile(`addr="?([^"\s]+)`).FindStringSubmatch(out.String()); m != nil {
			addr = m[1]
		}
		time.Sleep(10 * time.Millisecond)
	}
	client := &http.Client{Transport: &http.Transport{DisableKeepAlives: true}}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, "http://"+addr+"/api/push/key", nil)
	if err != nil {
		t.Fatal(err)
	}
	resp, err := client.Do(req)
	if err != nil {
		t.Fatalf("GET /api/push/key: %v", err)
	}
	_ = resp.Body.Close()
	// The push endpoints are mounted (behind the session): not a 404 from the mux.
	if resp.StatusCode != http.StatusUnauthorized {
		t.Fatalf("/api/push/key without a session = %d", resp.StatusCode)
	}

	time.Sleep(100 * time.Millisecond) // the loop is mid-retry
	stopped := time.Now()
	cancel()
	select {
	case err := <-done:
		if err != nil {
			t.Fatalf("run returned %v", err)
		}
	case <-time.After(shutdownGrace):
		t.Fatal("run did not return within the shutdown grace")
	}
	if took := time.Since(stopped); took > 2*time.Second {
		t.Fatalf("shutdown took %v", took)
	}
}

func TestPushSender(t *testing.T) {
	if _, err := newPushSender(config.Config{Env: "dev", PushCaptureFile: "/tmp/x"}); err != nil {
		t.Fatalf("dev capture: %v", err)
	}
	pub, priv, err := push.GenerateVAPIDKeys()
	if err != nil {
		t.Fatal(err)
	}
	s, err := newPushSender(config.Config{Env: "prod", VAPIDPublic: pub, VAPIDPrivate: priv, VAPIDSubject: "mailto:a@example.com"})
	if err != nil {
		t.Fatalf("prod keys: %v", err)
	}
	if _, ok := s.(*push.WebPush); !ok {
		t.Fatalf("prod sender %T", s)
	}
	// A capture file wins over keys (e2e runs both), and is refused in prod on its own too.
	if s, _ := newPushSender(config.Config{Env: "dev", VAPIDPublic: pub, PushCaptureFile: "/tmp/x"}); s == nil {
		t.Fatal("no sender")
	} else if _, ok := s.(*push.Capture); !ok {
		t.Fatalf("capture with keys: %T", s)
	}
	if _, err := newPushSender(config.Config{Env: "prod", VAPIDPublic: pub, PushCaptureFile: "/tmp/x"}); err == nil {
		t.Fatal("prod got the capture sender")
	}
}

func TestMailSender(t *testing.T) {
	log := slog.New(slog.NewTextHandler(io.Discard, nil))
	if _, err := newMailSender(config.Config{Env: "dev"}, log); err != nil {
		t.Fatalf("dev without a Resend key: %v", err)
	}
	if _, err := newMailSender(config.Config{Env: "prod", ResendAPIKey: "re_fake_key", MailFrom: "a <a@example.com>"}, log); err != nil {
		t.Fatalf("prod with a Resend key: %v", err)
	}
	// Unreachable through config.Load (it refuses prod without a sender), but the log sender
	// prints codes, so the wiring refuses it on its own too, unless TP_MAIL_LOG says so.
	if _, err := newMailSender(config.Config{Env: "prod"}, log); err == nil {
		t.Fatal("prod without a sender got the log sender")
	}
}

func TestNewMailSenderOrder(t *testing.T) {
	log := slog.New(slog.NewTextHandler(io.Discard, nil))
	smtp := config.SMTP{Host: "smtp.example.com", Port: 587, TLS: "starttls"}
	ses := func(c config.Config) config.Config {
		c.SESRegion, c.SESAccessKeyID, c.SESSecretAccessKey = "eu-central-1", "AKID", "s"
		return c
	}
	resend := func(c config.Config) config.Config { c.ResendAPIKey = "re_fake_key"; return c }
	withSMTP := func(c config.Config) config.Config { c.SMTP = smtp; return c }
	typeOf := func(s mail.Sender) string { return reflect.TypeOf(s).String() }
	kind := map[string]string{
		"ses":    typeOf(mail.NewSES("r", "a", "s", "f", nil, "https://x", nil)),
		"resend": typeOf(mail.NewResend("k", "f", nil, "https://x")),
		"smtp":   typeOf(mail.NewSMTP(mail.SMTPConfig{Host: "h", From: "f@x.y"})),
		"log":    typeOf(mail.NewLog(log, "")),
	}
	base := config.Config{Env: "prod", MailFrom: "a <a@example.com>"}
	cases := []struct {
		name string
		cfg  config.Config
		want string
	}{
		{"ses beats resend and smtp", withSMTP(resend(ses(base))), "ses"},
		{"resend beats smtp", withSMTP(resend(base)), "resend"},
		{"smtp", withSMTP(base), "smtp"},
		{"smtp beats the log in prod", func() config.Config { c := withSMTP(base); c.MailLog = true; return c }(), "smtp"},
		{"log only on purpose in prod", func() config.Config { c := base; c.MailLog = true; return c }(), "log"},
		{"log in dev", config.Config{Env: "dev"}, "log"},
	}
	for _, tc := range cases {
		got, err := newMailSender(tc.cfg, log)
		if err != nil {
			t.Fatalf("%s: %v", tc.name, err)
		}
		if typeOf(got) != kind[tc.want] {
			t.Errorf("%s: sender = %s, want %s", tc.name, typeOf(got), tc.want)
		}
	}
}

// The log sender in prod warns at start: the sign-in codes are written to the log.
func TestNewMailSenderWarnsOnProdLog(t *testing.T) {
	var buf bytes.Buffer
	log := slog.New(slog.NewTextHandler(&buf, nil))
	if _, err := newMailSender(config.Config{Env: "prod", MailLog: true}, log); err != nil {
		t.Fatal(err)
	}
	for _, want := range []string{"level=WARN", "mail: TP_MAIL_LOG is on: sign-in codes are written to this log; set TP_SMTP_* before others sign up"} {
		if !strings.Contains(buf.String(), want) {
			t.Fatalf("log %q lacks %q", buf.String(), want)
		}
	}
	buf.Reset()
	if _, err := newMailSender(config.Config{Env: "dev"}, log); err != nil || buf.Len() != 0 {
		t.Fatalf("dev warned: %v %q", err, buf.String())
	}
}

// With the five TP_BLOB_* values the blob deletion loop runs (here against a database that refuses
// connections, so it only retries) and the server still stops within the shutdown grace; without them
// attachments are off and no loop starts.
func TestRunBlobDeletionLoop(t *testing.T) {
	blobEnv := map[string]string{
		"TP_BLOB_ENDPOINT": "http://127.0.0.1:1", "TP_BLOB_REGION": "us-east-1", "TP_BLOB_BUCKET": "todopia",
		"TP_BLOB_ACCESS_KEY_ID": "key-id", "TP_BLOB_SECRET_ACCESS_KEY": "key-secret",
	}
	for name, tc := range map[string]struct {
		blob bool
		logs string
	}{"on": {true, "blob deletion loop started"}, "off": {false, "attachments are off"}} {
		t.Run(name, func(t *testing.T) {
			env := map[string]string{"TP_HTTP_ADDR": "127.0.0.1:0", "DATABASE_URL": "postgres://todopia@127.0.0.1:1/none"}
			if tc.blob {
				for k, v := range blobEnv {
					env[k] = v
				}
			}
			out := &syncBuf{}
			ctx, cancel := context.WithCancel(context.Background())
			defer cancel()
			done := make(chan error, 1)
			go func() { done <- run(ctx, func(k string) string { return env[k] }, out) }()
			deadline := time.Now().Add(5 * time.Second)
			for !strings.Contains(out.String(), tc.logs) {
				if time.Now().After(deadline) {
					t.Fatalf("server never logged %q; output: %q", tc.logs, out.String())
				}
				time.Sleep(10 * time.Millisecond)
			}
			time.Sleep(100 * time.Millisecond) // the loop is mid-retry
			stopped := time.Now()
			cancel()
			select {
			case err := <-done:
				if err != nil {
					t.Fatalf("run returned %v", err)
				}
			case <-time.After(shutdownGrace):
				t.Fatal("run did not return within the shutdown grace")
			}
			if took := time.Since(stopped); took > 2*time.Second {
				t.Fatalf("shutdown took %v", took)
			}
			if strings.Contains(out.String(), "did not stop in time") {
				t.Fatalf("a loop did not stop: %q", out.String())
			}
		})
	}
}

// The calendars loop runs and the routes connect when a token key and Google's client are set;
// without them the routes answer calendars_off. Both stop within the grace.
func TestRunCalendarLoop(t *testing.T) {
	calEnv := map[string]string{
		"TP_CALENDAR_TOKEN_KEY": "k1:" + base64.StdEncoding.EncodeToString(bytes.Repeat([]byte{3}, 32)),
		"TP_GOOGLE_CLIENT_ID":   "fake-google-id", "TP_GOOGLE_CLIENT_SECRET": "fake-google-secret",
		// An unreachable fake: tests never reach Google.
		"TP_CALENDAR_GOOGLE_API_BASE": "http://127.0.0.1:1", "TP_CALENDAR_GOOGLE_AUTH_BASE": "http://127.0.0.1:1",
	}
	for name, tc := range map[string]struct {
		on       bool
		logs     string
		callback func(*http.Response) bool
	}{
		"on": {true, "calendar loop started", func(r *http.Response) bool {
			return r.StatusCode == http.StatusFound && r.Header.Get("Location") == "/app/#calendars=expired"
		}},
		"off": {false, "calendars are off", func(r *http.Response) bool { return r.StatusCode == http.StatusServiceUnavailable }},
	} {
		t.Run(name, func(t *testing.T) {
			env := map[string]string{"TP_HTTP_ADDR": "127.0.0.1:0", "DATABASE_URL": "postgres://todopia@127.0.0.1:1/none"}
			if tc.on {
				for k, v := range calEnv {
					env[k] = v
				}
			}
			out := &syncBuf{}
			ctx, cancel := context.WithCancel(context.Background())
			defer cancel()
			done := make(chan error, 1)
			go func() { done <- run(ctx, func(k string) string { return env[k] }, out) }()
			deadline := time.Now().Add(5 * time.Second)
			for !strings.Contains(out.String(), tc.logs) || !strings.Contains(out.String(), "listening") {
				if time.Now().After(deadline) {
					t.Fatalf("server never logged %q; output: %q", tc.logs, out.String())
				}
				time.Sleep(10 * time.Millisecond)
			}
			addr := regexp.MustCompile(`addr="?([^"\s]+)`).FindStringSubmatch(out.String())[1]
			client := &http.Client{
				Transport:     &http.Transport{DisableKeepAlives: true},
				CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
			}
			req, err := http.NewRequestWithContext(ctx, http.MethodGet, "http://"+addr+"/api/calendars/google/callback?state=s&code=c", nil)
			if err != nil {
				t.Fatal(err)
			}
			resp, err := client.Do(req)
			if err != nil {
				t.Fatal(err)
			}
			_ = resp.Body.Close()
			if !tc.callback(resp) {
				t.Fatalf("callback = %d %q", resp.StatusCode, resp.Header.Get("Location"))
			}
			stopped := time.Now()
			cancel()
			select {
			case err := <-done:
				if err != nil {
					t.Fatalf("run returned %v", err)
				}
			case <-time.After(shutdownGrace):
				t.Fatal("run did not return within the shutdown grace")
			}
			if took := time.Since(stopped); took > 2*time.Second {
				t.Fatalf("shutdown took %v", took)
			}
			if strings.Contains(out.String(), "did not stop in time") {
				t.Fatalf("a loop did not stop: %q", out.String())
			}
		})
	}
}

func TestNewMailSenderPrefersSES(t *testing.T) {
	log := slog.New(slog.NewTextHandler(io.Discard, nil))
	cfg := config.Config{Env: "prod", MailFrom: "a <a@example.com>", ResendAPIKey: "re_fake_key",
		SESRegion: "eu-central-1", SESAccessKeyID: "AKID", SESSecretAccessKey: "s"}
	got, err := newMailSender(cfg, log)
	if err != nil {
		t.Fatal(err)
	}
	want := mail.NewSES("eu-central-1", "AKID", "s", cfg.MailFrom, nil, "https://email.eu-central-1.amazonaws.com", nil)
	if reflect.TypeOf(got) != reflect.TypeOf(want) {
		t.Fatalf("sender = %T, want %T", got, want)
	}
}

// The lifecycle mail loop runs when TP_MAIL_PERSONAL_FROM is set (with its unsubscribe key) and stops within the
// grace; without it the server says the mail is off.
func TestRunLifecycleMailLoop(t *testing.T) {
	for name, tc := range map[string]struct {
		on   bool
		logs string
	}{"on": {true, "lifecycle mail loop started"}, "off": {false, "lifecycle mail is off"}} {
		t.Run(name, func(t *testing.T) {
			env := map[string]string{"TP_HTTP_ADDR": "127.0.0.1:0", "DATABASE_URL": "postgres://todopia@127.0.0.1:1/none"}
			if tc.on {
				env["TP_MAIL_PERSONAL_FROM"] = "Dima from todopia <dima@todopia.example>"
				env["TP_MAIL_REPLY_TO"] = "hello@todopia.app"
				env["TP_MAIL_UNSUBSCRIBE_KEY"] = base64.StdEncoding.EncodeToString([]byte("unsubscribe key for tests, 32 by"))
			}
			out := &syncBuf{}
			ctx, cancel := context.WithCancel(context.Background())
			defer cancel()
			done := make(chan error, 1)
			go func() { done <- run(ctx, func(k string) string { return env[k] }, out) }()
			deadline := time.Now().Add(5 * time.Second)
			for !strings.Contains(out.String(), tc.logs) {
				if time.Now().After(deadline) {
					t.Fatalf("server never logged %q; output: %q", tc.logs, out.String())
				}
				time.Sleep(10 * time.Millisecond)
			}
			cancel()
			select {
			case err := <-done:
				if err != nil {
					t.Fatalf("run returned %v", err)
				}
			case <-time.After(shutdownGrace):
				t.Fatal("run did not return within the shutdown grace")
			}
			if strings.Contains(out.String(), "did not stop in time") {
				t.Fatalf("a loop did not stop: %q", out.String())
			}
		})
	}
}

func TestBillingDepsMountsUnsubscribe(t *testing.T) {
	key := config.SecretKey("unsubscribe key for tests, 32 by")
	if d := billingDeps(config.Config{}, nil, nil, nil, nil); d != nil {
		t.Fatalf("billing and lifecycle mail off: %+v, want nil", d)
	}
	d := billingDeps(config.Config{MailPersonalFrom: "dima@todopia.example", MailUnsubscribeKey: key}, nil, nil, nil, nil)
	if d == nil || d.Unsubscribe == nil || d.Billing != nil {
		t.Fatalf("billing off, lifecycle mail on: %+v, want only the opt-out", d)
	}
}
