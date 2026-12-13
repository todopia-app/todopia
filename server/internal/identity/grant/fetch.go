package grant

import (
	"context"
	"crypto/tls"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/netip"
	"net/url"
	"strconv"
	"strings"
	"syscall"
	"time"
)

// Fetcher fetches a Client ID Metadata Document: its body and its Cache-Control max-age (0 when it has none).
type Fetcher interface {
	Fetch(ctx context.Context, url string) (body []byte, maxAge time.Duration, err error)
}

// The guarded fetch's limits (spec §3.1).
const (
	fetchTimeout = 5 * time.Second
	maxDocument  = 16 << 10 // bytes
)

// The fetcher's refusals.
var (
	errNotHTTPS  = errors.New("grant: client metadata must be fetched over https")
	errNotPublic = errors.New("grant: client metadata address is not public")
	errTooLarge  = errors.New("grant: client metadata over 16 KB")
	errStatus    = errors.New("grant: client metadata answer is not 200 OK")
)

// fetcher is the guarded fetch: https only; every connection's address checked after DNS resolution, at dial time,
// so a name that resolves (or rebinds) to a private address is never reached; no proxy (its address would be checked
// instead of the document's) and no redirects; the body capped at maxDocument; the whole exchange within the timeout.
// Its errors are for the server's log: they may name the URL and the address dialed, never the document.
type fetcher struct {
	client    *http.Client
	transport *http.Transport
	dialer    *net.Dialer
}

// NewFetcher returns the guarded production fetcher: public addresses only, 5 s, 16 KB.
func NewFetcher() Fetcher { return newFetcher(publicAddr, fetchTimeout) }

// newFetcher returns a guarded fetcher that dials only the addresses allow accepts.
func newFetcher(allow func(netip.Addr) bool, timeout time.Duration) *fetcher {
	d := &net.Dialer{Timeout: timeout, Control: func(_, address string, _ syscall.RawConn) error {
		ap, err := netip.ParseAddrPort(address)
		if err != nil || !allow(ap.Addr()) {
			return errNotPublic
		}
		return nil
	}}
	t := &http.Transport{
		Proxy:                  nil,
		DialContext:            d.DialContext,
		TLSClientConfig:        &tls.Config{MinVersion: tls.VersionTLS12},
		TLSHandshakeTimeout:    timeout,
		ResponseHeaderTimeout:  timeout,
		MaxResponseHeaderBytes: 64 << 10,
		DisableKeepAlives:      true,
	}
	c := &http.Client{
		Transport: t,
		Timeout:   timeout,
		CheckRedirect: func(*http.Request, []*http.Request) error {
			return http.ErrUseLastResponse
		},
	}
	return &fetcher{client: c, transport: t, dialer: d}
}

func (f *fetcher) Fetch(ctx context.Context, rawURL string) ([]byte, time.Duration, error) {
	u, err := url.Parse(rawURL)
	if err != nil || u.Scheme != "https" || u.Host == "" {
		return nil, 0, errNotHTTPS
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, rawURL, nil)
	if err != nil {
		return nil, 0, fmt.Errorf("grant: client metadata request: %w", err)
	}
	req.Header.Set("Accept", "application/json")
	resp, err := f.client.Do(req)
	if err != nil {
		return nil, 0, fmt.Errorf("grant: fetch client metadata: %w", err)
	}
	defer func() { _ = resp.Body.Close() }()
	if resp.StatusCode != http.StatusOK {
		return nil, 0, fmt.Errorf("%w (%d)", errStatus, resp.StatusCode)
	}
	if resp.ContentLength > maxDocument {
		return nil, 0, errTooLarge
	}
	body, err := io.ReadAll(io.LimitReader(resp.Body, maxDocument+1))
	if err != nil {
		return nil, 0, fmt.Errorf("grant: read client metadata: %w", err)
	}
	if len(body) > maxDocument {
		return nil, 0, errTooLarge
	}
	return body, maxAge(resp.Header.Get("Cache-Control")), nil
}

// maxAge is a Cache-Control header's max-age (at most cimdMaxTTL), 0 when it has none or says no-store or no-cache.
func maxAge(cacheControl string) time.Duration {
	var age time.Duration
	for directive := range strings.SplitSeq(cacheControl, ",") {
		name, value, _ := strings.Cut(strings.TrimSpace(directive), "=")
		switch strings.ToLower(name) {
		case "no-store", "no-cache":
			return 0
		case "max-age":
			n, err := strconv.ParseInt(strings.Trim(value, `"`), 10, 64)
			switch {
			case errors.Is(err, strconv.ErrRange) && n > 0, err == nil && n > int64(cimdMaxTTL/time.Second):
				age = cimdMaxTTL
			case err == nil && n > 0:
				age = time.Duration(n) * time.Second
			}
		}
	}
	return age
}

// nonPublic are the ranges publicAddr refuses beyond the standard library's loopback, private, link-local, multicast
// and unspecified classes.
var nonPublic = []netip.Prefix{
	netip.MustParsePrefix("0.0.0.0/8"),      // "this network": 0.x reaches the host itself on some systems
	netip.MustParsePrefix("100.64.0.0/10"),  // carrier-grade NAT (RFC 6598)
	netip.MustParsePrefix("192.0.0.0/24"),   // IETF protocol assignments
	netip.MustParsePrefix("198.18.0.0/15"),  // benchmarking, used inside networks
	netip.MustParsePrefix("240.0.0.0/4"),    // reserved
	netip.MustParsePrefix("::/96"),          // IPv4-compatible IPv6 (deprecated): embeds any IPv4
	netip.MustParsePrefix("64:ff9b::/96"),   // NAT64: reaches any IPv4, private ones included
	netip.MustParsePrefix("64:ff9b:1::/48"), // local-use NAT64
	netip.MustParsePrefix("2002::/16"),      // 6to4: embeds an IPv4
	netip.MustParsePrefix("2001::/32"),      // Teredo: embeds an IPv4
	netip.MustParsePrefix("fec0::/10"),      // site-local (deprecated)
}

// publicAddr reports whether a is a public unicast address: not loopback, private (unique-local included),
// link-local, CGNAT, multicast, unspecified, reserved, or an IPv6 form that embeds an IPv4 address.
func publicAddr(a netip.Addr) bool {
	a = a.Unmap()
	if !a.IsGlobalUnicast() || a.IsPrivate() {
		return false
	}
	for _, p := range nonPublic {
		if p.Contains(a) {
			return false
		}
	}
	return true
}
