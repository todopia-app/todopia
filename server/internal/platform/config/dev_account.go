package config

import (
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"net/mail"
	"net/url"
	"slices"
	"strings"
	"unicode/utf8"

	"todopia/server/internal/platform/site"
)

// DevAccount is the account every dev stand holds (TP_DEV_ACCOUNT_*, ADR 0087): one email and password, and one session
// token, the same in every stand's database, so a browser signed in on one localhost port is signed in on all. Its
// formatted and JSON forms never show the password or the token.
type DevAccount struct {
	Email, Password string
	// Token is the shared session's token, as strong as a minted one (32 random bytes, base64url).
	Token string
}

// devAccountShown is DevAccount with its secrets as set (they are never empty).
type devAccountShown struct{ Email, Password, Token string }

func (d DevAccount) shown() devAccountShown { return devAccountShown{d.Email, "set", "set"} }

// Format implements fmt.Formatter for every verb: never the password or the token.
func (d DevAccount) Format(f fmt.State, _ rune) { _, _ = fmt.Fprintf(f, "%+v", d.shown()) }

// MarshalJSON keeps the password and the token out of JSON.
func (d DevAccount) MarshalJSON() ([]byte, error) { return json.Marshal(d.shown()) }

const (
	// A stand may listen on the LAN, so the password is longer than a person's minimum.
	minDevPassword = 16
	maxDevPassword = 128 // identity/password's
	// minDevTokenBytes is how many different bytes a token's 32 must have: random ones have about 30.
	minDevTokenBytes = 20
)

// loadDevAccount reads TP_DEV_ACCOUNT_*: all three or none (nil). A known session token must never exist on a real
// install, so any of them set is refused when TP_ENV=prod and when the public origin is not a loopback host. Errors
// never show a value.
func loadDevAccount(getenv func(string) string, prod bool, sites []site.Site) (*DevAccount, []error) {
	d := &DevAccount{Email: strings.ToLower(getenv("TP_DEV_ACCOUNT_EMAIL")), Password: getenv("TP_DEV_ACCOUNT_PASSWORD"), Token: getenv("TP_DEV_ACCOUNT_TOKEN")}
	n := countSet(d.Email, d.Password, d.Token)
	if n == 0 {
		return nil, nil
	}
	var errs []error
	if prod {
		errs = append(errs, errors.New("TP_DEV_ACCOUNT_*: not allowed when TP_ENV=prod (a known session token on a real install); unset them"))
	}
	if slices.ContainsFunc(sites, func(s site.Site) bool { return !loopbackOrigin(s.Origin) }) {
		errs = append(errs, errors.New("TP_DEV_ACCOUNT_*: only for a dev stand on this machine: TP_PUBLIC_ORIGIN (and TP_CHILL_ORIGIN) must be on localhost, 127.0.0.1, [::1] or *.localhost; unset them (or set them empty) to run on another origin"))
	}
	if n < 3 {
		return nil, append(errs, errors.New("TP_DEV_ACCOUNT_EMAIL, TP_DEV_ACCOUNT_PASSWORD and TP_DEV_ACCOUNT_TOKEN: set all three or none"))
	}
	if a, err := mail.ParseAddress(d.Email); err != nil || a.Address != d.Email {
		errs = append(errs, errors.New("TP_DEV_ACCOUNT_EMAIL: must be a bare e-mail address"))
	}
	if c := utf8.RuneCountInString(d.Password); c < minDevPassword || c > maxDevPassword {
		errs = append(errs, fmt.Errorf("TP_DEV_ACCOUNT_PASSWORD: must be %d to %d characters", minDevPassword, maxDevPassword))
	}
	if !strongToken(d.Token) {
		errs = append(errs, errors.New("TP_DEV_ACCOUNT_TOKEN: must be 32 random bytes in base64url without padding (openssl rand -base64 32 | tr '+/' '-_' | tr -d '=')"))
	}
	if len(errs) > 0 {
		return nil, errs
	}
	return d, nil
}

// loopbackOrigin reports whether origin is an http(s) origin on this machine's own host names.
func loopbackOrigin(origin string) bool {
	u, err := url.Parse(origin)
	if err != nil || (u.Scheme != "http" && u.Scheme != "https") {
		return false
	}
	switch h := strings.ToLower(u.Hostname()); h {
	case "localhost", "127.0.0.1", "::1":
		return true
	default:
		return strings.HasSuffix(h, ".localhost")
	}
}

// strongToken reports whether s has the form of a minted session token (identity/secret.New) and is not an obvious
// pattern.
func strongToken(s string) bool {
	b, err := base64.RawURLEncoding.Strict().DecodeString(s)
	if err != nil || len(b) != 32 || len(s) != 43 { // the decoder skips line breaks: the length refuses them
		return false
	}
	seen := map[byte]bool{}
	for _, c := range b {
		seen[c] = true
	}
	return len(seen) >= minDevTokenBytes
}
