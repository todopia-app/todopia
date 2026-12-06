package account_test

import (
	"strings"
	"testing"

	"todopia/server/internal/identity/account"
)

func TestNormalizeSource(t *testing.T) {
	for _, c := range []struct{ name, in, want string }{
		{"trimmed", "  a podcast \n", "a podcast"},
		{"empty", "", ""},
		{"invalid utf-8 dropped", "a\xffb", "ab"},
		{"NUL dropped", "a\x00b", "ab"},
		{"only NUL", "\x00 \x00", ""},
		{"capped", strings.Repeat("é", 250), strings.Repeat("é", 200)},
	} {
		t.Run(c.name, func(t *testing.T) {
			if got := account.NormalizeSource(c.in); got != c.want {
				t.Fatalf("NormalizeSource(%q) = %q, want %q", c.in, got, c.want)
			}
		})
	}
}
