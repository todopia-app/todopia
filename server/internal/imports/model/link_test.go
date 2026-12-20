package model

import "testing"

func TestLink(t *testing.T) {
	for _, c := range [][3]string{
		{"a [b]\n\\", "https://example.com/x (1)", `[a \[b\] \\](https://example.com/x%20%281%29)`},
		{"mail", "message://abc", "mail"},
		{"none", "", "none"},
		{"bad", "http://%zz", "bad"},
	} {
		if got := Link(c[0], c[1]); got != c[2] {
			t.Errorf("Link(%q, %q) = %q, want %q", c[0], c[1], got, c[2])
		}
	}
}
