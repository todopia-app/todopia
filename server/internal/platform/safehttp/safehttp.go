// Package safehttp is the HTTP client for addresses people give us (an assistant's metadata document, a
// calendar link): it reaches public addresses only, so a pasted address can never be used to look inside
// our own network.
package safehttp

import (
	"crypto/tls"
	"errors"
	"fmt"
	"net"
	"net/http"
	"net/netip"
	"syscall"
	"time"
)

var (
	// ErrNotPublic: the address dialed is not a public one (private, loopback, link-local, reserved, …).
	ErrNotPublic = errors.New("safehttp: the address is not public")
	// ErrNotHTTPS: a redirect left https.
	ErrNotHTTPS = errors.New("safehttp: not https")
)

// Options shape a Transport and a Client. Allow decides which addresses may be dialed (nil: Public); tests
// allow the loopback.
type Options struct {
	Timeout time.Duration
	// Redirects is how many redirects a Client follows, each to https only and through the same dial check; 0
	// returns the redirect itself.
	Redirects int
	Allow     func(netip.Addr) bool
}

// Dialer checks every address after DNS resolution, at dial time, so a name that resolves (or rebinds) to a
// private address is never reached.
func Dialer(o Options) *net.Dialer {
	allow := o.Allow
	if allow == nil {
		allow = Public
	}
	return &net.Dialer{Timeout: o.Timeout, Control: func(_, address string, _ syscall.RawConn) error {
		ap, err := netip.ParseAddrPort(address)
		if err != nil || !allow(ap.Addr()) {
			return ErrNotPublic
		}
		return nil
	}}
}

// Transport dials through d, with no proxy (its address would be checked instead of the target's) and no kept
// connections.
func Transport(d *net.Dialer, o Options) *http.Transport {
	return &http.Transport{
		Proxy:                  nil,
		DialContext:            d.DialContext,
		TLSClientConfig:        &tls.Config{MinVersion: tls.VersionTLS12},
		TLSHandshakeTimeout:    o.Timeout,
		ResponseHeaderTimeout:  o.Timeout,
		MaxResponseHeaderBytes: 64 << 10,
		DisableKeepAlives:      true,
	}
}

// Client is a guarded client. The whole exchange, redirects and body included, ends within o.Timeout.
func Client(o Options) *http.Client {
	return &http.Client{Transport: Transport(Dialer(o), o), Timeout: o.Timeout, CheckRedirect: Redirects(o.Redirects)}
}

// Redirects is a client's CheckRedirect: at most n, to https only; n = 0 returns the redirect itself.
func Redirects(n int) func(*http.Request, []*http.Request) error {
	return func(req *http.Request, via []*http.Request) error {
		req.Header.Del("Referer") // Go names the address before it, which may be a secret
		switch {
		case n == 0:
			return http.ErrUseLastResponse
		case req.URL.Scheme != "https":
			return ErrNotHTTPS
		case len(via) > n:
			return fmt.Errorf("safehttp: more than %d redirects", n)
		}
		return nil
	}
}

// nonPublic are the ranges Public refuses beyond the standard library's loopback, private, link-local, multicast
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

// Public reports whether a is a public unicast address: not loopback, private (unique-local included),
// link-local, CGNAT, multicast, unspecified, reserved, or an IPv6 form that embeds an IPv4 address.
func Public(a netip.Addr) bool {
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
