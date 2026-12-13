package secret_test

import (
	"bytes"
	"crypto/sha256"
	"encoding/base64"
	"strings"
	"testing"

	"todopia/server/internal/identity/secret"
)

func TestNew(t *testing.T) {
	a, err := secret.New()
	if err != nil {
		t.Fatal(err)
	}
	b, err := secret.New()
	if err != nil {
		t.Fatal(err)
	}
	if a == b {
		t.Fatal("two secrets are equal")
	}
	if len(a) != secret.Len {
		t.Fatalf("len = %d, want %d", len(a), secret.Len)
	}
	if raw, err := base64.RawURLEncoding.Strict().DecodeString(a); err != nil || len(raw) != 32 {
		t.Fatalf("%q is not 32 bytes of base64url (%d bytes, %v)", a, len(raw), err)
	}
	if !secret.WellFormed(a) {
		t.Fatalf("WellFormed(%q) = false", a)
	}
}

func TestWellFormed(t *testing.T) {
	good, err := secret.New()
	if err != nil {
		t.Fatal(err)
	}
	for name, s := range map[string]string{
		"empty": "", "short": good[:42], "long": good + "A", "padding": good[:42] + "=", "std alphabet": good[:42] + "+",
		"newline": good[:42] + "\n", "prefixed": "tpa_" + good,
	} {
		if secret.WellFormed(s) {
			t.Errorf("%s: %q accepted", name, s)
		}
	}
	if !secret.WellFormed(strings.Repeat("-", 21) + strings.Repeat("_", 22)) {
		t.Fatal("the base64url alphabet's - and _ refused")
	}
}

func TestHash(t *testing.T) {
	want := sha256.Sum256([]byte("tpa_abc"))
	if got := secret.Hash("tpa_abc"); !bytes.Equal(got, want[:]) {
		t.Fatalf("Hash = %x, want %x", got, want)
	}
}

func TestDecodeChallenge(t *testing.T) {
	sum := sha256.Sum256([]byte("verifier"))
	good := base64.RawURLEncoding.EncodeToString(sum[:])
	if b, ok := secret.DecodeChallenge(good); !ok || !bytes.Equal(b, sum[:]) {
		t.Fatalf("good challenge: %x %v", b, ok)
	}
	for name, c := range map[string]string{
		"empty": "", "short": good[:42], "long": good + "A", "padded": base64.URLEncoding.EncodeToString(sum[:]),
		"std alphabet": strings.Repeat("+", 43), "non-canonical tail": good[:42] + "B",
	} {
		if _, ok := secret.DecodeChallenge(c); ok {
			t.Errorf("%s: %q accepted", name, c)
		}
	}
}

func TestVerifierMatches(t *testing.T) {
	challenge := func(v string) []byte { s := sha256.Sum256([]byte(v)); return s[:] }
	for v, want := range map[string]bool{
		strings.Repeat("a", 42):          false,
		strings.Repeat("a", 43):          true,
		strings.Repeat("a", 128):         true,
		strings.Repeat("a", 129):         false,
		strings.Repeat("A", 40) + "-._~": true,
		strings.Repeat("a", 42) + "+":    false,
		strings.Repeat("a", 42) + "=":    false,
		"short":                          false,
	} {
		// The challenge is the verifier's own S256, so only RFC 7636 §4.1's form can refuse it.
		if got := secret.VerifierMatches(v, challenge(v)); got != want {
			t.Errorf("VerifierMatches(%q, its own S256) = %v, want %v", v, got, want)
		}
	}
	v := strings.Repeat("a", 43)
	if secret.VerifierMatches(v, challenge(strings.Repeat("b", 43))) {
		t.Fatal("a verifier matched another verifier's challenge")
	}
	if secret.VerifierMatches(v, challenge(v)[:31]) {
		t.Fatal("a verifier matched a truncated challenge")
	}
}
