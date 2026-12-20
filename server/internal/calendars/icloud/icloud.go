// Package icloud is iCloud Calendar over CalDAV (RFC 4791) with an app-specific password (spec 2026-12-20
// §4.5, ADR 0084). Apple has no calendar API of its own for other apps, so only the standards are used. The
// password opens more than calendars: it is sent to icloud.com's hosts alone, and this package asks them for
// calendars only.
package icloud

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"regexp"
	"strings"
	"sync/atomic"
	"time"

	"github.com/google/uuid"

	"todopia/server/internal/calendars/ical"
	"todopia/server/internal/calendars/model"
	"todopia/server/internal/calendars/provider"
	"todopia/server/internal/calendars/text"
	"todopia/server/internal/planner/calendar"
)

const (
	// root is where every account's discovery starts; Apple names the account's own host from there.
	root = "https://caldav.icloud.com/"

	timeout = 30 * time.Second
	// batch is how many events one multiget asks for; rounds how many truncated answers in a row one sync follows.
	batch  = 50
	rounds = 50
)

// ErrNotAppPassword: the text is no app-specific password (xxxx-xxxx-xxxx-xxxx); it is never sent anywhere.
var ErrNotAppPassword = errors.New("icloud: not an app-specific password")

var appPassword = regexp.MustCompile(`^[a-z]{4}-[a-z]{4}-[a-z]{4}-[a-z]{4}$`)

// NormalizePassword is an app-specific password as Apple shows it: four groups of four letters. Anything else,
// a person's main password above all, is refused.
func NormalizePassword(s string) (string, error) {
	s = strings.ToLower(strings.TrimSpace(s))
	if len(s) == 16 && !strings.Contains(s, "-") {
		s = s[:4] + "-" + s[4:8] + "-" + s[8:12] + "-" + s[12:]
	}
	if !appPassword.MatchString(s) {
		return "", ErrNotAppPassword
	}
	return s, nil
}

// Secret is what is sealed for an account: how to sign in, and where its calendars are (found once, at the
// connect).
type Secret struct {
	User     string `json:"u"`
	Password string `json:"p"`
	// Home is the URL of the account's calendar collections, Addresses the person's own, whose answers to
	// invitations count.
	Home      string   `json:"h"`
	Addresses []string `json:"a,omitempty"`
}

// Provider reads iCloud accounts. Use it by pointer.
type Provider struct {
	http  *http.Client
	calls atomic.Int64
}

var (
	_ provider.Provider = (*Provider)(nil)
	_ provider.Counter  = (*Provider)(nil)
	_ provider.Lister   = (*session)(nil)
)

// New reads accounts through transport; nil is the network.
func New(transport http.RoundTripper) *Provider {
	return &Provider{http: &http.Client{Timeout: timeout, Transport: transport,
		// Followed by hand (request): Go would turn a PROPFIND into a GET and could carry the password elsewhere.
		CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}}
}

// Calls counts the requests sent to Apple.
func (p *Provider) Calls() int64 { return p.calls.Load() }

// ours reports whether the password may go to u: Apple's hosts, over https.
func ours(u *url.URL) bool {
	host := strings.ToLower(u.Hostname())
	return u.Scheme == "https" && (host == "icloud.com" || strings.HasSuffix(host, ".icloud.com"))
}

// Discover signs in and finds where the account's calendars are: its secret, complete, and the account's id at
// Apple (the same for every email address of it).
func (p *Provider) Discover(ctx context.Context, email, password string) (Secret, string, error) {
	s := &session{p: p, secret: Secret{User: email, Password: password}}
	m, err := s.propfind(ctx, root, "0", "<d:current-user-principal/>")
	if err != nil {
		return Secret{}, "", err
	}
	base, err := url.Parse(root)
	if err != nil {
		return Secret{}, "", err
	}
	u, err := resolve(base, m.first(func(x props) string { return x.Principal.Href }))
	if err != nil {
		return Secret{}, "", err
	}
	me, err := s.propfind(ctx, u.String(), "0", "<c:calendar-home-set/><c:calendar-user-address-set/>")
	if err != nil {
		return Secret{}, "", err
	}
	home, err := resolve(u, me.first(func(x props) string { return x.Home.Href }))
	if err != nil {
		return Secret{}, "", err
	}
	s.secret.Home = home.String()
	s.secret.Addresses = []string{email}
	for _, r := range me.Responses {
		for _, x := range r.ok() {
			for _, a := range x.Addresses.Hrefs {
				if strings.HasPrefix(strings.ToLower(a), "mailto:") {
					s.secret.Addresses = append(s.secret.Addresses, a[len("mailto:"):])
				}
			}
		}
	}
	return s.secret, u.Path, nil
}

// resolve is the URL an answer names, refused unless it is Apple's.
func resolve(from *url.URL, href string) (*url.URL, error) {
	u, err := url.Parse(strings.TrimSpace(href))
	if err != nil || href == "" {
		return nil, fmt.Errorf("%w: icloud: an answer without an address", provider.ErrUnavailable)
	}
	u = from.ResolveReference(u)
	if !ours(u) {
		return nil, fmt.Errorf("%w: icloud: an address outside iCloud", provider.ErrUnavailable)
	}
	return u, nil
}

// Open is a session of account with its sealed Secret (JSON).
func (p *Provider) Open(_ uuid.UUID, secret []byte) provider.Session {
	s := &session{p: p}
	s.bad = json.Unmarshal(secret, &s.secret) != nil
	return s
}

type session struct {
	p      *Provider
	secret Secret
	bad    bool
}

// home is the URL of the account's calendars.
func (s *session) home() (*url.URL, error) {
	u, err := url.Parse(s.secret.Home)
	if s.bad || err != nil || !ours(u) {
		return nil, fmt.Errorf("%w: icloud: the account has no calendar home", provider.ErrInvalidGrant)
	}
	return u, nil
}

// Calendars is the account's calendars that hold events. The ones others share with the person start hidden; a
// calendar's id is its path.
func (s *session) Calendars(ctx context.Context) ([]model.Calendar, error) {
	home, err := s.home()
	if err != nil {
		return nil, err
	}
	m, err := s.propfind(ctx, home.String(), "1", "<d:displayname/><d:resourcetype/><d:current-user-privilege-set/>"+
		"<c:supported-calendar-component-set/><c:calendar-timezone/><i:calendar-color/>")
	if err != nil {
		return nil, err
	}
	out := []model.Calendar{}
	for _, r := range m.Responses {
		u, err := resolve(home, r.Href)
		if err != nil {
			continue
		}
		if r.failed() { // a calendar Apple could not describe now is not one that is gone
			return nil, fmt.Errorf("%w: icloud: a partial answer", provider.ErrUnavailable)
		}
		for _, x := range r.ok() {
			if x.Type.Calendar == nil || !x.events() {
				continue
			}
			c := model.Calendar{ProviderID: u.Path, Name: text.Name(x.Name), Color: hueOf(x.Color),
				Zone: ical.ZoneOf([]byte(x.Timezone)), Selected: x.Type.Shared == nil, Access: calendar.AccessOwner}
			if c.Name == "" {
				c.Name = "Calendar"
			}
			if x.Type.Shared != nil {
				c.Access = calendar.AccessReader
				if x.writable() {
					c.Access = calendar.AccessWriter
				}
			}
			out = append(out, c)
		}
	}
	return out, nil
}

// hueOf is the list hue of a calendar's colour ("#rrggbbaa"): Apple's own red leans to pink by its angle, yet Calendar
// shows it, and names it, red.
func hueOf(color string) string {
	color = strings.TrimSpace(color)
	if strings.HasPrefix(strings.ToUpper(color), "#FF2968") {
		return "red"
	}
	return text.Hue(color)
}

// Events reads a calendar: what changed since the cursor (a WebDAV sync token), or, without one or when Apple no
// longer knows it, every event that ends after Since.
func (s *session) Events(ctx context.Context, r provider.EventsRequest) (provider.EventsPage, error) {
	home, err := s.home()
	if err != nil {
		return provider.EventsPage{}, err
	}
	u, err := resolve(home, (&url.URL{Path: r.CalendarID}).String())
	if err != nil {
		return provider.EventsPage{}, err
	}
	o := ical.Options{Zone: r.Zone, Self: s.secret.Addresses}
	if o.Zone == "" {
		o.Zone = r.OwnerZone
	}
	if r.Cursor != "" {
		page, err := s.changes(ctx, u, r.Cursor, o)
		if !errors.Is(err, errTokenGone) {
			return page, err
		}
	}
	return s.everything(ctx, u, r.Since, o)
}

// everything reads the calendar whole from since on. The token comes first: what changes while the events are read
// is read again by the next sync, never lost.
func (s *session) everything(ctx context.Context, u *url.URL, since time.Time, o ical.Options) (provider.EventsPage, error) {
	m, err := s.propfind(ctx, u.String(), "0", "<d:sync-token/>")
	if err != nil {
		return provider.EventsPage{}, err
	}
	page := provider.EventsPage{Full: true, Cursor: m.first(func(x props) string { return x.SyncToken })}
	span := ""
	if !since.IsZero() {
		span = `<c:time-range start="` + since.UTC().Format("20060102T150405Z") + `"/>`
	}
	m, err = s.report(ctx, u.String(), "1", `<c:calendar-query `+spaces+`><d:prop><d:getetag/><c:calendar-data/></d:prop>`+
		`<c:filter><c:comp-filter name="VCALENDAR"><c:comp-filter name="VEVENT">`+span+`</c:comp-filter></c:comp-filter></c:filter></c:calendar-query>`)
	if err != nil {
		return provider.EventsPage{}, err
	}
	if err := s.read(&page, u, m, o, nil); err != nil {
		return provider.EventsPage{}, err
	}
	return page, nil
}

// changes reads what changed since token: the items' addresses first, then the changed ones' data.
func (s *session) changes(ctx context.Context, u *url.URL, token string, o ical.Options) (provider.EventsPage, error) {
	page := provider.EventsPage{Cursor: token}
	var changed []string
	for range rounds {
		m, err := s.report(ctx, u.String(), "0", `<d:sync-collection `+spaces+`><d:sync-token>`+escape(page.Cursor)+`</d:sync-token>`+
			`<d:sync-level>1</d:sync-level><d:prop><d:getetag/></d:prop></d:sync-collection>`)
		if errors.Is(err, provider.ErrRefused) {
			return page, errTokenGone
		}
		if err != nil {
			return page, err
		}
		more := false
		for _, r := range m.Responses {
			item, err := resolve(u, r.Href)
			switch {
			case err != nil:
			case strings.TrimSuffix(item.Path, "/") == strings.TrimSuffix(u.Path, "/"):
				more = more || strings.Contains(r.Status, " 507") // cut: go on from the new token
			case strings.Contains(r.Status, " 404"):
				page.Replaced = append(page.Replaced, item.Path)
			case r.failed():
				return page, fmt.Errorf("%w: icloud: a partial answer", provider.ErrUnavailable)
			default:
				changed = append(changed, item.Path)
			}
		}
		if m.SyncToken != "" {
			page.Cursor = m.SyncToken
		}
		if !more {
			break
		}
	}
	for len(changed) > 0 {
		n := min(batch, len(changed))
		var hrefs strings.Builder
		for _, path := range changed[:n] {
			hrefs.WriteString("<d:href>" + escape((&url.URL{Path: path}).EscapedPath()) + "</d:href>")
		}
		want := changed[:n]
		changed = changed[n:]
		m, err := s.report(ctx, u.String(), "1", `<c:calendar-multiget `+spaces+`><d:prop><d:getetag/><c:calendar-data/></d:prop>`+hrefs.String()+`</c:calendar-multiget>`)
		if err != nil {
			return page, err
		}
		if err := s.read(&page, u, m, o, want); err != nil {
			return page, err
		}
	}
	return page, nil
}

// read adds an answer's calendar data to the page: each item replaces what is stored of it, one gone meanwhile (an
// explicit 404) included. Anything else that is not the item's data, and an item asked for (want) but not answered,
// fails the page: what Apple could not give now must never read as deleted. An item whose data cannot be read keeps
// what is stored; one that is no event (a reminder) leaves nothing.
func (s *session) read(page *provider.EventsPage, u *url.URL, m multistatus, o ical.Options, want []string) error {
	partial := fmt.Errorf("%w: icloud: a partial answer", provider.ErrUnavailable)
	answered := map[string]bool{}
	for _, r := range m.Responses {
		item, err := resolve(u, r.Href)
		if err != nil {
			return partial
		}
		answered[item.Path] = true
		if strings.Contains(r.Status, " 404") {
			page.Replaced = append(page.Replaced, item.Path)
			continue
		}
		data := ""
		for _, x := range r.ok() {
			data += x.Data
		}
		if data == "" {
			return partial
		}
		f, err := ical.Parse([]byte(data), o)
		if err != nil {
			continue
		}
		if !page.Full {
			page.Replaced = append(page.Replaced, item.Path)
		}
		for _, e := range f.Events {
			e.Item = item.Path
			page.Items = append(page.Items, e)
		}
	}
	for _, path := range want {
		if !answered[path] {
			return partial
		}
	}
	return nil
}
