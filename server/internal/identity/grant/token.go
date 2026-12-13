package grant

import (
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"fmt"
	"strings"
)

// The prefixes of the secrets this package mints: each is 32 random bytes, base64url without padding (43
// characters), behind its prefix, so a leaked string says what it is.
const (
	prefixAccess  = "tpa_"
	prefixRefresh = "tpr_"
	prefixCode    = "tpc_"
)

// The kinds of assistant_token rows.
const (
	kindAccess  int16 = 1
	kindRefresh int16 = 2
)

// bodyLen is the length of 32 bytes in base64url without padding.
const bodyLen = 43

// newToken returns a fresh secret with prefix.
func newToken(prefix string) (string, error) {
	raw := make([]byte, 32)
	if _, err := rand.Read(raw); err != nil {
		return "", fmt.Errorf("grant: token: %w", err)
	}
	return prefix + base64.RawURLEncoding.EncodeToString(raw), nil
}

// hashToken is what is stored for a secret: the sha256 of the whole string, prefix included.
func hashToken(token string) []byte {
	h := sha256.Sum256([]byte(token))
	return h[:]
}

// wellFormed reports whether token is prefix followed by 43 base64url characters, so a malformed string is refused
// without a query.
func wellFormed(token, prefix string) bool {
	body, ok := strings.CutPrefix(token, prefix)
	if !ok || len(body) != bodyLen {
		return false
	}
	for i := 0; i < len(body); i++ {
		c := body[i]
		base64url := c >= 'A' && c <= 'Z' || c >= 'a' && c <= 'z' || c >= '0' && c <= '9' || c == '-' || c == '_'
		if !base64url {
			return false
		}
	}
	return true
}

// verifierOK reports whether v is a PKCE code_verifier of RFC 7636 §4.1: 43 to 128 characters of
// [A-Za-z0-9-._~].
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
