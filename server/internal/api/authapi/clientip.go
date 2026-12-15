package authapi

import (
	"net"
	"net/http"
	"net/netip"
	"strings"
)

// ClientIP is the client address (spec §3.4): the TCP peer, or, when the
// peer is the local proxy (127.0.0.1 or ::1, Caddy), the last X-Forwarded-For entry, which
// Caddy appends and a client cannot forge. Earlier entries are client-supplied and ignored. An
// unparsable last entry falls back to the peer.
func ClientIP(r *http.Request) string {
	peer, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil {
		peer = r.RemoteAddr
	}
	if peer != "127.0.0.1" && peer != "::1" {
		return peer
	}
	vals := r.Header.Values("X-Forwarded-For")
	if len(vals) == 0 {
		return peer
	}
	last := vals[len(vals)-1]
	if i := strings.LastIndexByte(last, ','); i >= 0 {
		last = last[i+1:]
	}
	addr, err := netip.ParseAddr(strings.TrimSpace(last))
	if err != nil {
		return peer
	}
	return addr.Unmap().String() // canonical, so one client has one bucket
}

// LimitKey is the per-IP rate-limit key of a ClientIP result: an IPv4 address (IPv4-mapped
// IPv6 included) as itself, an IPv6 address as its /64 prefix, because one subscriber usually
// holds a whole /64 and per-address buckets would give it unlimited attempts (and grow the
// limiter without bound). A string that is not an address is used as is. api/mcpapi keys its
// per-address limits by it too.
func LimitKey(ip string) string {
	addr, err := netip.ParseAddr(ip)
	if err != nil {
		return ip
	}
	addr = addr.Unmap().WithZone("")
	if addr.Is4() {
		return addr.String()
	}
	return netip.PrefixFrom(addr, 64).Masked().String()
}
