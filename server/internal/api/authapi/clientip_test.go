package authapi

import (
	"net/http/httptest"
	"testing"
)

func TestClientIP(t *testing.T) {
	for _, tc := range []struct {
		name string
		peer string
		xff  []string
		want string
	}{
		{"loopback proxy, last entry", "127.0.0.1:5000", []string{"1.1.1.1, 2.2.2.2"}, "2.2.2.2"},
		{"other peer ignores XFF", "10.0.0.1:5000", []string{"1.1.1.1, 2.2.2.2"}, "10.0.0.1"},
		{"ipv6 loopback proxy", "[::1]:5000", []string{"2001:DB8::1"}, "2001:db8::1"},
		{"last of several headers", "127.0.0.1:5000", []string{"1.1.1.1", "3.3.3.3 , 4.4.4.4 "}, "4.4.4.4"},
		{"loopback without XFF", "127.0.0.1:5000", nil, "127.0.0.1"},
		{"unparsable entry falls back to the peer", "127.0.0.1:5000", []string{"1.1.1.1, nonsense"}, "127.0.0.1"},
		{"empty last entry falls back to the peer", "127.0.0.1:5000", []string{"1.1.1.1,"}, "127.0.0.1"},
		{"plain ipv6 peer", "[2001:db8::2]:443", []string{"1.1.1.1"}, "2001:db8::2"},
		{"other loopback address is not the proxy", "127.0.0.2:5000", []string{"1.1.1.1"}, "127.0.0.2"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			r := httptest.NewRequestWithContext(t.Context(), "GET", "/", nil)
			r.RemoteAddr = tc.peer
			for _, v := range tc.xff {
				r.Header.Add("X-Forwarded-For", v)
			}
			if got := ClientIP(r); got != tc.want {
				t.Fatalf("ClientIP = %q, want %q", got, tc.want)
			}
		})
	}
}

func TestLimitKey(t *testing.T) {
	for _, tc := range []struct{ ip, want string }{
		{"203.0.113.7", "203.0.113.7"},
		{"::ffff:1.2.3.4", "1.2.3.4"},
		{"2001:db8:1:2::1", "2001:db8:1:2::/64"},
		{"2001:db8:1:2:ffff:ffff:ffff:ffff", "2001:db8:1:2::/64"},
		{"2001:db8:1:3::1", "2001:db8:1:3::/64"},
		{"fe80::1%en0", "fe80::/64"},
		{"not-an-ip", "not-an-ip"},
	} {
		if got := limitKey(tc.ip); got != tc.want {
			t.Errorf("limitKey(%q) = %q, want %q", tc.ip, got, tc.want)
		}
	}
	if limitKey("2001:db8:1:2::1") != limitKey("2001:db8:1:2:abcd::9") {
		t.Error("two addresses of one /64 got different keys")
	}
	if limitKey("2001:db8:1:2::1") == limitKey("2001:db8:1:3::1") {
		t.Error("different /64s share a key")
	}
}
