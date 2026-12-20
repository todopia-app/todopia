// Package link is a calendar given by its address (spec 2026-12-20 §4.4): an ICS file some service publishes
// (Outlook, a team's or a school's calendar). The address is the account's secret: whoever has it sees the
// calendar, so it never reaches a log or an error. It is fetched through platform/safehttp, which keeps a
// pasted address from reaching inside our own network.
package link

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
	"time"

	"github.com/google/uuid"

	"todopia/server/internal/calendars/ical"
	"todopia/server/internal/calendars/provider"
	"todopia/server/internal/planner/calendar"
	"todopia/server/internal/platform/safehttp"
)

const (
	// CalendarID is the provider's id of a link's one calendar.
	CalendarID = "link"

	timeout   = 15 * time.Second
	redirects = 3
	maxBody   = 10 << 20
	maxURL    = 4096
	userAgent = "todopia-calendar/1 (+https://todopia.app/help/calendars)"
)

// Why an address is no calendar. The fetch's own join the provider's errors.
var (
	// ErrNotLink: the text is no web address.
	ErrNotLink = errors.New("link: not a web address")
	// ErrNotHTTPS: the address is not https (or webcal, which is read as https).
	ErrNotHTTPS = errors.New("link: not https")
	// ErrWebPage: a web page answers (Outlook's HTML link in place of the ICS one, a sign-in form).
	ErrWebPage = fmt.Errorf("%w: a web page", provider.ErrRefused)
	// ErrNotCalendar: something else that is no calendar file.
	ErrNotCalendar = fmt.Errorf("%w: not a calendar file", provider.ErrRefused)
	// ErrTooLarge: the file is over 10 MB.
	ErrTooLarge = fmt.Errorf("%w: the file is too large", provider.ErrUnavailable)
)

// Normalize is the address to fetch for what a person pasted: trimmed, webcal:// as https://, its host in lower
// case, without a fragment.
func Normalize(raw string) (string, error) {
	raw = strings.TrimSpace(raw)
	u, err := url.Parse(raw)
	if err != nil || len(raw) > maxURL || u.Host == "" || u.Opaque != "" {
		return "", ErrNotLink
	}
	switch strings.ToLower(u.Scheme) {
	case "https", "webcal", "webcals":
	default:
		return "", ErrNotHTTPS
	}
	u.Scheme, u.Host, u.Fragment, u.RawFragment = "https", strings.ToLower(u.Host), "", ""
	return u.String(), nil
}

// Subject names a normalized address without showing it: the same link is the same account.
func Subject(address string) string {
	h := sha256.Sum256([]byte(address))
	return hex.EncodeToString(h[:])
}

// Provider reads calendar links. Use it by pointer.
type Provider struct{ http *http.Client }

var _ provider.Provider = (*Provider)(nil)

// New reads links through client; nil is the guarded one production uses.
func New(client *http.Client) *Provider {
	if client == nil {
		client = safehttp.Client(safehttp.Options{Timeout: timeout, Redirects: redirects})
	}
	return &Provider{http: client}
}

// Open is a session of a link: secret is its normalized address.
func (p *Provider) Open(_ uuid.UUID, secret []byte) provider.Session {
	return &session{p: p, address: string(secret)}
}

// Read fetches and reads an address, for a connect. zone is the person's.
func (p *Provider) Read(ctx context.Context, address, zone string) (ical.File, error) {
	body, _, err := p.fetch(ctx, address, cursor{})
	if err != nil {
		return ical.File{}, err
	}
	return parse(body, zone)
}

type session struct {
	p       *Provider
	address string
}

// cursor is what the last read left: the server's validators and the body's hash, for a server without them. Zone is
// the person's zone it was read in, Link names the address: another one reads the file anew.
type cursor struct {
	Link     string `json:"l,omitempty"`
	ETag     string `json:"e,omitempty"`
	Modified string `json:"m,omitempty"`
	Hash     string `json:"h,omitempty"`
	Zone     string `json:"z,omitempty"`
}

// Events is the whole file when it changed since the cursor, nothing when it did not.
func (s *session) Events(ctx context.Context, r provider.EventsRequest) (provider.EventsPage, error) {
	zone := r.Zone
	if zone == "" {
		zone = r.OwnerZone
	}
	var last cursor
	if r.Cursor != "" && json.Unmarshal([]byte(r.Cursor), &last) != nil || last.Zone != zone || last.Link != Subject(s.address)[:16] {
		last = cursor{}
	}
	same := provider.EventsPage{Cursor: r.Cursor}
	body, next, err := s.p.fetch(ctx, s.address, last)
	if err != nil {
		return provider.EventsPage{}, err
	}
	if body == nil {
		return same, nil
	}
	f, err := parse(body, zone)
	if err != nil {
		return provider.EventsPage{}, err
	}
	next.Zone, next.Link = zone, Subject(s.address)[:16]
	c, err := json.Marshal(next)
	if err != nil {
		return provider.EventsPage{}, err
	}
	if next.Hash == last.Hash {
		return provider.EventsPage{Cursor: string(c)}, nil
	}
	return provider.EventsPage{Items: f.Events, Full: true, Access: Access(f), Cursor: string(c)}, nil
}

// Access is what a published file shows: the events, or only when the person is busy.
func Access(f ical.File) string {
	if f.BusyOnly {
		return calendar.AccessFreeBusy
	}
	return calendar.AccessReader
}

func parse(body []byte, zone string) (ical.File, error) {
	f, err := ical.Parse(body, ical.Options{Zone: zone})
	switch {
	case errors.Is(err, ical.ErrNotCalendar):
		if webPage(body) {
			return f, ErrWebPage
		}
		return f, ErrNotCalendar
	case err != nil: // cut short on the way
		return f, fmt.Errorf("%w: the file is cut short", provider.ErrUnavailable)
	}
	return f, nil
}

func webPage(body []byte) bool {
	head := strings.ToLower(string(body[:min(len(body), 1024)]))
	return strings.Contains(head, "<!doctype html") || strings.Contains(head, "<html")
}

// fetch gets the file; a nil body is one that has not changed since last. Errors never name the address.
func (p *Provider) fetch(ctx context.Context, address string, last cursor) ([]byte, cursor, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, address, nil)
	if err != nil {
		return nil, cursor{}, ErrNotLink
	}
	req.Header.Set("Accept", "text/calendar, */*;q=0.1")
	req.Header.Set("User-Agent", userAgent)
	if last.ETag != "" {
		req.Header.Set("If-None-Match", last.ETag)
	}
	if last.Modified != "" {
		req.Header.Set("If-Modified-Since", last.Modified)
	}
	resp, err := p.http.Do(req)
	if err != nil { // its text holds the address
		return nil, cursor{}, fmt.Errorf("%w: calendar link: transport", provider.ErrUnavailable)
	}
	defer func() { _ = resp.Body.Close() }()
	switch s := resp.StatusCode; {
	case s == http.StatusOK:
	case s == http.StatusNotModified && (last.ETag != "" || last.Modified != ""):
		return nil, last, nil
	case s == http.StatusTooManyRequests:
		return nil, cursor{}, provider.ErrRateLimited
	case s/100 == 4:
		return nil, cursor{}, fmt.Errorf("%w: calendar link: status %d", provider.ErrRefused, s)
	default:
		return nil, cursor{}, fmt.Errorf("%w: calendar link: status %d", provider.ErrUnavailable, s)
	}
	body, err := io.ReadAll(io.LimitReader(resp.Body, maxBody+1))
	if err != nil {
		return nil, cursor{}, fmt.Errorf("%w: calendar link: reading the answer", provider.ErrUnavailable)
	}
	if len(body) > maxBody {
		return nil, cursor{}, ErrTooLarge
	}
	h := sha256.Sum256(body)
	if body == nil {
		body = []byte{}
	}
	return body, cursor{ETag: resp.Header.Get("ETag"), Modified: resp.Header.Get("Last-Modified"), Hash: hex.EncodeToString(h[:])}, nil
}
