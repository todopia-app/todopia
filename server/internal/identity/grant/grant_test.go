package grant

import (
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
