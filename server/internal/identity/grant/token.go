package grant

import (
	"strings"

	"todopia/server/internal/identity/secret"
)

// The prefixes of the secrets this package mints: each is an identity/secret token behind its prefix, so a leaked
// string says what it is. Only secret.Hash of the whole prefixed string is stored.
const (
	prefixAccess  = "tpa_"
	prefixRefresh = "tpr_"
	prefixCode    = "tpc_"
)

// prefixClient prefixes a dynamically registered client's id, minted as a token is. A client id is public (it travels
// in addresses), so it is stored as it is.
const prefixClient = "tpcl_"

// The kinds of assistant_token rows.
const (
	kindAccess  int16 = 1
	kindRefresh int16 = 2
)

// newToken returns a fresh secret with prefix.
func newToken(prefix string) (string, error) {
	body, err := secret.New()
	if err != nil {
		return "", err
	}
	return prefix + body, nil
}

// wellFormed reports whether token is prefix followed by a secret.WellFormed body, so a malformed string is refused
// without a query.
func wellFormed(token, prefix string) bool {
	body, ok := strings.CutPrefix(token, prefix)
	return ok && secret.WellFormed(body)
}
