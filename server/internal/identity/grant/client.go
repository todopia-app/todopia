package grant

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/url"
	"slices"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"

	"todopia/server/internal/platform/db/q"
)

// ClientKind is how a client identified itself: the kind column of assistant_client.
type ClientKind int16

// The kinds of client.
const (
	// KindCIMD is a client whose id is the https URL of its Client ID Metadata Document, fetched and cached.
	KindCIMD ClientKind = 1
	// KindDCR is a client registered here by RFC 7591 dynamic registration, its id minted here (tpcl_).
	KindDCR ClientKind = 2
)

// Client is an assistant's identity: its id, its self-declared name and logo, the redirect URIs it may use.
type Client struct {
	ID, Name, LogoURI string
	RedirectURIs      []string
	Kind              ClientKind
}

// Registration is an RFC 7591 registration request's metadata.
type Registration struct {
	Name         string
	RedirectURIs []string
	LogoURI      string
}

// The limits on client metadata, a registration's or a document's.
const (
	maxClientName   = 100  // runes
	maxRedirectURIs = 20   // per client
	maxURI          = 2048 // bytes: a client id, a redirect URI, a logo URI
)

// The lifetime of a cached Client ID Metadata Document: its Cache-Control max-age, capped; the default without one.
const (
	cimdDefaultTTL = time.Hour
	cimdMaxTTL     = 24 * time.Hour
)

var (
	// ErrInvalidMetadata is client metadata refused, a registration's or a fetched document's (RFC 7591's
	// invalid_client_metadata).
	ErrInvalidMetadata = errors.New("grant: invalid client metadata")
	// ErrInvalidRedirectURI is a redirect URI refused, a registration's or a document's (RFC 7591's
	// invalid_redirect_uri).
	ErrInvalidRedirectURI = errors.New("grant: invalid redirect uri")
)

// WithFetcher returns a copy of s that fetches Client ID Metadata Documents with f (tests reach an httptest server).
func (s *Store) WithFetcher(f Fetcher) *Store {
	c := *s
	c.fetch = f
	return &c
}

// Client returns the client clientID names: for an https URL, its Client ID Metadata Document, fetched (and then
// cached for its max-age, capped at 24 h, 1 h without one); for a tpcl_ id, its registration. An unknown or malformed
// id is ErrNotFound, and so is a document that cannot be fetched or is refused (the error also wraps the reason —
// ErrInvalidMetadata, ErrInvalidRedirectURI or the fetch's — for the log, never for the page).
func (s *Store) Client(ctx context.Context, clientID string) (Client, error) {
	switch {
	case strings.HasPrefix(clientID, prefixClient):
		if !wellFormed(clientID, prefixClient) {
			return Client{}, ErrNotFound
		}
		row, err := s.q.GetAssistantClient(ctx, clientID)
		if errors.Is(err, pgx.ErrNoRows) {
			return Client{}, ErrNotFound
		}
		if err != nil {
			return Client{}, fmt.Errorf("grant: get client: %w", err)
		}
		if ClientKind(row.Kind) != KindDCR {
			return Client{}, ErrNotFound
		}
		return clientOf(row), nil
	case strings.HasPrefix(clientID, "https://"):
		return s.documentClient(ctx, clientID)
	default:
		return Client{}, ErrNotFound
	}
}

// documentClient is Client for a Client ID Metadata Document's URL.
func (s *Store) documentClient(ctx context.Context, id string) (Client, error) {
	if err := checkClientIDURL(id); err != nil {
		return Client{}, fmt.Errorf("%w: %w", ErrNotFound, err)
	}
	row, err := s.q.GetAssistantClient(ctx, id)
	if err != nil && !errors.Is(err, pgx.ErrNoRows) {
		return Client{}, fmt.Errorf("grant: get client: %w", err)
	}
	if err == nil && ClientKind(row.Kind) == KindCIMD && row.ExpiresAt.Valid && row.ExpiresAt.Time.After(s.now()) {
		return clientOf(row), nil
	}
	body, maxAge, err := s.fetch.Fetch(ctx, id)
	if err != nil {
		if ctx.Err() != nil {
			return Client{}, fmt.Errorf("grant: fetch client metadata: %w", ctx.Err())
		}
		return Client{}, fmt.Errorf("%w: %w", ErrNotFound, err)
	}
	c, err := parseDocument(id, body)
	if err != nil {
		return Client{}, fmt.Errorf("%w: %w", ErrNotFound, err)
	}
	rowID, err := uuid.NewV7()
	if err != nil {
		return Client{}, fmt.Errorf("grant: client row id: %w", err)
	}
	now := s.now()
	err = s.q.UpsertAssistantCIMDClient(ctx, q.UpsertAssistantCIMDClientParams{
		ID: pgUUID(rowID), ClientID: id, Name: c.Name, RedirectUris: c.RedirectURIs, LogoUri: c.LogoURI,
		FetchedAt: ts(now), ExpiresAt: ts(now.Add(cimdTTL(maxAge))),
	})
	if err != nil {
		return Client{}, fmt.Errorf("grant: cache client metadata: %w", err)
	}
	return c, nil
}

// unknownApp names a registration that declares no name and whose redirects are not all https on one host (an app on
// the device, or several hosts).
const unknownApp = "Unknown app"

// Register stores an RFC 7591 registration under a fresh tpcl_ id. Refused metadata is ErrInvalidMetadata, a refused
// redirect URI ErrInvalidRedirectURI; neither stores anything. The name is self-declared: anyone can register any
// name. It is optional (RFC 7591 §2): without one, the client is named after its redirects' host when they all share
// one, else unknownApp (unnamed).
func (s *Store) Register(ctx context.Context, r Registration) (Client, error) {
	name := r.Name
	if blankName(name) && len(r.RedirectURIs) > 0 {
		name = unnamed(r.RedirectURIs)
	}
	c, err := checkMetadata(name, r.RedirectURIs, r.LogoURI)
	if err != nil {
		return Client{}, err
	}
	if c.ID, err = newToken(prefixClient); err != nil {
		return Client{}, err
	}
	c.Kind = KindDCR
	rowID, err := uuid.NewV7()
	if err != nil {
		return Client{}, fmt.Errorf("grant: client row id: %w", err)
	}
	err = s.q.CreateAssistantDCRClient(ctx, q.CreateAssistantDCRClientParams{
		ID: pgUUID(rowID), ClientID: c.ID, Name: c.Name, RedirectUris: c.RedirectURIs, LogoUri: c.LogoURI,
		CreatedAt: ts(s.now()),
	})
	if err != nil {
		return Client{}, fmt.Errorf("grant: register client: %w", err)
	}
	return c, nil
}

// MatchRedirect reports whether got is one of a client's registered redirect URIs: the same string, except that a
// loopback http redirect (RFC 8252 §7.3) matches on any port when its host, path and query are a registered one's.
// A redirect with a fragment never matches.
func MatchRedirect(registered []string, got string) bool {
	if got == "" || strings.Contains(got, "#") {
		return false
	}
	if slices.Contains(registered, got) {
		return true
	}
	g, ok := loopbackURL(got)
	if !ok {
		return false
	}
	for _, r := range registered {
		u, ok := loopbackURL(r)
		if ok && strings.EqualFold(u.Hostname(), g.Hostname()) && pathOf(u) == pathOf(g) && u.RawQuery == g.RawQuery &&
			u.ForceQuery == g.ForceQuery {
			return true
		}
	}
	return false
}

// IsLoopback reports whether redirect is a loopback http redirect (RFC 8252 §7.3: 127.0.0.1, [::1] or localhost),
// the one form MatchRedirect matches on any port.
func IsLoopback(redirect string) bool {
	_, ok := loopbackURL(redirect)
	return ok
}

// IsNative reports whether redirect hands the code to an app on the person's device (RFC 8252 §7): a loopback http
// redirect or a private-use URI scheme (cursor://…, com.example.app:/…). Any app on the device can claim either, so
// a native grant is one per approval, never replacing another; a grant is hosted only when its redirect is not native
// (spec §1.2).
func IsNative(redirect string) bool {
	if IsLoopback(redirect) {
		return true
	}
	u, err := url.Parse(redirect)
	return err == nil && privateUseScheme(u.Scheme)
}

// privateUseScheme reports whether scheme is a private-use URI scheme a redirect may use, an app's (RFC 8252 §7.1;
// a reverse domain name is recommended there but not required here, so cursor://, windsurf:// and zed:// connect):
// any scheme but http, https and the browser schemes (nonAppSchemes, and any scheme that begins with "http" or ends
// with "http" or "https").
func privateUseScheme(scheme string) bool {
	return scheme != "" && !slices.Contains(nonAppSchemes, scheme) &&
		!strings.HasPrefix(scheme, "http") && !strings.HasSuffix(scheme, "http") && !strings.HasSuffix(scheme, "https")
}

// loopbackURL parses redirect when it is a loopback http URL without user info.
func loopbackURL(redirect string) (*url.URL, bool) {
	u, err := url.Parse(redirect)
	if err != nil || u.Scheme != "http" || u.User != nil || u.Opaque != "" {
		return nil, false
	}
	switch strings.ToLower(u.Hostname()) {
	case "127.0.0.1", "::1", "localhost":
		return u, true
	}
	return nil, false
}

// pathOf is u's escaped path, an empty one being "/" (RFC 3986 §6.2.3).
func pathOf(u *url.URL) string {
	if p := u.EscapedPath(); p != "" {
		return p
	}
	return "/"
}

// parseDocument checks a fetched Client ID Metadata Document: a JSON object whose client_id is exactly its URL id,
// with a client_name and redirect_uris (and an optional logo_uri), checked as a registration's.
func parseDocument(id string, body []byte) (Client, error) {
	var doc struct {
		ClientID     string   `json:"client_id"`
		ClientName   string   `json:"client_name"`
		RedirectURIs []string `json:"redirect_uris"`
		LogoURI      string   `json:"logo_uri"`
	}
	if err := json.Unmarshal(body, &doc); err != nil {
		// The decoder's message is kept out: it can quote the document.
		return Client{}, fmt.Errorf("%w: the document is not a JSON object of client metadata", ErrInvalidMetadata)
	}
	if doc.ClientID != id {
		return Client{}, fmt.Errorf("%w: the document's client_id is not its URL", ErrInvalidMetadata)
	}
	c, err := checkMetadata(doc.ClientName, doc.RedirectURIs, doc.LogoURI)
	if err != nil {
		return Client{}, err
	}
	c.ID, c.Kind = id, KindCIMD
	return c, nil
}

// checkMetadata checks a client's metadata, a registration's or a document's: a name (checkName), 1 to
// maxRedirectURIs redirect URIs (checkRedirectURI). A logo that is not an https URL is dropped: it is decoration.
func checkMetadata(name string, redirects []string, logo string) (Client, error) {
	name, err := checkName(name)
	if err != nil {
		return Client{}, err
	}
	if len(redirects) == 0 || len(redirects) > maxRedirectURIs {
		return Client{}, fmt.Errorf("%w: redirect_uris must list 1 to %d URIs", ErrInvalidMetadata, maxRedirectURIs)
	}
	for _, r := range redirects {
		if err := checkRedirectURI(r); err != nil {
			return Client{}, err
		}
	}
	if u, err := url.Parse(logo); err != nil || len(logo) > maxURI || u.Scheme != "https" || u.Host == "" || u.User != nil {
		logo = ""
	}
	return Client{Name: name, RedirectURIs: slices.Clone(redirects), LogoURI: logo}, nil
}

// checkName returns a client's name trimmed, or ErrInvalidMetadata when it is empty, over maxClientName runes, or has
// a hiddenRune (so it cannot reorder, break or hide text on the consent page).
func checkName(name string) (string, error) {
	name = strings.TrimSpace(name)
	switch n := utf8.RuneCountInString(name); {
	case n == 0 || blankName(name):
		return "", fmt.Errorf("%w: client_name is required", ErrInvalidMetadata)
	case n > maxClientName:
		return "", fmt.Errorf("%w: client_name is over %d characters", ErrInvalidMetadata, maxClientName)
	case !utf8.ValidString(name) || strings.ContainsFunc(name, hiddenRune):
		return "", fmt.Errorf("%w: client_name has a control, format, separator, private-use or invisible character", ErrInvalidMetadata)
	}
	return name, nil
}

// blankName reports whether name draws as nothing: empty once spaces and the presentation selectors U+FE0E / U+FE0F
// (allowed in a name, but blank alone) are removed.
func blankName(name string) bool {
	return strings.TrimSpace(strings.NewReplacer("\ufe0e", "", "\ufe0f", "").Replace(name)) == ""
}

// hiddenRune is a character a name may not carry: a control (Cc) or format character (Cf: a bidi override, a
// zero-width joiner), a line or paragraph separator (Zl, Zp: U+2028, U+2029), a private-use one (Co: drawn as
// anything a font chooses), the braille blank (U+2800, a blank that is not a space) or any other default-ignorable
// code point (defaultIgnorable: variation selectors, the combining grapheme joiner, Hangul fillers — drawn as
// nothing). The two presentation selectors U+FE0E and U+FE0F are allowed: an emoji ("❤️ App") is an ordinary name and
// they hide nothing alone; the skeleton drops them.
func hiddenRune(r rune) bool {
	if r == '\ufe0e' || r == '\ufe0f' {
		return false
	}
	return unicode.IsControl(r) || unicode.In(r, unicode.Cf, unicode.Zl, unicode.Zp, unicode.Co) || r == brailleBlank ||
		defaultIgnorable(r)
}

// unnamed is the name of a registration that declares none: the host of its redirects when every one is https on
// that same host (a label the person can trust: the code goes only there), else unknownApp — several hosts, or any
// app on the device or a host checkName refuses. Labelling by the first redirect alone would let a client list
// "https://claude.ai/cb" first and authorize with another. The redirects themselves are checked after.
func unnamed(redirects []string) string {
	var first *url.URL
	for _, redirect := range redirects {
		u, err := url.Parse(redirect)
		if err != nil || u.Scheme != "https" || u.Host == "" || (first != nil && !strings.EqualFold(u.Host, first.Host)) {
			return unknownApp
		}
		if first == nil {
			first = u
		}
	}
	if first == nil {
		return unknownApp
	}
	host, err := checkName(strings.ToLower(first.Hostname()))
	if err != nil {
		return unknownApp
	}
	return host
}

// nonAppSchemes are the browser schemes, never a redirect's: those a browser runs or loads itself (the consent page
// sends the browser there), and those that open a browser at a web address (microsoft-edge:https://…), which would
// hand the code to a web site while the page says "an app on this computer". It is a denylist and cannot be complete
// (privateUseScheme also refuses any scheme that begins with "http" or ends with "http" or "https"): the real defence
// is that KnownOf marks a private-use scheme's redirect only by an app's own scheme, never by a self-declared name.
var nonAppSchemes = []string{
	// Run or loaded by the browser.
	"javascript", "vbscript", "data", "blob", "filesystem", "file", "about", "view-source",
	// Opening a browser at a web address.
	"microsoft-edge", "microsoft-edge-http", "microsoft-edge-https", "x-safari-http", "x-safari-https",
	"googlechrome", "googlechromes", "firefox", "firefox-focus", "opera-http", "opera-https", "brave", "intent",
	"x-web-search", "duckduckgo", "edge",
}

// checkRedirectURI checks one redirect URI (OAuth 2.1 §2.3.1, RFC 8252 §7): absolute, at most maxURI bytes, without
// a fragment or user info, and either https with an ASCII host (asciiHost), http on loopback, or a private-use scheme
// handing the code to an app (privateUseScheme: cursor://…, com.example.app:/…).
func checkRedirectURI(redirect string) error {
	refuse := func(why string) error { return fmt.Errorf("%w: %s", ErrInvalidRedirectURI, why) }
	if len(redirect) > maxURI {
		return refuse("over 2048 bytes")
	}
	u, err := url.Parse(redirect)
	switch {
	case err != nil || u.Scheme == "" || strings.ContainsRune(redirect, ' '):
		return refuse("not an absolute URI")
	case strings.Contains(redirect, "#"):
		return refuse("it has a fragment")
	case u.User != nil:
		return refuse("it has user info")
	}
	switch {
	case u.Scheme == "https":
		if u.Host == "" {
			return refuse("an https URI without a host")
		}
		if !asciiHost(u.Hostname()) {
			// The consent page shows this host: "сlaude.ai" with a Cyrillic "с" would read as Claude's (ruling R52).
			return refuse("a host that is not ASCII (an internationalised host comes in its punycode form, xn--…)")
		}
	case u.Scheme == "http":
		if !IsLoopback(redirect) {
			return refuse("http only on loopback (127.0.0.1, [::1], localhost)")
		}
	case !privateUseScheme(u.Scheme):
		return refuse("the " + u.Scheme + " scheme")
	}
	return nil
}

// asciiHost reports whether host (percent-decoded, as url.URL.Hostname gives it) is all ASCII: an internationalised
// domain name arrives in its ASCII form (punycode, xn--…), which never matches a known assistant's host.
func asciiHost(host string) bool {
	return !strings.ContainsFunc(host, func(r rune) bool { return r >= utf8.RuneSelf })
}

// checkClientIDURL checks a Client ID Metadata Document's URL before it is fetched: https, a host, a path other than
// "/" without dot segments, no fragment or user info, at most maxURI bytes.
func checkClientIDURL(id string) error {
	u, err := url.Parse(id)
	switch {
	case len(id) > maxURI:
		return errors.New("grant: client id over 2048 bytes")
	case err != nil || u.Scheme != "https" || u.Host == "" || u.Opaque != "":
		return errors.New("grant: client id is not an https URL")
	case u.User != nil || strings.Contains(id, "#"):
		return errors.New("grant: client id has user info or a fragment")
	case u.Path == "" || u.Path == "/":
		return errors.New("grant: client id has no path")
	}
	for seg := range strings.SplitSeq(u.Path, "/") {
		if seg == "." || seg == ".." {
			return errors.New("grant: client id has a dot segment")
		}
	}
	return nil
}

// cimdTTL is how long a fetched document is cached: its max-age, capped at cimdMaxTTL; cimdDefaultTTL without one
// (or with max-age=0, no-store, no-cache: a floor, so an authorization request never costs a fetch every time).
func cimdTTL(maxAge time.Duration) time.Duration {
	switch {
	case maxAge <= 0:
		return cimdDefaultTTL
	case maxAge > cimdMaxTTL:
		return cimdMaxTTL
	}
	return maxAge
}

func clientOf(r q.AssistantClient) Client {
	return Client{ID: r.ClientID, Name: r.Name, LogoURI: r.LogoUri, RedirectURIs: r.RedirectUris, Kind: ClientKind(r.Kind)}
}
