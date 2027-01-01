package mail

import (
	"bytes"
	"context"
	"io"
	"log/slog"
	"reflect"
	"strings"
	"testing"

	"todopia/server/internal/platform/config"
)

func TestFromConfigEnv(t *testing.T) {
	log := slog.New(slog.NewTextHandler(io.Discard, nil))
	if _, err := FromConfig(config.Config{Env: "dev"}, log); err != nil {
		t.Fatalf("dev without a Resend key: %v", err)
	}
	if _, err := FromConfig(config.Config{Env: "prod", ResendAPIKey: "re_fake_key", MailFrom: "a <a@example.com>"}, log); err != nil {
		t.Fatalf("prod with a Resend key: %v", err)
	}
	// Unreachable through config.Load (it refuses prod without a sender), but the log sender
	// prints codes, so the wiring refuses it on its own too, unless TP_MAIL_LOG says so.
	if _, err := FromConfig(config.Config{Env: "prod"}, log); err == nil {
		t.Fatal("prod without a sender got the log sender")
	}
}

func TestFromConfigOrder(t *testing.T) {
	log := slog.New(slog.NewTextHandler(io.Discard, nil))
	smtp := config.SMTP{Host: "smtp.example.com", Port: 587, TLS: "starttls"}
	ses := func(c config.Config) config.Config {
		c.SESRegion, c.SESAccessKeyID, c.SESSecretAccessKey = "eu-central-1", "AKID", "s"
		return c
	}
	resend := func(c config.Config) config.Config { c.ResendAPIKey = "re_fake_key"; return c }
	withSMTP := func(c config.Config) config.Config { c.SMTP = smtp; return c }
	typeOf := func(s Sender) string { return reflect.TypeOf(s).String() }
	kind := map[string]string{
		"ses":    typeOf(NewSES("r", "a", "s", "f", nil, "https://x", nil)),
		"resend": typeOf(NewResend("k", "f", nil, "https://x")),
		"smtp":   typeOf(NewSMTP(SMTPConfig{Host: "h", From: "f@x.y"})),
		"log":    typeOf(NewLog(log, "")),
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
		got, err := FromConfig(tc.cfg, log)
		if err != nil {
			t.Fatalf("%s: %v", tc.name, err)
		}
		if typeOf(got) != kind[tc.want] {
			t.Errorf("%s: sender = %s, want %s", tc.name, typeOf(got), tc.want)
		}
	}
}

// The log sender in prod warns at start: the sign-in codes are written to the log.
func TestFromConfigWarnsOnProdLog(t *testing.T) {
	var buf bytes.Buffer
	log := slog.New(slog.NewTextHandler(&buf, nil))
	if _, err := FromConfig(config.Config{Env: "prod", MailLog: true}, log); err != nil {
		t.Fatal(err)
	}
	for _, want := range []string{"level=WARN", "mail: TP_MAIL_LOG is on: sign-in codes are written to this log; set TP_SMTP_* before others sign up"} {
		if !strings.Contains(buf.String(), want) {
			t.Fatalf("log %q lacks %q", buf.String(), want)
		}
	}
	buf.Reset()
	if _, err := FromConfig(config.Config{Env: "dev"}, log); err != nil || buf.Len() != 0 {
		t.Fatalf("dev warned: %v %q", err, buf.String())
	}
}

func TestFromConfigPrefersSES(t *testing.T) {
	log := slog.New(slog.NewTextHandler(io.Discard, nil))
	cfg := config.Config{Env: "prod", MailFrom: "a <a@example.com>", ResendAPIKey: "re_fake_key",
		SESRegion: "eu-central-1", SESAccessKeyID: "AKID", SESSecretAccessKey: "s"}
	got, err := FromConfig(cfg, log)
	if err != nil {
		t.Fatal(err)
	}
	want := NewSES("eu-central-1", "AKID", "s", cfg.MailFrom, nil, "https://email.eu-central-1.amazonaws.com", nil)
	if reflect.TypeOf(got) != reflect.TypeOf(want) {
		t.Fatalf("sender = %T, want %T", got, want)
	}
}

func TestDelivers(t *testing.T) {
	for name, tc := range map[string]struct {
		cfg  config.Config
		want bool
	}{
		"ses":    {config.Config{SESRegion: "eu-central-1", SESAccessKeyID: "AKID", SESSecretAccessKey: "s"}, true},
		"resend": {config.Config{ResendAPIKey: "re_fake_key"}, true},
		"smtp":   {config.Config{SMTP: config.SMTP{Host: "smtp.example.com"}}, true},
		"log":    {config.Config{Env: "prod", MailLog: true}, false},
		"dev":    {config.Config{Env: "dev"}, false},
	} {
		if got := Delivers(tc.cfg); got != tc.want {
			t.Errorf("%s: Delivers = %v, want %v", name, got, tc.want)
		}
	}
}

type noted struct{ to *[]string }

func (n noted) Send(_ context.Context, m Message) error { *n.to = append(*n.to, m.To); return nil }

// A domain is verified in one Resend account: the second site's codes must not go out through the first one's.
func TestTheSecondSitesMailHasItsOwnAccount(t *testing.T) {
	log := slog.New(slog.NewTextHandler(io.Discard, nil))
	cfg := config.Config{Env: "prod", ResendAPIKey: "re_fake_a", MailFrom: "todopia <a@example.com>", ChillMailFrom: "Chill Planner <hi@example.org>"}
	if s, err := FromConfig(cfg, log); err != nil || reflect.TypeOf(s) != reflect.TypeOf(NewResend("k", "f", nil, "https://x")) {
		t.Fatalf("without a key of its own: %T %v", s, err)
	}
	cfg.ChillResendAPIKey = "re_fake_b"
	s, err := FromConfig(cfg, log)
	by, ok := s.(bySender)
	if err != nil || !ok {
		t.Fatalf("%T %v", s, err)
	}
	if k := by.own.(*resendSender).apiKey; k != "re_fake_b" {
		t.Fatalf("the second site sends with %q", k)
	}
	if k := by.rest.(*resendSender).apiKey; k != "re_fake_a" {
		t.Fatalf("todopia sends with %q", k)
	}
	var own, rest []string
	by.own, by.rest = noted{&own}, noted{&rest}
	for from, to := range map[string]string{cfg.ChillMailFrom: "chill", cfg.MailFrom: "todopia", "": "default"} {
		if err := by.Send(t.Context(), Message{From: from, To: to}); err != nil {
			t.Fatal(err)
		}
	}
	if len(own) != 1 || own[0] != "chill" || len(rest) != 2 {
		t.Fatalf("own %v, rest %v", own, rest)
	}
}
