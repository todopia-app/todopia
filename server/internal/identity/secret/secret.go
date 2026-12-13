// Package secret holds the identity block's secret primitives in one place, so its credentials cannot drift apart:
// the opaque token (32 random bytes, base64url without padding: a session, an OAuth handoff code, the body of an
// assistant's token), stored only as its sha256, and PKCE S256 (RFC 7636), which binds a code to the client that
// started the flow.
package secret

import (
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base64"
	"fmt"
)

// Len is the length of a token: 32 bytes in base64url without padding. An S256 challenge has the same shape.
const Len = 43

// New returns a fresh token.
func New() (string, error) {
	raw := make([]byte, 32)
	if _, err := rand.Read(raw); err != nil {
		return "", fmt.Errorf("secret: %w", err)
	}
	return base64.RawURLEncoding.EncodeToString(raw), nil
}

// Hash is what is stored for a token: the sha256 of the whole string given.
func Hash(s string) []byte {
	h := sha256.Sum256([]byte(s))
	return h[:]
}

// WellFormed reports whether s has a token's shape, Len characters of the base64url alphabet, so a malformed string is
// refused without a query.
func WellFormed(s string) bool {
	if len(s) != Len {
		return false
	}
	for i := 0; i < len(s); i++ {
		c := s[i]
		base64url := c >= 'A' && c <= 'Z' || c >= 'a' && c <= 'z' || c >= '0' && c <= '9' || c == '-' || c == '_'
		if !base64url {
			return false
		}
	}
	return true
}

// DecodeChallenge decodes a PKCE S256 code_challenge (RFC 7636 §4.2): base64url without padding of a sha256, so
// exactly Len characters decoding (canonically) to 32 bytes. ok is false for anything else.
func DecodeChallenge(challenge string) ([]byte, bool) {
	if !WellFormed(challenge) {
		return nil, false
	}
	b, err := base64.RawURLEncoding.Strict().DecodeString(challenge)
	if err != nil || len(b) != sha256.Size {
		return nil, false
	}
	return b, true
}

// VerifierMatches reports whether verifier is a PKCE code_verifier of RFC 7636 §4.1 (43 to 128 characters of
// [A-Za-z0-9-._~]) whose sha256 is challenge (decoded, see DecodeChallenge), compared in constant time.
func VerifierMatches(verifier string, challenge []byte) bool {
	sum := sha256.Sum256([]byte(verifier))
	return verifierOK(verifier) && subtle.ConstantTimeCompare(sum[:], challenge) == 1
}

func verifierOK(v string) bool {
	if len(v) < 43 || len(v) > 128 {
		return false
	}
	for i := 0; i < len(v); i++ {
		c := v[i]
		unreserved := c >= 'A' && c <= 'Z' || c >= 'a' && c <= 'z' || c >= '0' && c <= '9' || c == '-' || c == '.' || c == '_' || c == '~'
		if !unreserved {
			return false
		}
	}
	return true
}
