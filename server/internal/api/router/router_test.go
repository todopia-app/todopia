package router

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"reflect"
	"strings"
	"testing"
	"time"

	"todopia/server/internal/api/pushapi"
	"todopia/server/internal/api/syncapi"
	"todopia/server/internal/identity/session"
	"todopia/server/internal/platform/config"
)

type fakePinger func(ctx context.Context) error

func (f fakePinger) Ping(ctx context.Context) error { return f(ctx) }

func get(t *testing.T, p Pinger) *httptest.ResponseRecorder {
	t.Helper()
	return getLogged(t, p, io.Discard)
}

func getLogged(t *testing.T, p Pinger, logOut io.Writer) *httptest.ResponseRecorder {
	t.Helper()
	h := New(Deps{DB: p, Log: slog.New(slog.NewTextHandler(logOut, nil))})
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequestWithContext(t.Context(), http.MethodGet, "/healthz", nil))
	return rec
}

func decode(t *testing.T, rec *httptest.ResponseRecorder) map[string]any {
	t.Helper()
	var m map[string]any
	if err := json.Unmarshal(rec.Body.Bytes(), &m); err != nil {
		t.Fatal(err)
	}
	return m
}

func TestHealthOK(t *testing.T) {
	rec := get(t, fakePinger(func(context.Context) error { return nil }))
	if rec.Code != 200 {
		t.Fatalf("code = %d", rec.Code)
	}
	if ct := rec.Header().Get("Content-Type"); ct != "application/json" {
		t.Fatalf("content-type = %q", ct)
	}
	if got := decode(t, rec); !reflect.DeepEqual(got, map[string]any{"status": "ok"}) {
		t.Fatalf("body = %v", got)
	}
}

func TestHealthDegraded(t *testing.T) {
	var logs bytes.Buffer
	rec := getLogged(t, fakePinger(func(context.Context) error { return errors.New("conn refused") }), &logs)
	if rec.Code != 503 {
		t.Fatalf("code = %d", rec.Code)
	}
	want := map[string]any{"status": "degraded", "db": "unreachable"}
	if got := decode(t, rec); !reflect.DeepEqual(got, want) {
		t.Fatalf("body = %v", got)
	}
	if strings.Contains(rec.Body.String(), "conn refused") {
		t.Fatalf("response leaks error text: %s", rec.Body.String())
	}
	if out := logs.String(); !strings.Contains(out, "level=WARN") || !strings.Contains(out, "conn refused") {
		t.Fatalf("log = %q", out)
	}
}

func TestHealthTimeout(t *testing.T) {
	start := time.Now()
	rec := get(t, fakePinger(func(ctx context.Context) error {
		<-ctx.Done()
		return ctx.Err()
	}))
	if rec.Code != 503 {
		t.Fatalf("code = %d", rec.Code)
	}
	if got := decode(t, rec); !reflect.DeepEqual(got, map[string]any{"status": "degraded", "db": "unreachable"}) {
		t.Fatalf("body = %v", got)
	}
	if d := time.Since(start); d > 2*time.Second {
		t.Fatalf("took %v", d)
	}
}

func TestSyncRoutesRequireSession(t *testing.T) {
	h := New(Deps{
		DB: fakePinger(func(context.Context) error { return nil }), Log: slog.New(slog.NewTextHandler(io.Discard, nil)),
		Sessions: session.NewStore(nil, time.Now), Sync: &syncapi.Deps{},
	})
	for _, tc := range []struct {
		method, path string
		want         int
	}{
		{"GET", "/sync/ws", 401},
		{"POST", "/sync/push?ws=x", 401},
		{"GET", "/sync/pull?ws=x&since=0", 401},
		{"GET", "/sync/bootstrap?ws=x", 401},
		{"GET", "/healthz", 200},
	} {
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, httptest.NewRequestWithContext(t.Context(), tc.method, tc.path, nil))
		if rec.Code != tc.want {
			t.Errorf("%s %s = %d, want %d", tc.method, tc.path, rec.Code, tc.want)
		}
	}
}

func TestNoSyncRoutesWithoutDeps(t *testing.T) {
	rec := httptest.NewRecorder()
	New(Deps{DB: fakePinger(func(context.Context) error { return nil }), Log: slog.Default()}).
		ServeHTTP(rec, httptest.NewRequestWithContext(t.Context(), "GET", "/sync/bootstrap", nil))
	if rec.Code != 404 {
		t.Fatalf("code = %d", rec.Code)
	}
}

func TestPushRoutesRequireSessionAndNeedDeps(t *testing.T) {
	pinger := fakePinger(func(context.Context) error { return nil })
	log := slog.New(slog.NewTextHandler(io.Discard, nil))
	with := New(Deps{DB: pinger, Log: log, Sessions: session.NewStore(nil, time.Now), Push: &pushapi.Deps{PublicKey: "k"}})
	without := New(Deps{DB: pinger, Log: log, Sessions: session.NewStore(nil, time.Now)})
	for _, tc := range []struct{ method, path string }{
		{"GET", "/api/push/key"}, {"PUT", "/api/push/subscription"}, {"DELETE", "/api/push/subscription"},
	} {
		rec := httptest.NewRecorder()
		with.ServeHTTP(rec, httptest.NewRequestWithContext(t.Context(), tc.method, tc.path, nil))
		if rec.Code != 401 {
			t.Errorf("with Push: %s %s = %d, want 401", tc.method, tc.path, rec.Code)
		}
		rec = httptest.NewRecorder()
		without.ServeHTTP(rec, httptest.NewRequestWithContext(t.Context(), tc.method, tc.path, nil))
		if rec.Code != 404 {
			t.Errorf("without Push: %s %s = %d, want 404", tc.method, tc.path, rec.Code)
		}
	}
}

func TestAssetLinks(t *testing.T) {
	ok := fakePinger(func(context.Context) error { return nil })
	serve := func(d Deps) *httptest.ResponseRecorder {
		rec := httptest.NewRecorder()
		New(d).ServeHTTP(rec, httptest.NewRequestWithContext(t.Context(), http.MethodGet, "/.well-known/assetlinks.json", nil))
		return rec
	}
	if rec := serve(Deps{DB: ok}); rec.Code != http.StatusNotFound {
		t.Fatalf("without apps: %d", rec.Code)
	}
	fp := strings.TrimSuffix(strings.Repeat("AB:", 32), ":")
	rec := serve(Deps{DB: ok, AndroidApps: []config.AndroidApp{{Package: "com.todopia.app", Fingerprints: []string{fp}}}})
	if rec.Code != http.StatusOK || rec.Header().Get("Content-Type") != "application/json" {
		t.Fatalf("%d %q", rec.Code, rec.Header().Get("Content-Type"))
	}
	want := `[{"relation":["delegate_permission/common.handle_all_urls"],"target":{"namespace":"android_app","package_name":"com.todopia.app","sha256_cert_fingerprints":["` + fp + `"]}}]`
	if rec.Body.String() != want {
		t.Fatalf("body = %s\nwant   %s", rec.Body, want)
	}
}

func TestAppleAppSiteAssociation(t *testing.T) {
	ok := fakePinger(func(context.Context) error { return nil })
	serve := func(d Deps, path string) *httptest.ResponseRecorder {
		rec := httptest.NewRecorder()
		New(d).ServeHTTP(rec, httptest.NewRequestWithContext(t.Context(), http.MethodGet, path, nil))
		return rec
	}
	const aasa = "/.well-known/apple-app-site-association"
	if rec := serve(Deps{DB: ok}, aasa); rec.Code != http.StatusNotFound {
		t.Fatalf("without apps: %d", rec.Code)
	}
	ids := []string{"ABCDE12345.com.todopia.app", "ABCDE12345.com.todopia.app.dev"}
	rec := serve(Deps{DB: ok, IOSApps: ids}, aasa)
	if rec.Code != http.StatusOK || rec.Header().Get("Content-Type") != "application/json" || rec.Header().Get("Location") != "" {
		t.Fatalf("%d %q %q", rec.Code, rec.Header().Get("Content-Type"), rec.Header().Get("Location"))
	}
	want := `{"applinks":{"details":[{"appIDs":["ABCDE12345.com.todopia.app","ABCDE12345.com.todopia.app.dev"],"components":[{"/":"/api/auth/oauth/native"}]}]},` +
		`"webcredentials":{"apps":["ABCDE12345.com.todopia.app","ABCDE12345.com.todopia.app.dev"]}}`
	if rec.Body.String() != want {
		t.Fatalf("body = %s\nwant   %s", rec.Body, want)
	}
	// The Android statement is independent of it.
	if rec := serve(Deps{DB: ok, IOSApps: ids}, "/.well-known/assetlinks.json"); rec.Code != http.StatusNotFound {
		t.Fatalf("assetlinks with iOS apps only: %d", rec.Code)
	}
}
