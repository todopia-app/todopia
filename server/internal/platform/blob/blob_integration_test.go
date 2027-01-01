//go:build integration

package blob_test

import (
	"bytes"
	"context"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"net/http/httputil"
	"net/url"
	"os"
	"strings"
	"testing"
	"time"

	"todopia/server/internal/platform/blob"
	"todopia/server/internal/platform/blob/blobtest"
)

func TestMain(m *testing.M) {
	code := m.Run()
	blobtest.Stop()
	os.Exit(code)
}

// put sends body to a presigned PUT with the given headers and returns the status.
func put(t *testing.T, url string, headers map[string]string, body []byte) int {
	t.Helper()
	req, err := http.NewRequestWithContext(context.Background(), http.MethodPut, url, bytes.NewReader(body))
	if err != nil {
		t.Fatal(err)
	}
	for k, v := range headers {
		req.Header.Set(k, v)
	}
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = res.Body.Close() }()
	_, _ = io.Copy(io.Discard, res.Body)
	return res.StatusCode
}

func newStore(t *testing.T) (*blob.Store, blob.Config) {
	t.Helper()
	c := blobtest.Start(t)
	s, err := blob.New(context.Background(), c)
	if err != nil {
		t.Fatal(err)
	}
	return s, c
}

func TestStore(t *testing.T) {
	s, c := newStore(t)
	ctx := context.Background()
	body := []byte("hello world") // 11 bytes

	t.Run("Put writes and replaces an object", func(t *testing.T) {
		for _, b := range []string{"first", "the second"} {
			if err := s.Put(ctx, "ws/p/1/o", "image/png", []byte(b)); err != nil {
				t.Fatal(err)
			}
			r, n, err := s.Get(ctx, "ws/p/1/o")
			if err != nil || n != int64(len(b)) {
				t.Fatalf("Get after Put: %d bytes, %v", n, err)
			}
			got, err := io.ReadAll(r)
			_ = r.Close()
			if err != nil || string(got) != b {
				t.Fatalf("Get after Put = %q, %v", got, err)
			}
		}
	})

	t.Run("presigned PUT signs Content-Type and Content-Length", func(t *testing.T) {
		p, err := s.PresignPut(ctx, "ws/a/1/o", "text/plain", int64(len(body)), time.Hour)
		if err != nil {
			t.Fatal(err)
		}
		if len(p.Headers) != 1 || p.Headers["Content-Type"] != "text/plain" {
			t.Fatalf("Headers = %v, want only Content-Type", p.Headers)
		}
		if code := put(t, p.URL, p.Headers, append(bytes.Clone(body), '!')); code != http.StatusForbidden && code != http.StatusBadRequest {
			t.Fatalf("12-byte body: status %d, want 403 or 400", code)
		}
		if code := put(t, p.URL, map[string]string{"Content-Type": "image/png"}, body); code != http.StatusForbidden && code != http.StatusBadRequest {
			t.Fatalf("wrong Content-Type: status %d, want 403 or 400", code)
		}
		if _, err := s.Head(ctx, "ws/a/1/o"); !errors.Is(err, blob.ErrNotFound) {
			t.Fatalf("Head after refused PUTs = %v, want ErrNotFound", err)
		}
		if code := put(t, p.URL, p.Headers, body); code != http.StatusOK {
			t.Fatalf("PUT: status %d, want 200", code)
		}
		n, err := s.Head(ctx, "ws/a/1/o")
		if err != nil || n != 11 {
			t.Fatalf("Head = %d, %v; want 11", n, err)
		}
	})

	t.Run("ranged presigned GET with a disposition", func(t *testing.T) {
		u, err := s.PresignGet(ctx, "ws/a/1/o", 5*time.Minute, "text/plain", `attachment; filename="a.txt"`)
		if err != nil {
			t.Fatal(err)
		}
		req, _ := http.NewRequestWithContext(ctx, http.MethodGet, u, nil)
		req.Header.Set("Range", "bytes=0-3")
		res, err := http.DefaultClient.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		defer func() { _ = res.Body.Close() }()
		got, _ := io.ReadAll(res.Body)
		if res.StatusCode != http.StatusPartialContent || string(got) != "hell" {
			t.Fatalf("status %d body %q, want 206 %q", res.StatusCode, got, "hell")
		}
		if d := res.Header.Get("Content-Disposition"); d != `attachment; filename="a.txt"` {
			t.Fatalf("Content-Disposition = %q", d)
		}
		if ct := res.Header.Get("Content-Type"); ct != "text/plain" {
			t.Fatalf("Content-Type = %q", ct)
		}
	})

	t.Run("Get", func(t *testing.T) {
		r, n, err := s.Get(ctx, "ws/a/1/o")
		if err != nil {
			t.Fatal(err)
		}
		defer func() { _ = r.Close() }()
		got, _ := io.ReadAll(r)
		if n != 11 || !bytes.Equal(got, body) {
			t.Fatalf("Get = %q (%d)", got, n)
		}
		if _, _, err := s.Get(ctx, "ws/a/missing"); !errors.Is(err, blob.ErrNotFound) {
			t.Fatalf("Get of a missing key = %v, want ErrNotFound", err)
		}
	})

	t.Run("Head of a missing key", func(t *testing.T) {
		if _, err := s.Head(ctx, "ws/nope/o"); !errors.Is(err, blob.ErrNotFound) {
			t.Fatalf("Head = %v, want ErrNotFound", err)
		}
	})

	t.Run("DeletePrefix", func(t *testing.T) {
		for _, k := range []string{"ws/a/2/o", "ws/a/2/p", "ws/b/x"} {
			p, err := s.PresignPut(ctx, k, "text/plain", 1, time.Hour)
			if err != nil {
				t.Fatal(err)
			}
			if code := put(t, p.URL, p.Headers, []byte("x")); code != http.StatusOK {
				t.Fatalf("PUT %s: %d", k, code)
			}
		}
		n, err := s.DeletePrefix(ctx, "ws/a/")
		if err != nil || n != 3 {
			t.Fatalf("DeletePrefix = %d, %v; want 3", n, err)
		}
		for _, k := range []string{"ws/a/1/o", "ws/a/2/o", "ws/a/2/p"} {
			if _, err := s.Head(ctx, k); !errors.Is(err, blob.ErrNotFound) {
				t.Errorf("Head %s = %v, want ErrNotFound", k, err)
			}
		}
		if n, err := s.Head(ctx, "ws/b/x"); err != nil || n != 1 {
			t.Fatalf("Head ws/b/x = %d, %v; want kept", n, err)
		}
		if n, err := s.DeletePrefix(ctx, "ws/a/"); err != nil || n != 0 {
			t.Fatalf("second DeletePrefix = %d, %v; want 0", n, err)
		}
	})

	t.Run("EnsureBucket is idempotent", func(t *testing.T) {
		if err := s.EnsureBucket(ctx); err != nil {
			t.Fatal(err)
		}
	})

	t.Run("CORS preflight", func(t *testing.T) {
		const origin = "http://localhost:5173"
		if err := s.PutCORS(ctx, []string{origin}); err != nil {
			t.Fatal(err)
		}
		// preflight returns the Access-Control-Allow-Origin of a PUT preflight from o.
		preflight := func(o string) string {
			req, _ := http.NewRequestWithContext(ctx, http.MethodOptions, strings.TrimSuffix(c.Endpoint, "/")+"/"+c.Bucket+"/ws/b/x", nil)
			req.Header.Set("Origin", o)
			req.Header.Set("Access-Control-Request-Method", "PUT")
			req.Header.Set("Access-Control-Request-Headers", "content-type")
			res, err := http.DefaultClient.Do(req)
			if err != nil {
				t.Fatal(err)
			}
			_ = res.Body.Close()
			return res.Header.Get("Access-Control-Allow-Origin")
		}
		if got := preflight(origin); got != origin {
			t.Fatalf("allowed origin: Access-Control-Allow-Origin %q, want %q", got, origin)
		}
		if got := preflight("http://evil.example.com"); got != "" {
			t.Fatalf("other origin: Access-Control-Allow-Origin %q, want none", got)
		}
	})
}

func TestNewRefusesAnIncompleteConfig(t *testing.T) {
	if _, err := blob.New(context.Background(), blob.Config{Endpoint: "http://127.0.0.1:1", Region: "auto"}); err == nil {
		t.Fatal("New = nil error, want one")
	}
}

// A self-host serves the bucket through its web server on the app's origin: the browser PUTs to a
// URL signed for that origin, the proxy forwards it with the Host header unchanged, and the store (on
// its own endpoint) reads the object back.
func TestPresignedURLThroughHostPreservingProxy(t *testing.T) {
	ctx := context.Background()
	c := blobtest.Start(t)
	target, err := url.Parse(c.Endpoint)
	if err != nil {
		t.Fatal(err)
	}
	proxy := httptest.NewServer(&httputil.ReverseProxy{Rewrite: func(r *httputil.ProxyRequest) {
		// Only the dial target changes: the Host stays the one the browser sent (the public
		// endpoint's), as the self-host's Caddy forwards it.
		r.SetURL(target)
		r.Out.Host = r.In.Host
	}})
	defer proxy.Close()

	c.PublicEndpoint = proxy.URL
	s, err := blob.New(ctx, c)
	if err != nil {
		t.Fatal(err)
	}
	body := []byte("through the proxy")
	p, err := s.PresignPut(ctx, "att/proxied", "text/plain", int64(len(body)), time.Minute)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.HasPrefix(p.URL, proxy.URL+"/"+c.Bucket+"/att/proxied?") {
		t.Fatalf("presigned URL %q is not on the public endpoint", p.URL)
	}
	if st := put(t, p.URL, p.Headers, body); st != http.StatusOK {
		t.Fatalf("PUT through the proxy = %d, want 200", st)
	}
	rc, size, err := s.Get(ctx, "att/proxied")
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = rc.Close() }()
	got, _ := io.ReadAll(rc)
	if size != int64(len(body)) || !bytes.Equal(got, body) {
		t.Fatalf("read back %q (%d)", got, size)
	}
	// ...and a presigned GET through the proxy serves it too.
	gu, err := s.PresignGet(ctx, "att/proxied", time.Minute, "", "")
	if err != nil {
		t.Fatal(err)
	}
	res, err := http.Get(gu) //nolint:gosec,noctx // a test URL
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = res.Body.Close() }()
	if b, _ := io.ReadAll(res.Body); res.StatusCode != http.StatusOK || !bytes.Equal(b, body) {
		t.Fatalf("GET through the proxy = %d %q", res.StatusCode, b)
	}
}
