package grant

import (
	"context"
	"encoding/binary"
	"errors"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"net/netip"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"todopia/server/internal/platform/safehttp"
)

func TestFetcherRefusesUnsafe(t *testing.T) {
	ctx := context.Background()
	prod := NewFetcher()
	for _, tc := range []struct {
		url  string
		want error
	}{
		{"http://app.example/client.json", errNotHTTPS},
		{"https://127.0.0.1/client.json", errNotPublic},
		{"https://10.0.0.1/client.json", errNotPublic},
		{"https://169.254.169.254/latest/meta-data", errNotPublic},
		{"https://100.64.0.1/client.json", errNotPublic},
		{"https://[::1]/client.json", errNotPublic},
		{"https://[fd00::1]/client.json", errNotPublic},
		{"https://[::ffff:10.0.0.1]/client.json", errNotPublic},
	} {
		if _, _, err := prod.Fetch(ctx, tc.url); !errors.Is(err, tc.want) {
			t.Errorf("Fetch(%q) = %v, want %v", tc.url, err, tc.want)
		}
	}

	// A name is checked by the address it resolves to, at dial time, so a rebinding answer cannot reach a private
	// address.
	rebind := newFetcher(safehttp.Public, fetchTimeout)
	rebind.dialer.Resolver = resolverTo(t, netip.MustParseAddr("10.0.0.1"))
	if _, _, err := rebind.Fetch(ctx, "https://rebind.example/client.json"); !errors.Is(err, errNotPublic) {
		t.Errorf("a name resolving to 10.0.0.1: Fetch = %v, want errNotPublic", err)
	}

	// The rest need an answer, so they run against a test server on loopback with a fetcher that may reach it.
	var hits atomic.Int32
	mux := http.NewServeMux()
	mux.HandleFunc("/exact", func(w http.ResponseWriter, _ *http.Request) {
		_, _ = w.Write([]byte(strings.Repeat("a", maxDocument)))
	})
	mux.HandleFunc("/large", func(w http.ResponseWriter, _ *http.Request) {
		_, _ = w.Write([]byte(strings.Repeat("a", maxDocument+1)))
	})
	mux.HandleFunc("/large-chunked", func(w http.ResponseWriter, _ *http.Request) {
		for range 20 {
			_, _ = w.Write([]byte(strings.Repeat("a", 1<<10)))
			w.(http.Flusher).Flush()
		}
	})
	mux.HandleFunc("/slow", func(w http.ResponseWriter, r *http.Request) {
		select {
		case <-r.Context().Done():
		case <-time.After(5 * time.Second):
		}
		_, _ = w.Write([]byte(`{}`))
	})
	mux.HandleFunc("/moved", func(w http.ResponseWriter, r *http.Request) {
		http.Redirect(w, r, "/target", http.StatusFound)
	})
	mux.HandleFunc("/target", func(w http.ResponseWriter, _ *http.Request) {
		hits.Add(1)
		_, _ = w.Write([]byte(`{}`))
	})
	mux.HandleFunc("/missing", http.NotFound)
	srv := httptest.NewTLSServer(mux)
	t.Cleanup(srv.Close)
	f := loopbackFetcher(srv, 300*time.Millisecond)

	if body, _, err := f.Fetch(ctx, srv.URL+"/exact"); err != nil || len(body) != maxDocument {
		t.Errorf("a document of exactly the cap: %d bytes, %v", len(body), err)
	}
	for _, tc := range []struct {
		path string
		want error
	}{
		{"/large", errTooLarge},
		{"/large-chunked", errTooLarge},
		{"/moved", errStatus},
		{"/missing", errStatus},
	} {
		if _, _, err := f.Fetch(ctx, srv.URL+tc.path); !errors.Is(err, tc.want) {
			t.Errorf("Fetch(%s) = %v, want %v", tc.path, err, tc.want)
		}
	}
	if hits.Load() != 0 {
		t.Error("a redirect was followed")
	}
	start := time.Now()
	_, _, err := f.Fetch(ctx, srv.URL+"/slow")
	var ne net.Error
	if !errors.As(err, &ne) || !ne.Timeout() {
		t.Errorf("an answer slower than the timeout: Fetch = %v, want a timeout", err)
	}
	if d := time.Since(start); d > 2*time.Second {
		t.Errorf("the slow answer took %v to give up", d)
	}

	// The production fetcher gives up after 5 s and never goes through a proxy (whose address the guard would check
	// instead of the document's).
	pf := prod.(*fetcher)
	if pf.client.Timeout != 5*time.Second {
		t.Errorf("timeout = %v, want 5s", pf.client.Timeout)
	}
	if pf.transport.Proxy != nil {
		t.Error("the fetcher uses a proxy")
	}
}

func TestFetcherReadsDocument(t *testing.T) {
	const doc = `{"client_id":"x"}`
	srv := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if cc := r.URL.Query().Get("cache"); cc != "" {
			w.Header().Set("Cache-Control", cc)
		}
		_, _ = w.Write([]byte(doc))
	}))
	t.Cleanup(srv.Close)
	f := loopbackFetcher(srv, fetchTimeout)
	for _, tc := range []struct {
		query string
		want  time.Duration
	}{
		{"", 0},
		{"?cache=public,+max-age%3D600", 10 * time.Minute},
	} {
		body, maxAge, err := f.Fetch(context.Background(), srv.URL+"/client.json"+tc.query)
		if err != nil || string(body) != doc || maxAge != tc.want {
			t.Errorf("%q: Fetch = %q, %v, %v; want the document and %v", tc.query, body, maxAge, err, tc.want)
		}
	}
}

func TestMaxAge(t *testing.T) {
	for _, tc := range []struct {
		header string
		want   time.Duration
	}{
		{"", 0},
		{"max-age=600", 10 * time.Minute},
		{"public, max-age=3600", time.Hour},
		{"MAX-AGE=60", time.Minute},
		{`max-age="60"`, time.Minute},
		{"max-age=0", 0},
		{"max-age=-1", 0},
		{"max-age=abc", 0},
		{"no-store, max-age=600", 0},
		{"max-age=600, no-cache", 0},
		{"s-maxage=600", 0},
		{"max-age=99999999999999999999999", cimdMaxTTL},
	} {
		if got := maxAge(tc.header); got != tc.want {
			t.Errorf("maxAge(%q) = %v, want %v", tc.header, got, tc.want)
		}
	}
}

func TestPublicAddr(t *testing.T) {
	for _, s := range []string{"1.1.1.1", "8.8.8.8", "2606:4700:4700::1111", "::ffff:1.1.1.1"} {
		if !safehttp.Public(netip.MustParseAddr(s)) {
			t.Errorf("Public(%s) = false", s)
		}
	}
	for _, s := range []string{
		"0.0.0.0", "0.1.2.3", "127.0.0.1", "127.8.8.8", "10.1.2.3", "172.16.0.1", "192.168.1.1", "169.254.169.254",
		"100.64.0.1", "100.127.255.254", "192.0.0.1", "198.18.0.1", "224.0.0.1", "240.0.0.1", "255.255.255.255",
		"::", "::1", "fe80::1", "fd00::1", "fc00::1", "fec0::1", "ff02::1", "::ffff:10.0.0.1", "::ffff:127.0.0.1",
		"::a00:1", "64:ff9b::a00:1", "64:ff9b:1::1", "2002:a00:1::1", "2001:0:a00:1::1",
	} {
		if safehttp.Public(netip.MustParseAddr(s)) {
			t.Errorf("Public(%s) = true", s)
		}
	}
}

// loopbackFetcher is the guarded fetcher with srv's certificate trusted and loopback allowed, so the caps and the
// timeout can be tested against an httptest server.
func loopbackFetcher(srv *httptest.Server, timeout time.Duration) *fetcher {
	f := newFetcher(func(a netip.Addr) bool { return a.IsLoopback() }, timeout)
	f.transport.TLSClientConfig.RootCAs = srv.Client().Transport.(*http.Transport).TLSClientConfig.RootCAs
	return f
}

// resolverTo is a resolver whose DNS server answers every A query with ip and every other query with no record.
func resolverTo(t *testing.T, ip netip.Addr) *net.Resolver {
	t.Helper()
	return &net.Resolver{PreferGo: true, Dial: func(context.Context, string, string) (net.Conn, error) {
		client, server := net.Pipe()
		go func() {
			defer func() { _ = server.Close() }()
			answerDNS(server, ip)
		}()
		return client, nil
	}}
}

// answerDNS answers one query on a stream connection (two-byte length, then the message; RFC 1035 §4.2.2).
func answerDNS(c net.Conn, ip netip.Addr) {
	var n [2]byte
	if _, err := io.ReadFull(c, n[:]); err != nil {
		return
	}
	msg := make([]byte, binary.BigEndian.Uint16(n[:]))
	if _, err := io.ReadFull(c, msg); err != nil || len(msg) < 12 {
		return
	}
	// The question: a name of labels ending in a zero byte, then the type and class.
	end := 12
	for end < len(msg) && msg[end] != 0 {
		end += int(msg[end]) + 1
	}
	end += 5
	if end > len(msg) {
		return
	}
	question := msg[12:end]
	isA := binary.BigEndian.Uint16(msg[end-4:]) == 1
	out := append([]byte{}, msg[0], msg[1], 0x81, 0x80, 0, 1, 0, 0, 0, 0, 0, 0) // id, QR RD RA, one question
	out = append(out, question...)
	if isA {
		out[7] = 1 // one answer: the question's name (a pointer to offset 12), A, IN, TTL 60, four bytes
		out = append(out, 0xc0, 12, 0, 1, 0, 1, 0, 0, 0, 60, 0, 4)
		a := ip.As4()
		out = append(out, a[:]...)
	}
	_, _ = c.Write(binary.BigEndian.AppendUint16(nil, uint16(len(out))))
	_, _ = c.Write(out)
}
