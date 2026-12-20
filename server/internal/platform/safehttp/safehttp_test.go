package safehttp_test

import (
	"context"
	"crypto/tls"
	"crypto/x509"
	"errors"
	"net/http"
	"net/http/httptest"
	"net/netip"
	"testing"
	"time"

	"todopia/server/internal/platform/safehttp"
)

func loopback(a netip.Addr) bool { return a.IsLoopback() }

func trusting(c *http.Client, srv *httptest.Server) *http.Client {
	pool := x509.NewCertPool()
	pool.AddCert(srv.Certificate())
	c.Transport.(*http.Transport).TLSClientConfig = &tls.Config{MinVersion: tls.VersionTLS12, RootCAs: pool}
	return c
}

func get(c *http.Client, url string) (int, error) {
	req, err := http.NewRequestWithContext(context.Background(), http.MethodGet, url, nil)
	if err != nil {
		return 0, err
	}
	resp, err := c.Do(req)
	if err != nil {
		return 0, err
	}
	return resp.StatusCode, resp.Body.Close()
}

func TestClientReachesPublicAddressesOnly(t *testing.T) {
	srv := httptest.NewTLSServer(http.NotFoundHandler())
	defer srv.Close()
	if _, err := get(trusting(safehttp.Client(safehttp.Options{Timeout: time.Second}), srv), srv.URL); !errors.Is(err, safehttp.ErrNotPublic) {
		t.Fatalf("loopback: %v", err)
	}
	if code, err := get(trusting(safehttp.Client(safehttp.Options{Timeout: time.Second, Allow: loopback}), srv), srv.URL); err != nil || code != 404 {
		t.Fatalf("allowed: %d %v", code, err)
	}
}

func TestClientRedirects(t *testing.T) {
	var srv *httptest.Server
	srv = httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Referer") != "" {
			t.Errorf("%s got the address before it: %s", r.URL.Path, r.Header.Get("Referer"))
		}
		switch r.URL.Path {
		case "/once":
			http.Redirect(w, r, "/end", http.StatusFound)
		case "/twice":
			http.Redirect(w, r, "/once", http.StatusFound)
		case "/thrice":
			http.Redirect(w, r, "/twice", http.StatusFound)
		case "/plain":
			http.Redirect(w, r, "http://"+srv.Listener.Addr().String()+"/end", http.StatusFound)
		case "/inside":
			http.Redirect(w, r, "https://10.0.0.1/", http.StatusFound)
		}
	}))
	defer srv.Close()
	c := trusting(safehttp.Client(safehttp.Options{Timeout: time.Second, Redirects: 2, Allow: loopback}), srv)
	for path, ok := range map[string]bool{"/end": true, "/once": true, "/twice": true, "/thrice": false} {
		if _, err := get(c, srv.URL+path); (err == nil) != ok {
			t.Errorf("%s: %v", path, err)
		}
	}
	if _, err := get(c, srv.URL+"/plain"); !errors.Is(err, safehttp.ErrNotHTTPS) {
		t.Errorf("to http: %v", err)
	}
	if _, err := get(c, srv.URL+"/inside"); !errors.Is(err, safehttp.ErrNotPublic) {
		t.Errorf("to a private address: %v", err)
	}
	none := trusting(safehttp.Client(safehttp.Options{Timeout: time.Second, Allow: loopback}), srv)
	if code, err := get(none, srv.URL+"/once"); err != nil || code != http.StatusFound {
		t.Errorf("no redirects: %d %v", code, err)
	}
}
