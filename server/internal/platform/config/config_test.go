package config

import (
	"bytes"
	"crypto/ecdh"
	"crypto/rand"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"log/slog"
	"reflect"
	"slices"
	"strings"
	"testing"
	"time"
)

func env(m map[string]string) func(string) string {
	return func(k string) string { return m[k] }
}

func TestLoadDefaults(t *testing.T) {
	cfg, err := Load(env(map[string]string{"DATABASE_URL": "postgres://x"}))
	if err != nil {
		t.Fatal(err)
	}
	if cfg.Env != "dev" || cfg.HTTPAddr != "127.0.0.1:8180" || cfg.LogLevel != slog.LevelInfo ||
		cfg.PublicOrigin != "http://localhost:5173" || cfg.DatabaseURL != "postgres://x" {
		t.Fatalf("unexpected defaults: %+v", cfg)
	}
}

func TestLoadErrors(t *testing.T) {
	_, err := Load(env(map[string]string{"TP_LOG_LEVEL": "loud", "TP_ENV": "staging"}))
	if err == nil {
		t.Fatal("expected error")
	}
	for _, want := range []string{
		"DATABASE_URL is required",
		`TP_LOG_LEVEL: unknown level "loud"`,
		"TP_ENV: must be dev or prod",
	} {
		if !strings.Contains(err.Error(), want) {
			t.Errorf("error %q missing %q", err, want)
		}
	}
}

func TestMailDefaultsInDev(t *testing.T) {
	cfg, err := Load(env(map[string]string{"DATABASE_URL": "postgres://x"}))
	if err != nil {
		t.Fatal(err)
	}
	if cfg.MailFrom != "todopia <noreply@localhost>" || cfg.ResendAPIKey != "" ||
		cfg.MailCaptureFile != "" || len(cfg.OAuth) != 0 {
		t.Fatalf("unexpected mail/oauth defaults: %+v", cfg)
	}
}

func TestMailEnv(t *testing.T) {
	cfg, err := Load(env(map[string]string{
		"DATABASE_URL":         "postgres://x",
		"TP_MAIL_FROM":         "todopia <hi@example.com>",
		"TP_RESEND_API_KEY":    "re_fake",
		"TP_MAIL_CAPTURE_FILE": "/tmp/mail.jsonl",
	}))
	if err != nil {
		t.Fatal(err)
	}
	if cfg.MailFrom != "todopia <hi@example.com>" || cfg.ResendAPIKey != "re_fake" || cfg.MailCaptureFile != "/tmp/mail.jsonl" {
		t.Fatalf("unexpected mail config: %+v", cfg)
	}
}

func TestProdRequiresResend(t *testing.T) {
	base := map[string]string{"DATABASE_URL": "postgres://x", "TP_ENV": "prod"}
	_, err := Load(env(base))
	if err == nil {
		t.Fatal("expected error")
	}
	for _, want := range []string{"TP_RESEND_API_KEY", "TP_MAIL_FROM"} {
		if !strings.Contains(err.Error(), want) {
			t.Errorf("error %q missing %q", err, want)
		}
	}

	ok := withBlob(withVAPID(t, map[string]string{"DATABASE_URL": "postgres://x", "TP_ENV": "prod", "TP_RESEND_API_KEY": "re_fake", "TP_MAIL_FROM": "todopia <noreply@example.com>", "TP_BILLING": "off"}))
	if _, err := Load(env(ok)); err != nil {
		t.Fatalf("prod with Resend configured: %v", err)
	}
}

func TestOAuthPartialIsError(t *testing.T) {
	_, err := Load(env(map[string]string{"DATABASE_URL": "postgres://x", "TP_GITHUB_CLIENT_ID": "id"}))
	if err == nil || !strings.Contains(err.Error(), "TP_GITHUB_CLIENT_SECRET") {
		t.Fatalf("error = %v, want one naming TP_GITHUB_CLIENT_SECRET", err)
	}
	_, err = Load(env(map[string]string{"DATABASE_URL": "postgres://x", "TP_GOOGLE_CLIENT_SECRET": "s"}))
	if err == nil || !strings.Contains(err.Error(), "TP_GOOGLE_CLIENT_ID") {
		t.Fatalf("error = %v, want one naming TP_GOOGLE_CLIENT_ID", err)
	}
}

func TestOAuthConfigured(t *testing.T) {
	cfg, err := Load(env(map[string]string{
		"DATABASE_URL":            "postgres://x",
		"TP_GITHUB_CLIENT_ID":     "gid",
		"TP_GITHUB_CLIENT_SECRET": "gsecret",
	}))
	if err != nil {
		t.Fatal(err)
	}
	if got := cfg.OAuth["github"]; got != (OAuthClient{ID: "gid", Secret: "gsecret"}) {
		t.Fatalf("OAuth[github] = %+v", got)
	}
	if len(cfg.OAuth) != 1 {
		t.Fatalf("OAuth = %+v, want only github", cfg.OAuth)
	}
}

// vapidPair returns a fresh VAPID key pair, base64url without padding.
func vapidPair(t *testing.T) (public, private string) {
	t.Helper()
	k, err := ecdh.P256().GenerateKey(rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	return base64.RawURLEncoding.EncodeToString(k.PublicKey().Bytes()), base64.RawURLEncoding.EncodeToString(k.Bytes())
}

// withVAPID adds a valid TP_VAPID_* triple to m.
func withVAPID(t *testing.T, m map[string]string) map[string]string {
	t.Helper()
	m["TP_VAPID_PUBLIC_KEY"], m["TP_VAPID_PRIVATE_KEY"] = vapidPair(t)
	m["TP_VAPID_SUBJECT"] = "mailto:ops@example.com"
	return m
}

func TestPushOffInDevByDefault(t *testing.T) {
	cfg, err := Load(env(map[string]string{"DATABASE_URL": "postgres://x"}))
	if err != nil {
		t.Fatal(err)
	}
	if cfg.PushOn() || cfg.VAPIDPublic != "" || cfg.VAPIDPrivate != "" || cfg.VAPIDSubject != "" || cfg.PushCaptureFile != "" {
		t.Fatalf("push config = %+v, want off", cfg)
	}
}

func TestPushCaptureFileOnlyTurnsPushOn(t *testing.T) {
	cfg, err := Load(env(map[string]string{"DATABASE_URL": "postgres://x", "TP_PUSH_CAPTURE_FILE": "/tmp/push.jsonl"}))
	if err != nil {
		t.Fatal(err)
	}
	if !cfg.PushOn() || cfg.PushCaptureFile != "/tmp/push.jsonl" {
		t.Fatalf("push config = %+v, want on with the capture file", cfg)
	}
}

func TestVAPIDConfigured(t *testing.T) {
	for _, subject := range []string{"mailto:ops@example.com", "https://todopia.app/contact"} {
		m := withVAPID(t, map[string]string{"DATABASE_URL": "postgres://x"})
		m["TP_VAPID_SUBJECT"] = subject
		cfg, err := Load(env(m))
		if err != nil {
			t.Fatalf("%s: %v", subject, err)
		}
		if !cfg.PushOn() || cfg.VAPIDPublic != m["TP_VAPID_PUBLIC_KEY"] || cfg.VAPIDPrivate != m["TP_VAPID_PRIVATE_KEY"] || cfg.VAPIDSubject != subject {
			t.Fatalf("push config = %+v", cfg)
		}
	}
}

func TestVAPIDPartialIsError(t *testing.T) {
	keys := []string{"TP_VAPID_PUBLIC_KEY", "TP_VAPID_PRIVATE_KEY", "TP_VAPID_SUBJECT"}
	full := withVAPID(t, map[string]string{})
	for i := range keys {
		for j := i; j < len(keys); j++ {
			m := map[string]string{"DATABASE_URL": "postgres://x", keys[i]: full[keys[i]], keys[j]: full[keys[j]]}
			_, err := Load(env(m))
			if err == nil || !strings.Contains(err.Error(), "TP_VAPID_*: set all three or none") {
				t.Errorf("%s + %s: error = %v", keys[i], keys[j], err)
			}
		}
	}
}

func TestVAPIDInvalidValues(t *testing.T) {
	otherPub, otherPriv := vapidPair(t)
	pub, _ := vapidPair(t)
	raw, _ := base64.RawURLEncoding.DecodeString(pub)
	for name, tc := range map[string]struct{ key, value, want string }{
		"64-byte public key":   {"TP_VAPID_PUBLIC_KEY", base64.RawURLEncoding.EncodeToString(raw[:64]), "TP_VAPID_PUBLIC_KEY"},
		"padded public key":    {"TP_VAPID_PUBLIC_KEY", base64.URLEncoding.EncodeToString(raw), "TP_VAPID_PUBLIC_KEY"},
		"std base64 public":    {"TP_VAPID_PUBLIC_KEY", "+" + otherPub[1:], "TP_VAPID_PUBLIC_KEY"},
		"31-byte private key":  {"TP_VAPID_PRIVATE_KEY", base64.RawURLEncoding.EncodeToString(make([]byte, 31)), "TP_VAPID_PRIVATE_KEY"},
		"zero private key":     {"TP_VAPID_PRIVATE_KEY", base64.RawURLEncoding.EncodeToString(make([]byte, 32)), "TP_VAPID_PRIVATE_KEY"},
		"mismatched pair":      {"TP_VAPID_PRIVATE_KEY", otherPriv, "TP_VAPID_PRIVATE_KEY: does not match TP_VAPID_PUBLIC_KEY"},
		"localhost mailto":     {"TP_VAPID_SUBJECT", "mailto:me@localhost", "TP_VAPID_SUBJECT"},
		"localhost https":      {"TP_VAPID_SUBJECT", "https://localhost:5173", "TP_VAPID_SUBJECT"},
		"dev localhost domain": {"TP_VAPID_SUBJECT", "mailto:me@app.localhost", "TP_VAPID_SUBJECT"},
		"http subject":         {"TP_VAPID_SUBJECT", "http://todopia.app", "TP_VAPID_SUBJECT"},
		"bare address":         {"TP_VAPID_SUBJECT", "ops@example.com", "TP_VAPID_SUBJECT"},
		"mailto without @":     {"TP_VAPID_SUBJECT", "mailto:ops", "TP_VAPID_SUBJECT"},
		"https without host":   {"TP_VAPID_SUBJECT", "https:///contact", "TP_VAPID_SUBJECT"},
	} {
		t.Run(name, func(t *testing.T) {
			m := withVAPID(t, map[string]string{"DATABASE_URL": "postgres://x"})
			m[tc.key] = tc.value
			_, err := Load(env(m))
			if err == nil || !strings.Contains(err.Error(), tc.want) {
				t.Fatalf("error = %v, want one naming %q", err, tc.want)
			}
		})
	}
}

func TestProdRequiresVAPID(t *testing.T) {
	base := map[string]string{"DATABASE_URL": "postgres://x", "TP_ENV": "prod", "TP_RESEND_API_KEY": "re_fake", "TP_MAIL_FROM": "noreply@example.com"}
	_, err := Load(env(base))
	if err == nil {
		t.Fatal("expected error")
	}
	for _, want := range []string{"TP_VAPID_PUBLIC_KEY", "TP_VAPID_PRIVATE_KEY", "TP_VAPID_SUBJECT", "TP_ENV=prod"} {
		if !strings.Contains(err.Error(), want) {
			t.Errorf("error %q missing %q", err, want)
		}
	}
}

func TestProdRefusesPushCaptureFile(t *testing.T) {
	m := withVAPID(t, map[string]string{"DATABASE_URL": "postgres://x", "TP_ENV": "prod", "TP_RESEND_API_KEY": "re_fake", "TP_MAIL_FROM": "noreply@example.com"})
	m["TP_PUSH_CAPTURE_FILE"] = "/tmp/push.jsonl"
	_, err := Load(env(m))
	if err == nil || !strings.Contains(err.Error(), "TP_PUSH_CAPTURE_FILE") {
		t.Fatalf("error = %v, want one naming TP_PUSH_CAPTURE_FILE", err)
	}
}

// blobEnv is a valid TP_BLOB_* five.
var blobEnv = map[string]string{
	"TP_BLOB_ENDPOINT":          "https://acc.r2.cloudflarestorage.com",
	"TP_BLOB_REGION":            "auto",
	"TP_BLOB_BUCKET":            "todopia",
	"TP_BLOB_ACCESS_KEY_ID":     "key-id",
	"TP_BLOB_SECRET_ACCESS_KEY": "key-secret",
}

// withBlob adds the TP_BLOB_* five to m.
func withBlob(m map[string]string) map[string]string {
	for k, v := range blobEnv {
		m[k] = v
	}
	return m
}

// prodEnv is a valid production environment.
func prodEnv(t *testing.T) map[string]string {
	t.Helper()
	return withBlob(withVAPID(t, map[string]string{"DATABASE_URL": "postgres://x", "TP_ENV": "prod", "TP_RESEND_API_KEY": "re_fake", "TP_MAIL_FROM": "noreply@example.com", "TP_BILLING": "off"}))
}

func TestBlobOffWithoutTheFive(t *testing.T) {
	cfg, err := Load(env(map[string]string{"DATABASE_URL": "postgres://x"}))
	if err != nil {
		t.Fatal(err)
	}
	if cfg.Blob != nil {
		t.Fatalf("Blob = %+v, want nil (attachments off)", cfg.Blob)
	}
}

func TestBlobConfigured(t *testing.T) {
	cfg, err := Load(env(withBlob(map[string]string{"DATABASE_URL": "postgres://x"})))
	if err != nil {
		t.Fatal(err)
	}
	b := cfg.Blob
	if b == nil || b.Endpoint != blobEnv["TP_BLOB_ENDPOINT"] || b.Region != "auto" || b.Bucket != "todopia" ||
		b.AccessKeyID != "key-id" || b.SecretAccessKey != "key-secret" {
		t.Fatalf("Blob = %+v", b)
	}
}

// TestBlobSecretNeverPrinted: no fmt verb nor JSON of the config or of the Blob shows the secret key
// (it would end up in a log); its presence is shown as "set".
func TestBlobSecretNeverPrinted(t *testing.T) {
	const secret = "s3cr3t-blob-secret-access-key"
	m := withBlob(map[string]string{"DATABASE_URL": "postgres://x"})
	m["TP_BLOB_SECRET_ACCESS_KEY"] = secret
	cfg, err := Load(env(m))
	if err != nil {
		t.Fatal(err)
	}
	if cfg.Blob == nil || cfg.Blob.SecretAccessKey != secret {
		t.Fatalf("SecretAccessKey not loaded")
	}
	jsCfg, err := json.Marshal(cfg)
	if err != nil {
		t.Fatal(err)
	}
	jsBlob, err := json.Marshal(cfg.Blob)
	if err != nil {
		t.Fatal(err)
	}
	b := *cfg.Blob
	printed := []string{string(jsCfg), string(jsBlob), fmt.Sprint(b), fmt.Sprint(cfg.Blob), fmt.Sprintf("%#v", cfg.Blob)}
	// The verbs come from a list: vet refuses %s, %q and %x on a struct, which fmt still prints.
	for _, verb := range []string{"%v", "%+v", "%#v", "%s", "%q", "%x"} {
		printed = append(printed, fmt.Sprintf(verb, b), fmt.Sprintf(verb, cfg.Blob))
	}
	for _, s := range printed {
		if strings.Contains(s, secret) || strings.Contains(s, fmt.Sprintf("%x", secret)) {
			t.Fatalf("the secret is printed: %s", s)
		}
	}
	for _, s := range []string{string(jsCfg), string(jsBlob)} {
		if !strings.Contains(s, `"SecretAccessKey":"set"`) || !strings.Contains(s, `"Bucket":"todopia"`) {
			t.Fatalf("JSON does not show the key's presence and the bucket: %s", s)
		}
	}
	if s := fmt.Sprintf("%+v", b); !strings.Contains(s, "SecretAccessKey:set") || !strings.Contains(s, "Bucket:todopia") {
		t.Fatalf("formatted Blob = %s", s)
	}
}

func TestBlobPartialIsError(t *testing.T) {
	for missing := range blobEnv {
		t.Run(missing, func(t *testing.T) {
			m := withBlob(map[string]string{"DATABASE_URL": "postgres://x"})
			delete(m, missing)
			_, err := Load(env(m))
			if err == nil || !strings.Contains(err.Error(), "TP_BLOB_*: set all five or none") {
				t.Fatalf("error = %v", err)
			}
		})
	}
	_, err := Load(env(map[string]string{"DATABASE_URL": "postgres://x", "TP_BLOB_BUCKET": "b"}))
	if err == nil || !strings.Contains(err.Error(), "TP_BLOB_*: set all five or none") {
		t.Fatalf("one of five: error = %v", err)
	}
}

func TestBlobInvalidEndpoint(t *testing.T) {
	for _, ep := range []string{"acc.r2.cloudflarestorage.com", "ftp://host", "https://", "https://host/path"} {
		m := withBlob(map[string]string{"DATABASE_URL": "postgres://x"})
		m["TP_BLOB_ENDPOINT"] = ep
		_, err := Load(env(m))
		if err == nil || !strings.Contains(err.Error(), "TP_BLOB_ENDPOINT") {
			t.Errorf("%q: error = %v, want one naming TP_BLOB_ENDPOINT", ep, err)
		}
	}
}

func TestProdRequiresBlob(t *testing.T) {
	m := prodEnv(t)
	for k := range blobEnv {
		delete(m, k)
	}
	_, err := Load(env(m))
	if err == nil || !strings.Contains(err.Error(), "TP_BLOB_") || !strings.Contains(err.Error(), "TP_ENV=prod") {
		t.Fatalf("error = %v, want TP_BLOB_* required when TP_ENV=prod", err)
	}
	if _, err := Load(env(prodEnv(t))); err != nil {
		t.Fatalf("a full prod environment: %v", err)
	}
}

func TestBlobCORSOriginsDefaultInDev(t *testing.T) {
	cfg, err := Load(env(withBlob(map[string]string{"DATABASE_URL": "postgres://x"})))
	if err != nil {
		t.Fatal(err)
	}
	want := []string{"http://localhost:5173", "http://127.0.0.1:5173", "http://localhost:4173", "http://localhost:4174", "http://127.0.0.1:4174"}
	if !slices.Equal(cfg.Blob.CORSOrigins, want) {
		t.Fatalf("CORSOrigins = %q, want %q", cfg.Blob.CORSOrigins, want)
	}

	// Another public origin comes first, then the dev list.
	m := withBlob(map[string]string{"DATABASE_URL": "postgres://x", "TP_PUBLIC_ORIGIN": "http://app.localhost:8080"})
	if cfg, err = Load(env(m)); err != nil {
		t.Fatal(err)
	}
	if !slices.Equal(cfg.Blob.CORSOrigins, append([]string{"http://app.localhost:8080"}, want...)) {
		t.Fatalf("CORSOrigins = %q", cfg.Blob.CORSOrigins)
	}
}

func TestBlobCORSOriginsDefaultInProd(t *testing.T) {
	m := prodEnv(t)
	m["TP_PUBLIC_ORIGIN"] = "https://todopia.app"
	cfg, err := Load(env(m))
	if err != nil {
		t.Fatal(err)
	}
	if !slices.Equal(cfg.Blob.CORSOrigins, []string{"https://todopia.app"}) {
		t.Fatalf("CORSOrigins = %q, want only the public origin", cfg.Blob.CORSOrigins)
	}
}

func TestBlobCORSOriginsExplicit(t *testing.T) {
	m := withBlob(map[string]string{"DATABASE_URL": "postgres://x", "TP_BLOB_CORS_ORIGINS": "https://a.example.com, http://localhost:4174"})
	cfg, err := Load(env(m))
	if err != nil {
		t.Fatal(err)
	}
	if !slices.Equal(cfg.Blob.CORSOrigins, []string{"https://a.example.com", "http://localhost:4174"}) {
		t.Fatalf("CORSOrigins = %q", cfg.Blob.CORSOrigins)
	}
	for _, bad := range []string{"https://a.example.com/path", "a.example.com", "https://a.example.com,,http://x", "*"} {
		m["TP_BLOB_CORS_ORIGINS"] = bad
		if _, err := Load(env(m)); err == nil || !strings.Contains(err.Error(), "TP_BLOB_CORS_ORIGINS") {
			t.Errorf("%q: error = %v, want one naming TP_BLOB_CORS_ORIGINS", bad, err)
		}
	}
}

func TestStorageQuota(t *testing.T) {
	cfg, err := Load(env(map[string]string{"DATABASE_URL": "postgres://x"}))
	if err != nil {
		t.Fatal(err)
	}
	if cfg.StorageQuotaBytes != 1_073_741_824 {
		t.Fatalf("StorageQuotaBytes = %d, want 1 GiB", cfg.StorageQuotaBytes)
	}
	if cfg, err = Load(env(map[string]string{"DATABASE_URL": "postgres://x", "TP_STORAGE_QUOTA_BYTES": "5000"})); err != nil || cfg.StorageQuotaBytes != 5000 {
		t.Fatalf("StorageQuotaBytes = %d (%v), want 5000", cfg.StorageQuotaBytes, err)
	}
	for _, bad := range []string{"0", "-1", "lots", "1.5"} {
		if _, err := Load(env(map[string]string{"DATABASE_URL": "postgres://x", "TP_STORAGE_QUOTA_BYTES": bad})); err == nil || !strings.Contains(err.Error(), "TP_STORAGE_QUOTA_BYTES") {
			t.Errorf("%q: error = %v, want one naming TP_STORAGE_QUOTA_BYTES", bad, err)
		}
	}
}

// The paid plans' quota (billing spec §5.3, ruling R4): 10 GiB unless TP_STORAGE_QUOTA_PAID_BYTES says otherwise.
func TestStorageQuotaPaid(t *testing.T) {
	cfg, err := Load(env(map[string]string{"DATABASE_URL": "postgres://x"}))
	if err != nil {
		t.Fatal(err)
	}
	if cfg.StorageQuotaPaidBytes != 10_737_418_240 {
		t.Fatalf("StorageQuotaPaidBytes = %d, want 10 GiB", cfg.StorageQuotaPaidBytes)
	}
	if cfg, err = Load(env(map[string]string{"DATABASE_URL": "postgres://x", "TP_STORAGE_QUOTA_PAID_BYTES": "7000"})); err != nil || cfg.StorageQuotaPaidBytes != 7000 {
		t.Fatalf("StorageQuotaPaidBytes = %d (%v), want 7000", cfg.StorageQuotaPaidBytes, err)
	}
	for _, bad := range []string{"0", "-1", "lots", "1.5"} {
		if _, err := Load(env(map[string]string{"DATABASE_URL": "postgres://x", "TP_STORAGE_QUOTA_PAID_BYTES": bad})); err == nil || !strings.Contains(err.Error(), "TP_STORAGE_QUOTA_PAID_BYTES") {
			t.Errorf("%q: error = %v, want one naming TP_STORAGE_QUOTA_PAID_BYTES", bad, err)
		}
	}
}

func TestMetnoBase(t *testing.T) {
	base := map[string]string{"DATABASE_URL": "postgres://x"}
	cfg, err := Load(env(base))
	if err != nil || cfg.Metno.BaseURL != "https://api.met.no/weatherapi" {
		t.Fatalf("default: %+v, %v", cfg.Metno, err)
	}
	for raw, want := range map[string]string{
		"http://127.0.0.1:4010":          "http://127.0.0.1:4010",
		"http://127.0.0.1:4010/":         "http://127.0.0.1:4010",
		"https://api.met.no/weatherapi/": "https://api.met.no/weatherapi",
	} {
		cfg, err := Load(env(map[string]string{"DATABASE_URL": "postgres://x", "TP_METNO_BASE_URL": raw}))
		if err != nil || cfg.Metno.BaseURL != want {
			t.Errorf("%s: %q, %v, want %q", raw, cfg.Metno.BaseURL, err, want)
		}
	}
	for _, raw := range []string{"api.met.no", "ftp://api.met.no", "https://api.met.no?x=1", "https://api.met.no#x", "https://u:p@api.met.no", "https://"} {
		_, err := Load(env(map[string]string{"DATABASE_URL": "postgres://x", "TP_METNO_BASE_URL": raw}))
		if err == nil || !strings.Contains(err.Error(), "TP_METNO_BASE_URL") {
			t.Errorf("%q: error = %v, want one naming TP_METNO_BASE_URL", raw, err)
		}
	}
}

func TestRatesURL(t *testing.T) {
	load := func(raw string) (Config, error) {
		return Load(env(map[string]string{"DATABASE_URL": "postgres://x", "TP_RATES_URL": raw}))
	}
	for raw, want := range map[string]string{
		"":                               "https://api.frankfurter.dev/v2/rates",
		"http://127.0.0.1:4011/v2/rates": "http://127.0.0.1:4011/v2/rates",
		"off":                            "",
	} {
		if cfg, err := load(raw); err != nil || cfg.RatesURL != want {
			t.Errorf("%q: %q, %v, want %q", raw, cfg.RatesURL, err, want)
		}
	}
	for _, raw := range []string{"api.frankfurter.dev", "https://x.test/rates?base=EUR"} {
		if _, err := load(raw); err == nil || !strings.Contains(err.Error(), "TP_RATES_URL") {
			t.Errorf("%q: error = %v, want one naming TP_RATES_URL", raw, err)
		}
	}
}

func TestUnsplashDefaults(t *testing.T) {
	cfg, err := Load(env(map[string]string{"DATABASE_URL": "postgres://x"}))
	if err != nil {
		t.Fatal(err)
	}
	if cfg.Unsplash.AccessKey != "" || cfg.Unsplash.APIBase != "https://api.unsplash.com" {
		t.Fatalf("Unsplash defaults: %+v", cfg.Unsplash)
	}
}

func TestUnsplashEnv(t *testing.T) {
	for raw, want := range map[string]string{
		"http://127.0.0.1:4010":     "http://127.0.0.1:4010",
		"http://127.0.0.1:4010/":    "http://127.0.0.1:4010",
		"https://api.unsplash.com/": "https://api.unsplash.com",
	} {
		cfg, err := Load(env(map[string]string{
			"DATABASE_URL": "postgres://x", "TP_UNSPLASH_ACCESS_KEY": "test-key", "TP_UNSPLASH_API_BASE": raw,
		}))
		if err != nil {
			t.Fatalf("%s: %v", raw, err)
		}
		if cfg.Unsplash.AccessKey != "test-key" || cfg.Unsplash.APIBase != want {
			t.Fatalf("%s: Unsplash = %+v, base %q", raw, cfg.Unsplash, cfg.Unsplash.APIBase)
		}
	}
}

func TestUnsplashBadBase(t *testing.T) {
	for _, raw := range []string{
		"api.unsplash.com",                 // not absolute
		"//api.unsplash.com",               // no scheme
		"ftp://api.unsplash.com",           // not http(s)
		"https://",                         // no host
		"https://api.unsplash.com/v1",      // a path
		"https://api.unsplash.com/%2F",     // an escaped path
		"https://api.unsplash.com?x=1",     // a query
		"https://api.unsplash.com/?",       // an empty query
		"https://api.unsplash.com#x",       // a fragment
		"https://api.unsplash.com/#",       // an empty fragment
		"https://user:pw@api.unsplash.com", // userinfo
		"https://user@api.unsplash.com",    // a user
		"mailto:x@api.unsplash.com",        // opaque
		"https://api.unsplash .com",        // unparsable
	} {
		_, err := Load(env(map[string]string{"DATABASE_URL": "postgres://x", "TP_UNSPLASH_API_BASE": raw}))
		if err == nil || !strings.Contains(err.Error(), "TP_UNSPLASH_API_BASE") {
			t.Errorf("%q: error = %v, want one naming TP_UNSPLASH_API_BASE", raw, err)
		}
	}
}

func TestUnsplashProdNeedsHTTPS(t *testing.T) {
	prod := prodEnv(t)
	prod["TP_UNSPLASH_API_BASE"] = "http://api.unsplash.com"
	if _, err := Load(env(prod)); err == nil || !strings.Contains(err.Error(), "must be https when TP_ENV=prod") {
		t.Fatalf("prod with an http base: error = %v", err)
	}
	delete(prod, "TP_UNSPLASH_API_BASE")
	if _, err := Load(env(prod)); err != nil {
		t.Fatalf("prod with the default base: %v", err)
	}
}

func TestUnsplashBadKey(t *testing.T) {
	const key = "bad key\nX-Injected: 1"
	_, err := Load(env(map[string]string{"DATABASE_URL": "postgres://x", "TP_UNSPLASH_ACCESS_KEY": key}))
	if err == nil || !strings.Contains(err.Error(), "TP_UNSPLASH_ACCESS_KEY") {
		t.Fatalf("error = %v, want one naming TP_UNSPLASH_ACCESS_KEY", err)
	}
	if strings.Contains(err.Error(), "bad key") {
		t.Fatalf("the error shows the key: %v", err)
	}
}

// TestUnsplashKeyNeverPrinted: no fmt verb nor JSON shows the key (it would end up in a log).
func TestUnsplashKeyNeverPrinted(t *testing.T) {
	const key = "s3cr3t-unsplash-access-key"
	cfg, err := Load(env(map[string]string{"DATABASE_URL": "postgres://x", "TP_UNSPLASH_ACCESS_KEY": key}))
	if err != nil {
		t.Fatal(err)
	}
	if cfg.Unsplash.AccessKey != key {
		t.Fatalf("AccessKey not loaded")
	}
	js, err := json.Marshal(cfg)
	if err != nil {
		t.Fatal(err)
	}
	printed := []string{fmt.Sprint(cfg), fmt.Sprint(cfg.Unsplash), fmt.Sprintf("%#v", &cfg), string(js)}
	// The verbs come from a list: vet refuses %s, %q and %x on Config's *Blob field, which fmt still prints.
	for _, verb := range []string{"%v", "%+v", "%#v", "%s", "%q", "%x"} {
		printed = append(printed, fmt.Sprintf(verb, cfg))
	}
	for _, s := range printed {
		if strings.Contains(s, key) || strings.Contains(s, fmt.Sprintf("%x", key)) {
			t.Fatalf("the key is printed: %s", s)
		}
		if !strings.Contains(s, "AccessKey:set") && !strings.Contains(s, `"AccessKey":"set"`) {
			t.Fatalf("the key's presence is not shown: %s", s)
		}
	}
}

func TestNativeRedirect(t *testing.T) {
	cfg, err := Load(env(map[string]string{"DATABASE_URL": "postgres://x"}))
	if err != nil || cfg.NativeRedirect != "" {
		t.Fatalf("default: %q %v, want empty (native OAuth off)", cfg.NativeRedirect, err)
	}
	// Dev (TP_PUBLIC_ORIGIN http://localhost:5173): a custom scheme or http(s) on our host.
	for _, ok := range []string{"com.todopia.app:/oauth", "com.todopia.app:/oauth?x=1", "https://localhost:5173/api/auth/oauth/native", "http://localhost:5173/api/auth/oauth/native"} {
		cfg, err := Load(env(map[string]string{"DATABASE_URL": "postgres://x", "TP_NATIVE_REDIRECT_URI": ok}))
		if err != nil || cfg.NativeRedirect != ok {
			t.Fatalf("dev %s: %q %v", ok, cfg.NativeRedirect, err)
		}
	}
	for _, bad := range []string{"/oauth", "oauth", "com.todopia.app:oauth", "com.todopia.app:/oauth#x", "com.todopia.app:/oauth#",
		"https://u:p@localhost:5173/x", "com.todopia.app:/o auth", "%zz:/x", "https://evil.example/x", "http://todopia.app/x",
		"javascript:/alert(1)", "data:/text/html,x", "file:/etc/passwd", "Com.Todopia.App:/oauth"} {
		_, err := Load(env(map[string]string{"DATABASE_URL": "postgres://x", "TP_NATIVE_REDIRECT_URI": bad}))
		if err == nil || !strings.Contains(err.Error(), "TP_NATIVE_REDIRECT_URI") {
			t.Errorf("dev %q: err = %v", bad, err)
		}
	}
	// Prod: only https on TP_PUBLIC_ORIGIN's host (RFC 8252 §8.1).
	prod := func(v string) error {
		m := prodEnv(t)
		m["TP_PUBLIC_ORIGIN"] = "https://todopia.app"
		m["TP_NATIVE_REDIRECT_URI"] = v
		_, err := Load(env(m))
		return err
	}
	if err := prod("https://todopia.app/api/auth/oauth/native"); err != nil {
		t.Fatalf("prod https on our host: %v", err)
	}
	for _, bad := range []string{"com.todopia.app:/oauth", "http://todopia.app/api/auth/oauth/native", "https://evil.example/api/auth/oauth/native", "https://www.todopia.app/x"} {
		if err := prod(bad); err == nil || !strings.Contains(err.Error(), "TP_NATIVE_REDIRECT_URI") {
			t.Errorf("prod %q: err = %v", bad, err)
		}
	}
}

func TestAndroidAppLinks(t *testing.T) {
	fp := func(b string) string { return strings.TrimSuffix(strings.Repeat(b+":", 32), ":") }
	cfg, err := Load(env(map[string]string{"DATABASE_URL": "postgres://x"}))
	if err != nil || cfg.AndroidApps != nil {
		t.Fatalf("default: %v %v", cfg.AndroidApps, err)
	}
	cfg, err = Load(env(map[string]string{"DATABASE_URL": "postgres://x",
		"TP_ANDROID_APP_LINKS": "com.todopia.app=" + strings.ToLower(fp("AB")) + ", " + fp("01") + ",com.todopia.app.debug=" + fp("CD")}))
	if err != nil {
		t.Fatal(err)
	}
	want := []AndroidApp{{"com.todopia.app", []string{fp("AB"), fp("01")}}, {"com.todopia.app.debug", []string{fp("CD")}}}
	if !reflect.DeepEqual(cfg.AndroidApps, want) {
		t.Fatalf("apps = %+v", cfg.AndroidApps)
	}
	for _, bad := range []string{fp("AB"), "com.todopia.app=", "com.todopia.app=AB:CD", "app=" + fp("AB"), "com.todopia.app=" + fp("GG"), "com.todopia.app=" + fp("AB") + ","} {
		if _, err := Load(env(map[string]string{"DATABASE_URL": "postgres://x", "TP_ANDROID_APP_LINKS": bad})); err == nil || !strings.Contains(err.Error(), "TP_ANDROID_APP_LINKS") {
			t.Errorf("%q: err = %v", bad, err)
		}
	}
}

func TestIOSAppIDs(t *testing.T) {
	cfg, err := Load(env(map[string]string{"DATABASE_URL": "postgres://x"}))
	if err != nil || cfg.IOSApps != nil {
		t.Fatalf("default: %v %v", cfg.IOSApps, err)
	}
	cfg, err = Load(env(map[string]string{"DATABASE_URL": "postgres://x",
		"TP_IOS_APP_IDS": "abcde12345.com.todopia.app , ABCDE12345.com.todopia.app.dev-build"}))
	if err != nil {
		t.Fatal(err)
	}
	want := []string{"ABCDE12345.com.todopia.app", "ABCDE12345.com.todopia.app.dev-build"}
	if !reflect.DeepEqual(cfg.IOSApps, want) {
		t.Fatalf("apps = %+v", cfg.IOSApps)
	}
	for _, bad := range []string{"com.todopia.app", "ABCDE1234.com.todopia.app", "ABCDE123456.com.todopia.app", "ABCDE12345.todopia",
		"ABCDE12345.com..app", "ABCDE12345.com.todopia_app.x", "ABCDE12345.com.todopia.app,", "ABCDE-2345.com.todopia.app", "ABCDE12345.com.todo pia.app",
		`ABCDE12345.com.todopia.app"`} {
		if _, err := Load(env(map[string]string{"DATABASE_URL": "postgres://x", "TP_IOS_APP_IDS": bad})); err == nil || !strings.Contains(err.Error(), "TP_IOS_APP_IDS") {
			t.Errorf("%q: err = %v", bad, err)
		}
	}
}

func calendarKey(b byte) string {
	return base64.StdEncoding.EncodeToString(bytes.Repeat([]byte{b}, 32))
}

func TestCalendarKeyParsing(t *testing.T) {
	cfg, err := Load(env(map[string]string{"DATABASE_URL": "postgres://x", "TP_CALENDAR_TOKEN_KEY": "k2:" + calendarKey(2) + ", k1:" + calendarKey(1)}))
	if err != nil {
		t.Fatal(err)
	}
	c := cfg.Calendar
	if c.CurrentKey != "k2" || len(c.TokenKeys) != 2 || !bytes.Equal(c.TokenKeys["k1"], bytes.Repeat([]byte{1}, 32)) {
		t.Fatalf("calendar = %+v keys %d", c.CurrentKey, len(c.TokenKeys))
	}
	if c.Poll != time.Minute || c.APIBase != "" || c.AuthBase != "" {
		t.Fatalf("dev defaults: poll %v api %q auth %q", c.Poll, c.APIBase, c.AuthBase)
	}
	if got := cfg.CalendarProviders(); !cfg.CalendarsOn() || !slices.Equal(got, []string{"icloud", "link"}) {
		t.Fatalf("without Google's OAuth client: %v", got)
	}
	cfg, err = Load(env(map[string]string{"DATABASE_URL": "postgres://x", "TP_CALENDAR_TOKEN_KEY": "k1:" + calendarKey(1),
		"TP_GOOGLE_CLIENT_ID": "id", "TP_GOOGLE_CLIENT_SECRET": "secret", "TP_CALENDAR_POLL": "30s",
		"TP_CALENDAR_GOOGLE_API_BASE": "http://127.0.0.1:9999", "TP_CALENDAR_GOOGLE_AUTH_BASE": "http://127.0.0.1:9999/", "TP_CALENDAR_LINK_BASE": "http://127.0.0.1:9998"}))
	if err != nil {
		t.Fatal(err)
	}
	if got := cfg.CalendarProviders(); !slices.Equal(got, []string{"google", "icloud", "link"}) {
		t.Fatalf("with Google's OAuth client: %v", got)
	}
	if cfg.Calendar.LinkBase != "http://127.0.0.1:9998" {
		t.Fatalf("link base = %q", cfg.Calendar.LinkBase)
	}
	if !cfg.CalendarsOn() || cfg.Calendar.Poll != 30*time.Second || cfg.Calendar.APIBase != "http://127.0.0.1:9999" || cfg.Calendar.AuthBase != "http://127.0.0.1:9999" {
		t.Fatalf("calendar = %v on %v", cfg.Calendar, cfg.CalendarsOn())
	}
	if cfg, _ := Load(env(map[string]string{"DATABASE_URL": "postgres://x"})); cfg.CalendarsOn() || len(cfg.Calendar.TokenKeys) != 0 || len(cfg.CalendarProviders()) != 0 {
		t.Fatal("calendars on without a key")
	}
	for _, bad := range []string{"nokey", "k1:", "k1:" + base64.StdEncoding.EncodeToString([]byte("short")), "k 1:" + calendarKey(1), "k1:" + calendarKey(1) + ",k1:" + calendarKey(2), "k1:%%%"} {
		_, err := Load(env(map[string]string{"DATABASE_URL": "postgres://x", "TP_CALENDAR_TOKEN_KEY": bad}))
		if err == nil || !strings.Contains(err.Error(), "TP_CALENDAR_TOKEN_KEY") {
			t.Errorf("%q: error = %v", bad, err)
		}
		if err != nil && len(bad) > 8 && strings.Contains(err.Error(), bad[3:]) {
			t.Errorf("the error shows the key: %v", err)
		}
	}
	if _, err := Load(env(map[string]string{"DATABASE_URL": "postgres://x", "TP_CALENDAR_POLL": "soon"})); err == nil || !strings.Contains(err.Error(), "TP_CALENDAR_POLL") {
		t.Fatalf("bad poll: %v", err)
	}
}

func TestCalendarKeyNeverPrinted(t *testing.T) {
	k := calendarKey(7)
	cfg, err := Load(env(map[string]string{"DATABASE_URL": "postgres://x", "TP_CALENDAR_TOKEN_KEY": "k1:" + k}))
	if err != nil {
		t.Fatal(err)
	}
	js, err := json.Marshal(cfg)
	if err != nil {
		t.Fatal(err)
	}
	raw := string(bytes.Repeat([]byte{7}, 32))
	printed := []string{fmt.Sprint(cfg.Calendar), fmt.Sprintf("%#v", cfg.Calendar), fmt.Sprintf("%+v", cfg.Calendar), string(js)}
	for _, verb := range []string{"%v", "%+v", "%#v", "%s", "%q", "%x"} {
		printed = append(printed, fmt.Sprintf(verb, cfg))
	}
	for _, s := range printed {
		if strings.Contains(s, k) || strings.Contains(s, raw) || strings.Contains(s, fmt.Sprintf("%x", raw)) || strings.Contains(s, "[7 7 7") {
			t.Fatalf("the key is printed: %s", s)
		}
	}
	if !strings.Contains(fmt.Sprint(cfg.Calendar), "k1") {
		t.Fatalf("the key ids should show: %v", cfg.Calendar)
	}
}

func TestCalendarBasesRefusedInProd(t *testing.T) {
	for _, k := range []string{"TP_CALENDAR_GOOGLE_API_BASE", "TP_CALENDAR_GOOGLE_AUTH_BASE", "TP_CALENDAR_LINK_BASE", "TP_CALENDAR_ICLOUD_BASE"} {
		prod := prodEnv(t)
		prod[k] = "https://fake.example"
		if _, err := Load(env(prod)); err == nil || !strings.Contains(err.Error(), k) {
			t.Errorf("%s in prod: error = %v", k, err)
		}
	}
	prod := prodEnv(t)
	cfg, err := Load(env(prod))
	if err != nil {
		t.Fatal(err)
	}
	if cfg.Calendar.Poll != 0 {
		t.Fatalf("prod poll = %v, want 0 (the safety poll rules)", cfg.Calendar.Poll)
	}
	if _, err := Load(env(map[string]string{"DATABASE_URL": "postgres://x", "TP_CALENDAR_GOOGLE_API_BASE": "ftp://x"})); err == nil {
		t.Fatal("a non-http base accepted")
	}
}

func TestMicrosoft(t *testing.T) {
	base := func(kv ...string) map[string]string {
		m := map[string]string{"DATABASE_URL": "postgres://x"}
		for i := 0; i < len(kv); i += 2 {
			m[kv[i]] = kv[i+1]
		}
		return m
	}
	cfg, err := Load(env(base()))
	if err != nil || cfg.Microsoft.On() {
		t.Fatalf("without keys: on = %v, err = %v", cfg.Microsoft.On(), err)
	}
	for _, half := range []string{"TP_MICROSOFT_CLIENT_ID", "TP_MICROSOFT_CLIENT_SECRET"} {
		if _, err := Load(env(base(half, "x-secret"))); err == nil || !strings.Contains(err.Error(), "TP_MICROSOFT_CLIENT_ID and TP_MICROSOFT_CLIENT_SECRET") || strings.Contains(err.Error(), "x-secret") {
			t.Errorf("only %s: err = %v", half, err)
		}
	}
	cfg, err = Load(env(base("TP_MICROSOFT_CLIENT_ID", "app", "TP_MICROSOFT_CLIENT_SECRET", "hush",
		"TP_MICROSOFT_AUTH_BASE", "http://127.0.0.1:9/auth/", "TP_MICROSOFT_GRAPH_BASE", "http://127.0.0.1:9/graph")))
	if err != nil {
		t.Fatal(err)
	}
	if m := cfg.Microsoft; !m.On() || m.ClientID != "app" || m.ClientSecret != "hush" || m.AuthBase != "http://127.0.0.1:9/auth" || m.GraphBase != "http://127.0.0.1:9/graph" {
		t.Fatalf("Microsoft = %v", m)
	}
	if _, isSignIn := cfg.OAuth["microsoft"]; isSignIn {
		t.Fatal("Microsoft must not become a sign-in provider")
	}
	js, err := json.Marshal(cfg)
	if err != nil {
		t.Fatal(err)
	}
	for _, s := range []string{string(js), fmt.Sprintf("%v", cfg), fmt.Sprintf("%+v", cfg), fmt.Sprintf("%#v", cfg), fmt.Sprintf("%s", cfg.Microsoft)} {
		if strings.Contains(s, "hush") {
			t.Fatalf("the secret is printed: %s", s)
		}
	}
	for _, k := range []string{"TP_MICROSOFT_AUTH_BASE", "TP_MICROSOFT_GRAPH_BASE"} {
		prod := prodEnv(t)
		prod[k] = "https://fake.example"
		if _, err := Load(env(prod)); err == nil || !strings.Contains(err.Error(), k) {
			t.Errorf("%s in prod: err = %v", k, err)
		}
		if _, err := Load(env(base(k, "ftp://x"))); err == nil || !strings.Contains(err.Error(), k) {
			t.Errorf("%s not http: err = %v", k, err)
		}
	}
}

func TestSESAllOrNone(t *testing.T) {
	want := "TP_SES_REGION, TP_SES_ACCESS_KEY_ID and TP_SES_SECRET_ACCESS_KEY: set all three or none"
	for _, m := range []map[string]string{
		{"TP_SES_REGION": "eu-central-1"},
		{"TP_SES_REGION": "eu-central-1", "TP_SES_ACCESS_KEY_ID": "AKID"},
		{"TP_SES_ACCESS_KEY_ID": "AKID", "TP_SES_SECRET_ACCESS_KEY": "s"},
	} {
		m["DATABASE_URL"] = "postgres://x"
		_, err := Load(env(m))
		if err == nil || !strings.Contains(err.Error(), want) {
			t.Errorf("%v: err = %v", m, err)
		}
	}
	cfg, err := Load(env(map[string]string{"DATABASE_URL": "postgres://x", "TP_SES_REGION": "eu-central-1", "TP_SES_ACCESS_KEY_ID": "AKID", "TP_SES_SECRET_ACCESS_KEY": "s"}))
	if err != nil || !cfg.SESOn() {
		t.Fatalf("all three: cfg.SESOn = %v, err = %v", cfg.SESOn(), err)
	}
	cfg, _ = Load(env(map[string]string{"DATABASE_URL": "postgres://x"}))
	if cfg.SESOn() {
		t.Error("SESOn with none set")
	}
}

func TestProdMailNeedsASender(t *testing.T) {
	base := func(extra map[string]string) map[string]string {
		m := withBlob(withVAPID(t, map[string]string{"DATABASE_URL": "postgres://x", "TP_ENV": "prod", "TP_MAIL_FROM": "todopia <noreply@example.com>", "TP_BILLING": "off"}))
		for k, v := range extra {
			m[k] = v
		}
		return m
	}
	_, err := Load(env(base(nil)))
	if err == nil || !strings.Contains(err.Error(), "TP_SES_*, TP_RESEND_API_KEY, TP_SMTP_HOST or TP_MAIL_LOG=true is required when TP_ENV=prod") {
		t.Fatalf("neither: err = %v", err)
	}
	ses := map[string]string{"TP_SES_REGION": "eu-central-1", "TP_SES_ACCESS_KEY_ID": "AKID", "TP_SES_SECRET_ACCESS_KEY": "s"}
	if _, err := Load(env(base(ses))); err != nil {
		t.Fatalf("only SES: %v", err)
	}
	if _, err := Load(env(base(map[string]string{"TP_RESEND_API_KEY": "re_fake"}))); err != nil {
		t.Fatalf("only Resend: %v", err)
	}
}

// paddleEnv is a valid billing configuration (sandbox).
var paddleEnv = map[string]string{
	"TP_PADDLE_API_KEY":          "pdl_sdbx_apikey_secret",
	"TP_PADDLE_WEBHOOK_SECRET":   "pdl_ntfset_secret",
	"TP_PADDLE_CLIENT_TOKEN":     "test_clienttoken",
	"TP_PADDLE_PRICE_MONTHLY":    "pri_monthly",
	"TP_PADDLE_PRICE_YEARLY":     "pri_yearly",
	"TP_PADDLE_PRICE_YEAR_PASS":  "pri_pass",
	"TP_PADDLE_LIFETIME_PRODUCT": "pro_lifetime",
}

func with(m map[string]string, extra map[string]string) map[string]string {
	out := map[string]string{}
	for k, v := range m {
		out[k] = v
	}
	for k, v := range extra {
		out[k] = v
	}
	return out
}

func TestBillingOffWithoutTheThreeSecrets(t *testing.T) {
	cfg, err := Load(env(map[string]string{"DATABASE_URL": "postgres://x", "TP_PADDLE_PRICE_MONTHLY": "pri_monthly"}))
	if err != nil {
		t.Fatal(err)
	}
	if cfg.Billing != nil {
		t.Fatalf("Billing = %v, want nil (off)", cfg.Billing)
	}
}

func TestBillingSomeSecretsSetIsError(t *testing.T) {
	for _, drop := range []string{"TP_PADDLE_API_KEY", "TP_PADDLE_WEBHOOK_SECRET", "TP_PADDLE_CLIENT_TOKEN"} {
		m := with(paddleEnv, map[string]string{"DATABASE_URL": "postgres://x", drop: ""})
		_, err := Load(env(m))
		if err == nil || !strings.Contains(err.Error(), "TP_PADDLE_API_KEY, TP_PADDLE_WEBHOOK_SECRET and TP_PADDLE_CLIENT_TOKEN: set all three or none") {
			t.Fatalf("without %s: err = %v", drop, err)
		}
		if strings.Contains(err.Error(), "pdl_") {
			t.Fatalf("the error shows a secret: %v", err)
		}
	}
}

func TestBillingOnNeedsPricesAndProduct(t *testing.T) {
	for _, drop := range []string{"TP_PADDLE_PRICE_MONTHLY", "TP_PADDLE_PRICE_YEARLY", "TP_PADDLE_PRICE_YEAR_PASS", "TP_PADDLE_LIFETIME_PRODUCT"} {
		_, err := Load(env(with(paddleEnv, map[string]string{"DATABASE_URL": "postgres://x", drop: ""})))
		if err == nil || !strings.Contains(err.Error(), drop+" is required when billing is on") {
			t.Fatalf("without %s: err = %v", drop, err)
		}
	}
}

func TestBillingOn(t *testing.T) {
	cfg, err := Load(env(with(paddleEnv, map[string]string{"DATABASE_URL": "postgres://x"})))
	if err != nil {
		t.Fatal(err)
	}
	want := Billing{Env: "sandbox", APIKey: "pdl_sdbx_apikey_secret", WebhookSecret: "pdl_ntfset_secret", ClientToken: "test_clienttoken",
		PriceMonthly: "pri_monthly", PriceYearly: "pri_yearly", PriceYearPass: "pri_pass", LifetimeProduct: "pro_lifetime", TrialDays: 14}
	if cfg.Billing == nil || !reflect.DeepEqual(*cfg.Billing, want) {
		t.Fatalf("Billing = %+v, want %+v", cfg.Billing, want)
	}
	cfg, err = Load(env(with(paddleEnv, map[string]string{"DATABASE_URL": "postgres://x", "TP_PADDLE_ENV": "production",
		"TP_TRIAL_DAYS": "7", "TP_PADDLE_API_BASE": "http://127.0.0.1:9999/"})))
	if err != nil {
		t.Fatal(err)
	}
	if b := cfg.Billing; b.Env != "production" || b.TrialDays != 7 || b.APIBase != "http://127.0.0.1:9999" {
		t.Fatalf("Billing = %+v", b)
	}
}

func TestBillingBadValues(t *testing.T) {
	for _, tc := range []struct{ key, value, want string }{
		{"TP_PADDLE_ENV", "live", "TP_PADDLE_ENV: must be sandbox or production"},
		{"TP_TRIAL_DAYS", "0", "TP_TRIAL_DAYS: must be a whole number of days from 1 to 365"},
		{"TP_TRIAL_DAYS", "two", "TP_TRIAL_DAYS: must be a whole number of days from 1 to 365"},
		{"TP_PADDLE_API_BASE", "ftp://x", "TP_PADDLE_API_BASE: must be an absolute http(s) URL"},
		{"TP_BILLING", "on", "TP_BILLING: must be off or unset"},
		{"TP_BILLING", "off", "TP_BILLING=off: unset TP_PADDLE_API_KEY, TP_PADDLE_WEBHOOK_SECRET and TP_PADDLE_CLIENT_TOKEN"},
	} {
		_, err := Load(env(with(paddleEnv, map[string]string{"DATABASE_URL": "postgres://x", tc.key: tc.value})))
		if err == nil || !strings.Contains(err.Error(), tc.want) {
			t.Errorf("%s=%s: err = %v, want %q", tc.key, tc.value, err, tc.want)
		}
	}
}

// Production must not silently run free (billing spec §5.10): billing off needs TP_BILLING=off.
func TestProdBillingOffNeedsExplicitOff(t *testing.T) {
	m := prodEnv(t)
	delete(m, "TP_BILLING")
	_, err := Load(env(m))
	if err == nil || !strings.Contains(err.Error(), "TP_BILLING=off") || !strings.Contains(err.Error(), "TP_ENV=prod") {
		t.Fatalf("prod without billing: err = %v, want one asking for TP_BILLING=off", err)
	}
	m["TP_BILLING"] = "off"
	cfg, err := Load(env(m))
	if err != nil || cfg.Billing != nil {
		t.Fatalf("prod with TP_BILLING=off: %v, %v", cfg.Billing, err)
	}
	delete(m, "TP_BILLING")
	_, err = Load(env(with(m, paddleEnv)))
	if err == nil || !strings.Contains(err.Error(), "TP_PADDLE_ENV is required when TP_ENV=prod") {
		t.Fatalf("prod billing without TP_PADDLE_ENV: err = %v", err)
	}
	cfg, err = Load(env(with(with(m, paddleEnv), map[string]string{"TP_PADDLE_ENV": "production"})))
	if err != nil || cfg.Billing == nil || cfg.Billing.Env != "production" {
		t.Fatalf("prod with billing: %v, %v", cfg.Billing, err)
	}
	_, err = Load(env(with(with(m, paddleEnv), map[string]string{"TP_PADDLE_ENV": "production", "TP_PADDLE_API_BASE": "https://fake.example"})))
	if err == nil || !strings.Contains(err.Error(), "TP_PADDLE_API_BASE is not allowed when TP_ENV=prod") {
		t.Fatalf("prod with an API base: err = %v", err)
	}
}

// Production charges real money: Paddle's sandbox is refused there.
func TestProdRefusesPaddleSandbox(t *testing.T) {
	m := prodEnv(t)
	delete(m, "TP_BILLING")
	_, err := Load(env(with(with(m, paddleEnv), map[string]string{"TP_PADDLE_ENV": "sandbox"})))
	if err == nil || !strings.Contains(err.Error(), "TP_PADDLE_ENV must be production when TP_ENV=prod") {
		t.Fatalf("prod with Paddle's sandbox: err = %v", err)
	}
}

// dodoEnv is a valid configuration of the second till, in test mode.
var dodoEnv = map[string]string{
	"TP_DODO_API_KEY": "dodo_test_secret", "TP_DODO_WEBHOOK_SECRET": "whsec_c2VjcmV0", "TP_DODO_PRODUCT_CHILL": "pdt_c",
	"TP_DODO_PRODUCT_YEAR": "pdt_y", "TP_DODO_PRODUCT_FULL": "pdt_f",
}

// The second till (ADR 0113): all of it or none; live is said by name, needs a live key, and is the only mode of production.
func TestDodo(t *testing.T) {
	base := with(with(paddleEnv, dodoEnv), map[string]string{"DATABASE_URL": "postgres://x"})
	cfg, err := Load(env(base))
	if err != nil || cfg.Billing.Dodo == nil || cfg.Billing.Dodo.Mode != "test" || cfg.Billing.Dodo.ProductFull != "pdt_f" {
		t.Fatalf("Dodo = %v, %v", cfg.Billing, err)
	}
	if cfg, err = Load(env(with(paddleEnv, map[string]string{"DATABASE_URL": "postgres://x"}))); err != nil || cfg.Billing.Dodo != nil {
		t.Fatalf("without TP_DODO_*: %v, %v", cfg.Billing, err)
	}
	if cfg, err = Load(env(with(base, map[string]string{"TP_DODO_MODE": "live", "TP_DODO_API_KEY": "dodo_live_x"}))); err != nil || cfg.Billing.Dodo.Mode != "live" {
		t.Fatalf("live: %v, %v", cfg.Billing, err)
	}
	prod := with(with(prodEnv(t), base), map[string]string{"TP_BILLING": "", "TP_PADDLE_ENV": "production"})
	live := map[string]string{"TP_DODO_MODE": "live", "TP_DODO_API_KEY": "dodo_live_x"}
	if cfg, err = Load(env(with(prod, live))); err != nil || cfg.Billing.Dodo.Mode != "live" {
		t.Fatalf("live in production: %v, %v", cfg.Billing, err)
	}
	for _, tc := range []struct {
		name, want string
		env        map[string]string
	}{
		{"a part", "set all five or none", with(base, map[string]string{"TP_DODO_PRODUCT_YEAR": ""})},
		{"a mode alone", "TP_DODO_MODE: unset it", with(paddleEnv, map[string]string{"DATABASE_URL": "postgres://x", "TP_DODO_MODE": "live"})},
		{"an unknown mode", "must be test or live", with(base, map[string]string{"TP_DODO_MODE": "sandbox"})},
		{"live with a test key", "belongs to the other mode", with(base, map[string]string{"TP_DODO_MODE": "live"})},
		{"test with a live key", "belongs to the other mode", with(base, map[string]string{"TP_DODO_API_KEY": "dodo_live_x"})},
		{"a bad secret", "must be whsec_", with(base, map[string]string{"TP_DODO_WEBHOOK_SECRET": "whsec_not base64"})},
		{"one product twice", "three products", with(base, map[string]string{"TP_DODO_PRODUCT_YEAR": "pdt_c"})},
		{"without Paddle", "billing is off", with(dodoEnv, map[string]string{"DATABASE_URL": "postgres://x"})},
		{"production without a mode", "TP_DODO_MODE is required", prod},
		{"test cards in production", "must be live when TP_ENV=prod", with(prod, map[string]string{"TP_DODO_MODE": "test"})},
		{"a fake in production", "TP_DODO_API_BASE is not allowed", with(with(prod, live), map[string]string{"TP_DODO_API_BASE": "http://127.0.0.1:1"})},
	} {
		if _, err := Load(env(tc.env)); err == nil || !strings.Contains(err.Error(), tc.want) {
			t.Errorf("%s: %v, want %q", tc.name, err, tc.want)
		} else if strings.Contains(err.Error(), "dodo_live_x") || strings.Contains(err.Error(), "dodo_test_secret") || strings.Contains(err.Error(), "c2VjcmV0") {
			t.Errorf("%s: the error shows a secret: %v", tc.name, err)
		}
	}
}

func TestBillingNeverShowsSecrets(t *testing.T) {
	cfg, err := Load(env(with(with(paddleEnv, dodoEnv), map[string]string{"DATABASE_URL": "postgres://x"})))
	if err != nil {
		t.Fatal(err)
	}
	j, err := json.Marshal(cfg)
	if err != nil {
		t.Fatal(err)
	}
	for _, out := range []string{fmt.Sprintf("%v", cfg.Billing), fmt.Sprintf("%+v", *cfg.Billing), fmt.Sprintf("%#v", cfg), string(j)} {
		for _, secret := range []string{"pdl_sdbx_apikey_secret", "pdl_ntfset_secret", "dodo_test_secret", "c2VjcmV0"} {
			if strings.Contains(out, secret) {
				t.Fatalf("a secret is shown: %s", out)
			}
		}
		if !strings.Contains(out, "pri_monthly") || !strings.Contains(out, "pdt_f") {
			t.Fatalf("the price is missing: %s", out)
		}
	}
}

func TestLifecycleMailSettings(t *testing.T) {
	cfg, err := Load(env(map[string]string{"DATABASE_URL": "postgres://x"}))
	if err != nil {
		t.Fatal(err)
	}
	if cfg.MailPersonalFrom != "" || cfg.MailReplyTo != "" || cfg.MailLifecycleDailyCap != 60 {
		t.Fatalf("defaults: %q %q %d", cfg.MailPersonalFrom, cfg.MailReplyTo, cfg.MailLifecycleDailyCap)
	}
	cfg, err = Load(env(map[string]string{"DATABASE_URL": "postgres://x", "TP_MAIL_PERSONAL_FROM": "Dima from todopia <dima@todopia.example>",
		"TP_MAIL_REPLY_TO": "hello@todopia.app", "TP_MAIL_LIFECYCLE_DAILY_CAP": "0", "TP_MAIL_UNSUBSCRIBE_KEY": testUnsubscribeKey}))
	if err != nil {
		t.Fatal(err)
	}
	if cfg.MailPersonalFrom != "Dima from todopia <dima@todopia.example>" || cfg.MailReplyTo != "hello@todopia.app" || cfg.MailLifecycleDailyCap != 0 {
		t.Fatalf("set: %q %q %d", cfg.MailPersonalFrom, cfg.MailReplyTo, cfg.MailLifecycleDailyCap)
	}
	if len(cfg.MailUnsubscribeKey) != 32 {
		t.Fatalf("unsubscribe key: %d bytes", len(cfg.MailUnsubscribeKey))
	}
	if out := fmt.Sprintf("%v %+v %s", cfg.MailUnsubscribeKey, cfg, cfg.MailUnsubscribeKey); strings.Contains(out, string(cfg.MailUnsubscribeKey)) ||
		strings.Contains(out, testUnsubscribeKey) || !strings.Contains(out, "set") {
		t.Fatalf("the unsubscribe key shows: %s", out)
	}
	if b, _ := json.Marshal(cfg.MailUnsubscribeKey); string(b) != `"set"` {
		t.Fatalf("the unsubscribe key's JSON: %s", b)
	}
	for _, tc := range []struct{ key, value, want string }{
		{"TP_MAIL_PERSONAL_FROM", "not an address", "TP_MAIL_PERSONAL_FROM: must be an e-mail address"},
		{"TP_MAIL_REPLY_TO", "nobody", "TP_MAIL_REPLY_TO: must be an e-mail address"},
		{"TP_MAIL_LIFECYCLE_DAILY_CAP", "-1", "TP_MAIL_LIFECYCLE_DAILY_CAP: must be a whole number (0 = no cap)"},
		{"TP_MAIL_UNSUBSCRIBE_KEY", "c2hvcnQ=", "TP_MAIL_UNSUBSCRIBE_KEY: must be at least 32 random bytes in base64"},
		{"TP_MAIL_UNSUBSCRIBE_KEY", "not base64!", "TP_MAIL_UNSUBSCRIBE_KEY: must be at least 32 random bytes in base64"},
	} {
		_, err := Load(env(map[string]string{"DATABASE_URL": "postgres://x", tc.key: tc.value}))
		if err == nil || !strings.Contains(err.Error(), tc.want) {
			t.Errorf("%s=%s: err = %v, want %q", tc.key, tc.value, err, tc.want)
		}
	}
}

func TestWeeklyMailCap(t *testing.T) {
	cfg, err := Load(env(map[string]string{"DATABASE_URL": "postgres://x"}))
	if err != nil {
		t.Fatal(err)
	}
	if cfg.MailWeeklyDailyCap != 30 {
		t.Fatalf("default = %d, want 30", cfg.MailWeeklyDailyCap)
	}
	for v, want := range map[string]int{"0": 0, "2500": 2500} {
		cfg, err := Load(env(map[string]string{"DATABASE_URL": "postgres://x", "TP_MAIL_WEEKLY_DAILY_CAP": v}))
		if err != nil || cfg.MailWeeklyDailyCap != want {
			t.Errorf("%s: %d, %v; want %d", v, cfg.MailWeeklyDailyCap, err, want)
		}
	}
	for _, v := range []string{"-1", "many"} {
		_, err := Load(env(map[string]string{"DATABASE_URL": "postgres://x", "TP_MAIL_WEEKLY_DAILY_CAP": v}))
		if err == nil || !strings.Contains(err.Error(), "TP_MAIL_WEEKLY_DAILY_CAP: must be a whole number (0 = no cap)") {
			t.Errorf("%s: err = %v", v, err)
		}
	}
}

// TP_MAIL_WEEKLY is the operator's switch for the weekly report: on (the default) or off; anything else is refused.
func TestWeeklyMailSwitch(t *testing.T) {
	for v, off := range map[string]bool{"": false, "on": false, "off": true} {
		cfg, err := Load(env(map[string]string{"DATABASE_URL": "postgres://x", "TP_MAIL_WEEKLY": v}))
		if err != nil || cfg.MailWeeklyOff != off {
			t.Errorf("TP_MAIL_WEEKLY=%q: off = %v, %v; want %v", v, cfg.MailWeeklyOff, err, off)
		}
	}
	for _, v := range []string{"true", "OFF", "0"} {
		_, err := Load(env(map[string]string{"DATABASE_URL": "postgres://x", "TP_MAIL_WEEKLY": v}))
		if err == nil || !strings.Contains(err.Error(), "TP_MAIL_WEEKLY: must be on or off") {
			t.Errorf("TP_MAIL_WEEKLY=%q: err = %v", v, err)
		}
	}
}

func TestUmamiConfig(t *testing.T) {
	const id = "0b6ad3c5-58a6-4bd6-9d5c-2b4a7a9f0e11"
	if u, err := umamiConfig("", "", true); err != nil || u.On() {
		t.Fatalf("both empty: %+v, %v; want off", u, err)
	}
	ok := []struct {
		url  string
		prod bool
		want string
	}{
		{"http://127.0.0.1:3000", true, "http://127.0.0.1:3000"},
		{"http://127.0.0.1:3000/", true, "http://127.0.0.1:3000"},
		{"http://localhost:3300", true, "http://localhost:3300"},
		{"https://stats.example.com", true, "https://stats.example.com"},
		{"http://10.0.0.1:3000", false, "http://10.0.0.1:3000"},
	}
	for _, c := range ok {
		u, err := umamiConfig(c.url, strings.ToUpper(id), c.prod)
		if err != nil || u.URL != c.want || u.WebsiteID != id || !u.On() {
			t.Errorf("%s (prod %v): %+v, %v", c.url, c.prod, u, err)
		}
	}
	bad := []struct {
		url, id string
		prod    bool
	}{
		{"http://127.0.0.1:3000", "", false},
		{"", id, false},
		{"http://10.0.0.1:3000", id, true},
		{"http://127.0.0.1:3000/api/send", id, false},
		{"127.0.0.1:3000", id, false},
		{"https://u:p@stats.example.com", id, false},
		{"http://127.0.0.1:3000", "not-a-uuid", false},
	}
	for _, c := range bad {
		if _, err := umamiConfig(c.url, c.id, c.prod); err == nil || !strings.Contains(err.Error(), "TP_UMAMI") {
			t.Errorf("%q %q (prod %v): error = %v, want one naming TP_UMAMI", c.url, c.id, c.prod, err)
		}
	}
	cfg, err := Load(env(map[string]string{"DATABASE_URL": "postgres://x", "TP_UMAMI_URL": "http://127.0.0.1:3300", "TP_UMAMI_WEBSITE_ID": id}))
	if err != nil || cfg.Umami.URL != "http://127.0.0.1:3300" {
		t.Fatalf("Load: %+v, %v", cfg.Umami, err)
	}
}

// prodNoMail is a valid production environment with no mail sender configured.
func prodNoMail(t *testing.T, extra map[string]string) map[string]string {
	t.Helper()
	m := prodEnv(t)
	delete(m, "TP_RESEND_API_KEY")
	for k, v := range extra {
		m[k] = v
	}
	return m
}

func TestSMTPConfigured(t *testing.T) {
	cases := []struct {
		name  string
		extra map[string]string
		want  SMTP
	}{
		{"defaults", map[string]string{"TP_SMTP_HOST": "smtp.example.com"},
			SMTP{Host: "smtp.example.com", Port: 587, TLS: "starttls"}},
		{"implicit defaults to 465", map[string]string{"TP_SMTP_HOST": "smtp.example.com", "TP_SMTP_TLS": "implicit"},
			SMTP{Host: "smtp.example.com", Port: 465, TLS: "implicit"}},
		{"explicit", map[string]string{"TP_SMTP_HOST": "smtp.example.com", "TP_SMTP_PORT": "2525", "TP_SMTP_USERNAME": "u", "TP_SMTP_PASSWORD": "p", "TP_SMTP_TLS": "starttls"},
			SMTP{Host: "smtp.example.com", Port: 2525, Username: "u", Password: "p", TLS: "starttls"}},
		{"local relay in clear text", map[string]string{"TP_SMTP_HOST": "localhost", "TP_SMTP_PORT": "25", "TP_SMTP_TLS": "none"},
			SMTP{Host: "localhost", Port: 25, TLS: "none"}},
		{"auth in clear text on loopback", map[string]string{"TP_SMTP_HOST": "127.0.0.1", "TP_SMTP_USERNAME": "u", "TP_SMTP_PASSWORD": "p", "TP_SMTP_TLS": "none"},
			SMTP{Host: "127.0.0.1", Port: 587, Username: "u", Password: "p", TLS: "none"}},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			cfg, err := Load(env(prodNoMail(t, tc.extra)))
			if err != nil {
				t.Fatal(err)
			}
			if cfg.SMTP != tc.want || !cfg.SMTPOn() {
				t.Fatalf("SMTP = %+v (on %v), want %+v", cfg.SMTP, cfg.SMTPOn(), tc.want)
			}
		})
	}
	cfg, err := Load(env(map[string]string{"DATABASE_URL": "postgres://x"}))
	if err != nil || cfg.SMTPOn() {
		t.Fatalf("unset: on = %v, err = %v", cfg.SMTPOn(), err)
	}
}

func TestSMTPInvalid(t *testing.T) {
	cases := []struct {
		name  string
		extra map[string]string
		want  string
	}{
		{"port without host", map[string]string{"TP_SMTP_PORT": "587"}, "TP_SMTP_HOST is required"},
		{"username without password", map[string]string{"TP_SMTP_HOST": "h", "TP_SMTP_USERNAME": "u"}, "TP_SMTP_USERNAME and TP_SMTP_PASSWORD: set both or neither"},
		{"password without username", map[string]string{"TP_SMTP_HOST": "h", "TP_SMTP_PASSWORD": "p"}, "TP_SMTP_USERNAME and TP_SMTP_PASSWORD: set both or neither"},
		{"unknown tls", map[string]string{"TP_SMTP_HOST": "h", "TP_SMTP_TLS": "ssl"}, "TP_SMTP_TLS: must be starttls, implicit or none"},
		{"port not a number", map[string]string{"TP_SMTP_HOST": "h", "TP_SMTP_PORT": "smtp"}, "TP_SMTP_PORT: must be a port"},
		{"port out of range", map[string]string{"TP_SMTP_HOST": "h", "TP_SMTP_PORT": "70000"}, "TP_SMTP_PORT: must be a port"},
		{"host with a port", map[string]string{"TP_SMTP_HOST": "smtp.example.com:587"}, "TP_SMTP_HOST: must be a host name"},
		{"auth in clear text off the machine", map[string]string{"TP_SMTP_HOST": "relay.internal", "TP_SMTP_USERNAME": "u", "TP_SMTP_PASSWORD": "p", "TP_SMTP_TLS": "none"}, "TP_SMTP_TLS=none cannot carry a password"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			_, err := Load(env(prodNoMail(t, tc.extra)))
			if err == nil || !strings.Contains(err.Error(), tc.want) {
				t.Fatalf("err = %v, want %q", err, tc.want)
			}
		})
	}
}

func TestSMTPPasswordNeverPrinted(t *testing.T) {
	cfg, err := Load(env(prodNoMail(t, map[string]string{"TP_SMTP_HOST": "h", "TP_SMTP_USERNAME": "u", "TP_SMTP_PASSWORD": "hunter2-secret"})))
	if err != nil {
		t.Fatal(err)
	}
	j, _ := json.Marshal(cfg.SMTP)
	for _, out := range []string{fmt.Sprintf("%v", cfg.SMTP), fmt.Sprintf("%+v", cfg.SMTP), fmt.Sprintf("%#v", cfg.SMTP), string(j)} {
		if strings.Contains(out, "hunter2-secret") {
			t.Fatalf("password printed: %s", out)
		}
	}
}

// testUnsubscribeKey is 32 obviously fake bytes in base64.
var testUnsubscribeKey = base64.StdEncoding.EncodeToString([]byte("unsubscribe key for tests, 32 by"))

func TestLifecycleMailNeedsUnsubscribeKey(t *testing.T) {
	_, err := Load(env(map[string]string{"DATABASE_URL": "postgres://x", "TP_MAIL_PERSONAL_FROM": "Dima from todopia <dima@todopia.example>"}))
	if err == nil || !strings.Contains(err.Error(), "TP_MAIL_UNSUBSCRIBE_KEY is required with TP_MAIL_PERSONAL_FROM") ||
		!strings.Contains(err.Error(), "openssl rand -base64 32") {
		t.Fatalf("err = %v", err)
	}
}

func TestMailLog(t *testing.T) {
	// The log sender is allowed in prod only on purpose.
	cfg, err := Load(env(prodNoMail(t, map[string]string{"TP_MAIL_LOG": "true"})))
	if err != nil || !cfg.MailLog {
		t.Fatalf("TP_MAIL_LOG=true in prod: MailLog = %v, err = %v", cfg.MailLog, err)
	}
	// ...and then no TP_MAIL_FROM is needed: nothing is sent.
	m := prodNoMail(t, map[string]string{"TP_MAIL_LOG": "true"})
	delete(m, "TP_MAIL_FROM")
	if _, err := Load(env(m)); err != nil {
		t.Fatalf("log-only prod without TP_MAIL_FROM: %v", err)
	}
	// A real sender needs the from address, MailLog or not.
	m = prodNoMail(t, map[string]string{"TP_MAIL_LOG": "true", "TP_SMTP_HOST": "h"})
	delete(m, "TP_MAIL_FROM")
	if _, err := Load(env(m)); err == nil || !strings.Contains(err.Error(), "TP_MAIL_FROM") {
		t.Fatalf("SMTP without TP_MAIL_FROM: %v", err)
	}
	for _, v := range []string{"1", "yes", "TRUE", "false"} {
		if _, err := Load(env(prodNoMail(t, map[string]string{"TP_MAIL_LOG": v}))); err == nil || !strings.Contains(err.Error(), "TP_MAIL_LOG: must be true or empty") {
			t.Errorf("TP_MAIL_LOG=%q: err = %v", v, err)
		}
	}
	cfg, err = Load(env(map[string]string{"DATABASE_URL": "postgres://x"}))
	if err != nil || cfg.MailLog {
		t.Fatalf("unset: MailLog = %v, err = %v", cfg.MailLog, err)
	}
}

func TestSecureCookies(t *testing.T) {
	for origin, want := range map[string]bool{
		"https://todopia.app":   true,
		"https://notes.example": true,
		"http://localhost:8080": false,
		"http://192.168.1.5":    false,
	} {
		if got := (Config{PublicOrigin: origin}).SecureCookies(); got != want {
			t.Errorf("SecureCookies(%q) = %v, want %v", origin, got, want)
		}
	}
	// Dev's default origin is plain http.
	cfg, err := Load(env(map[string]string{"DATABASE_URL": "postgres://x"}))
	if err != nil || cfg.SecureCookies() {
		t.Fatalf("dev default: secure = %v, err = %v", cfg.SecureCookies(), err)
	}
	// Prod mode on plain http (a self-host on localhost) does not mark cookies Secure.
	m := prodEnv(t)
	m["TP_PUBLIC_ORIGIN"] = "http://localhost:8080"
	if cfg, err = Load(env(m)); err != nil || cfg.SecureCookies() {
		t.Fatalf("prod on http: secure = %v, err = %v", cfg.SecureCookies(), err)
	}
}

func TestBlobPublicEndpoint(t *testing.T) {
	cfg, err := Load(env(withBlob(map[string]string{"DATABASE_URL": "postgres://x", "TP_BLOB_PUBLIC_ENDPOINT": "https://todopia.example"})))
	if err != nil || cfg.Blob.PublicEndpoint != "https://todopia.example" {
		t.Fatalf("PublicEndpoint = %q, err = %v", cfg.Blob.PublicEndpoint, err)
	}
	cfg, err = Load(env(withBlob(map[string]string{"DATABASE_URL": "postgres://x", "TP_BLOB_PUBLIC_ENDPOINT": "http://localhost:8080/"})))
	if err != nil || cfg.Blob.PublicEndpoint != "http://localhost:8080" {
		t.Fatalf("trailing slash: %q, err = %v", cfg.Blob.PublicEndpoint, err)
	}
	cfg, err = Load(env(withBlob(map[string]string{"DATABASE_URL": "postgres://x"})))
	if err != nil || cfg.Blob.PublicEndpoint != "" {
		t.Fatalf("unset: %q, err = %v", cfg.Blob.PublicEndpoint, err)
	}
	for _, bad := range []string{"todopia.example", "ftp://x", "https://x/bucket", "https://u:p@x", "https://x?a=1"} {
		_, err := Load(env(withBlob(map[string]string{"DATABASE_URL": "postgres://x", "TP_BLOB_PUBLIC_ENDPOINT": bad})))
		if err == nil || !strings.Contains(err.Error(), "TP_BLOB_PUBLIC_ENDPOINT: must be an http(s) URL without a path") {
			t.Errorf("%q: err = %v", bad, err)
		}
	}
	// Without the five TP_BLOB_* it has nothing to presign for.
	_, err = Load(env(map[string]string{"DATABASE_URL": "postgres://x", "TP_BLOB_PUBLIC_ENDPOINT": "https://x"}))
	if err == nil || !strings.Contains(err.Error(), "TP_BLOB_PUBLIC_ENDPOINT: requires the five TP_BLOB_*") {
		t.Fatalf("alone: err = %v", err)
	}
}
