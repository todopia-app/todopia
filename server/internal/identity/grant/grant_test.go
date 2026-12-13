package grant

import (
	"bytes"
	"crypto/sha256"
	"encoding/base64"
	"strings"
	"testing"
)

func TestTokenPrefixes(t *testing.T) {
	want := map[string]string{"access": "tpa_", "refresh": "tpr_", "code": "tpc_"}
	got := map[string]string{"access": prefixAccess, "refresh": prefixRefresh, "code": prefixCode}
	for kind, p := range want {
		if got[kind] != p {
			t.Fatalf("%s prefix = %q, want %q", kind, got[kind], p)
		}
	}
	prefixes := []string{prefixAccess, prefixRefresh, prefixCode}
	for _, p := range prefixes {
		a, err := newToken(p)
		if err != nil {
			t.Fatal(err)
		}
		b, err := newToken(p)
		if err != nil {
			t.Fatal(err)
		}
		if a == b {
			t.Fatalf("two %s tokens are equal", p)
		}
		body, ok := strings.CutPrefix(a, p)
		if !ok {
			t.Fatalf("%q lacks the prefix %q", a, p)
		}
		if len(body) != 43 {
			t.Fatalf("%q: %d characters after the prefix, want 43", a, len(body))
		}
		if raw, err := base64.RawURLEncoding.Strict().DecodeString(body); err != nil || len(raw) != 32 {
			t.Fatalf("%q: body is not 32 bytes of base64url (%d bytes, %v)", a, len(raw), err)
		}
		for _, other := range prefixes {
			if ok := wellFormed(a, other); ok != (other == p) {
				t.Fatalf("wellFormed(%q, %q) = %v", a, other, ok)
			}
		}
	}
	good, err := newToken(prefixAccess)
	if err != nil {
		t.Fatal(err)
	}
	for _, bad := range []string{"", prefixAccess, good[:len(good)-1], good + "A", good[:len(good)-1] + "=", good[:len(good)-1] + "+",
		strings.TrimPrefix(good, prefixAccess), "TPA_" + strings.TrimPrefix(good, prefixAccess)} {
		if wellFormed(bad, prefixAccess) {
			t.Fatalf("wellFormed(%q) = true", bad)
		}
	}
}

func TestHashIsOfWholeString(t *testing.T) {
	tok, err := newToken(prefixRefresh)
	if err != nil {
		t.Fatal(err)
	}
	whole := sha256.Sum256([]byte(tok))
	if got := hashToken(tok); !bytes.Equal(got, whole[:]) {
		t.Fatalf("hash = %x, want sha256 of the whole string %x", got, whole)
	}
	body := sha256.Sum256([]byte(strings.TrimPrefix(tok, prefixRefresh)))
	if bytes.Equal(hashToken(tok), body[:]) {
		t.Fatal("hash covers only the part after the prefix")
	}
}

func TestVerifierForm(t *testing.T) {
	for v, want := range map[string]bool{
		strings.Repeat("a", 42):          false,
		strings.Repeat("a", 43):          true,
		strings.Repeat("a", 128):         true,
		strings.Repeat("a", 129):         false,
		strings.Repeat("A", 40) + "-._~": true,
		strings.Repeat("a", 42) + "+":    false,
		strings.Repeat("a", 42) + "=":    false,
	} {
		if got := verifierOK(v); got != want {
			t.Errorf("verifierOK(%q) = %v, want %v", v, got, want)
		}
	}
}
