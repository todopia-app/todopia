package config

import (
	"strings"
	"testing"

	"todopia/server/internal/platform/site"
)

func TestOneSiteByDefault(t *testing.T) {
	cfg, err := Load(env(map[string]string{"DATABASE_URL": "postgres://x", "TP_PUBLIC_ORIGIN": "https://plan.example"}))
	if err != nil {
		t.Fatal(err)
	}
	if s := cfg.Sites(); len(s) != 1 || s[0] != site.NewTodopia("https://plan.example") {
		t.Fatalf("sites = %+v", s)
	}
}

func TestTheSecondSite(t *testing.T) {
	base := map[string]string{"DATABASE_URL": "postgres://x", "TP_PUBLIC_ORIGIN": "https://todopia.app",
		"TP_BLOB_ENDPOINT": "https://s3.example", "TP_BLOB_REGION": "auto", "TP_BLOB_BUCKET": "b", "TP_BLOB_ACCESS_KEY_ID": "k", "TP_BLOB_SECRET_ACCESS_KEY": "s"}
	load := func(kv ...string) (Config, error) {
		m := map[string]string{}
		for k, v := range base {
			m[k] = v
		}
		for i := 0; i < len(kv); i += 2 {
			m[kv[i]] = kv[i+1]
		}
		return Load(env(m))
	}
	cfg, err := load("TP_CHILL_ORIGIN", "https://chillplanner.com", "TP_CHILL_MAIL_FROM", "Chill Planner <hi@chillplanner.com>")
	if err != nil {
		t.Fatal(err)
	}
	s := cfg.Sites()
	if len(s) != 2 || s[1] != site.NewChill("https://chillplanner.com", "Chill Planner <hi@chillplanner.com>") || s[1].OAuth || !s[1].PayFirst {
		t.Fatalf("sites = %+v", s)
	}
	// The bucket is reached from both.
	if o := strings.Join(cfg.Blob.CORSOrigins, " "); !strings.HasPrefix(o, "https://todopia.app https://chillplanner.com") {
		t.Fatalf("CORS origins = %s", o)
	}
	for _, tc := range []struct {
		name, want string
		kv         []string
	}{
		{"a path", "must be origins", []string{"TP_CHILL_ORIGIN", "https://chillplanner.com/app"}},
		{"a trailing slash", "must be origins", []string{"TP_CHILL_ORIGIN", "https://chillplanner.com/"}},
		{"the same host", "another host", []string{"TP_CHILL_ORIGIN", "https://TODOPIA.app:443"}},
		{"another scheme", "scheme", []string{"TP_CHILL_ORIGIN", "http://chillplanner.com"}},
		{"a bad sender", "TP_CHILL_MAIL_FROM", []string{"TP_CHILL_ORIGIN", "https://chillplanner.com", "TP_CHILL_MAIL_FROM", "nobody"}},
		{"a sender alone", "TP_CHILL_ORIGIN is required", []string{"TP_CHILL_MAIL_FROM", "a@b.example"}},
		{"a mail key alone", "TP_CHILL_ORIGIN is required", []string{"TP_CHILL_RESEND_API_KEY", "re_x"}},
		{"a mail key without a sender", "TP_CHILL_MAIL_FROM is required", []string{"TP_CHILL_ORIGIN", "https://chillplanner.com", "TP_CHILL_RESEND_API_KEY", "re_x"}},
		{"no sender in production", "TP_CHILL_MAIL_FROM is required", []string{"TP_CHILL_ORIGIN", "https://chillplanner.com", "TP_ENV", "prod"}},
	} {
		if _, err := load(tc.kv...); err == nil || !strings.Contains(err.Error(), tc.want) {
			t.Errorf("%s: %v, want %q", tc.name, err, tc.want)
		}
	}
}
