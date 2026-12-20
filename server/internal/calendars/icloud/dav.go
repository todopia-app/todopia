package icloud

import (
	"bytes"
	"context"
	"encoding/xml"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"

	"todopia/server/internal/calendars/provider"
)

// The little of WebDAV and CalDAV this package speaks: PROPFIND and REPORT, their multistatus answers.

const (
	spaces    = `xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav" xmlns:cs="http://calendarserver.org/ns/" xmlns:i="http://apple.com/ns/ical/"`
	maxBody   = 32 << 20
	redirects = 3
	userAgent = "todopia-calendar/1 (+https://todopia.app/help/calendars)"
)

// errTokenGone: Apple no longer knows the sync token; read the calendar whole.
var errTokenGone = errors.New("icloud: sync token gone")

type multistatus struct {
	XMLName   xml.Name   `xml:"DAV: multistatus"`
	Responses []response `xml:"DAV: response"`
	SyncToken string     `xml:"DAV: sync-token"`
}

type response struct {
	Href     string `xml:"DAV: href"`
	Status   string `xml:"DAV: status"`
	Propstat []struct {
		Status string `xml:"DAV: status"`
		Prop   props  `xml:"DAV: prop"`
	} `xml:"DAV: propstat"`
}

type props struct {
	Name      string `xml:"DAV: displayname"`
	SyncToken string `xml:"DAV: sync-token"`
	Principal struct {
		Href string `xml:"DAV: href"`
	} `xml:"DAV: current-user-principal"`
	Type struct {
		Calendar *struct{} `xml:"urn:ietf:params:xml:ns:caldav calendar"`
		Shared   *struct{} `xml:"http://calendarserver.org/ns/ shared"`
	} `xml:"DAV: resourcetype"`
	Privileges []struct {
		Write *struct{} `xml:"DAV: write"`
		All   *struct{} `xml:"DAV: all"`
	} `xml:"DAV: current-user-privilege-set>privilege"`
	Home struct {
		Href string `xml:"DAV: href"`
	} `xml:"urn:ietf:params:xml:ns:caldav calendar-home-set"`
	Addresses struct {
		Hrefs []string `xml:"DAV: href"`
	} `xml:"urn:ietf:params:xml:ns:caldav calendar-user-address-set"`
	Components []struct {
		Name string `xml:"name,attr"`
	} `xml:"urn:ietf:params:xml:ns:caldav supported-calendar-component-set>comp"`
	Timezone string `xml:"urn:ietf:params:xml:ns:caldav calendar-timezone"`
	Data     string `xml:"urn:ietf:params:xml:ns:caldav calendar-data"`
	Color    string `xml:"http://apple.com/ns/ical/ calendar-color"`
}

// events reports whether a collection holds events; one that does not say holds everything.
func (p props) events() bool {
	for _, c := range p.Components {
		if strings.EqualFold(c.Name, "VEVENT") {
			return true
		}
	}
	return len(p.Components) == 0
}

func (p props) writable() bool {
	for _, x := range p.Privileges {
		if x.Write != nil || x.All != nil {
			return true
		}
	}
	return false
}

// ok are the properties the answer has (status 200).
func (r response) ok() []props {
	var out []props
	for _, p := range r.Propstat {
		if p.Status == "" || strings.Contains(p.Status, " 200") {
			out = append(out, p.Prop)
		}
	}
	return out
}

// failed reports whether the server could not answer for the resource or a property of it (a property it does not have is
// an ordinary 404).
func (r response) failed() bool {
	bad := func(status string) bool {
		return status != "" && !strings.Contains(status, " 200") && !strings.Contains(status, " 404")
	}
	if bad(r.Status) {
		return true
	}
	for _, p := range r.Propstat {
		if strings.Contains(p.Status, " 5") {
			return true
		}
	}
	return false
}

// first is the first non-empty value of a property across the answer.
func (m multistatus) first(get func(props) string) string {
	for _, r := range m.Responses {
		for _, p := range r.ok() {
			if v := strings.TrimSpace(get(p)); v != "" {
				return v
			}
		}
	}
	return ""
}

func escape(s string) string {
	var b bytes.Buffer
	_ = xml.EscapeText(&b, []byte(s))
	return b.String()
}

func (s *session) propfind(ctx context.Context, to, depth, prop string) (multistatus, error) {
	return s.request(ctx, "PROPFIND", to, depth, `<d:propfind `+spaces+`><d:prop>`+prop+`</d:prop></d:propfind>`)
}

func (s *session) report(ctx context.Context, to, depth, body string) (multistatus, error) {
	return s.request(ctx, "REPORT", to, depth, body)
}

// request sends one request, following redirects to Apple's hosts only. Errors name the method and the status, never
// the address (it holds the account's number) or the account.
func (s *session) request(ctx context.Context, method, to, depth, body string) (multistatus, error) {
	u, err := url.Parse(to)
	if err != nil {
		return multistatus{}, fmt.Errorf("%w: icloud: %s: no address", provider.ErrUnavailable, method)
	}
	for hop := 0; ; hop++ {
		if !ours(u) || hop > redirects {
			return multistatus{}, fmt.Errorf("%w: icloud: %s: a redirect outside iCloud", provider.ErrUnavailable, method)
		}
		req, err := http.NewRequestWithContext(ctx, method, u.String(), strings.NewReader(`<?xml version="1.0" encoding="utf-8"?>`+body))
		if err != nil {
			return multistatus{}, fmt.Errorf("%w: icloud: %s: no request", provider.ErrUnavailable, method)
		}
		req.SetBasicAuth(s.secret.User, s.secret.Password)
		req.Header.Set("Content-Type", "application/xml; charset=utf-8")
		req.Header.Set("Depth", depth)
		req.Header.Set("User-Agent", userAgent)
		s.p.calls.Add(1)
		status, location, answer, err := s.do(req)
		if err != nil {
			return multistatus{}, fmt.Errorf("%w: icloud: %s: transport", provider.ErrUnavailable, method)
		}
		switch {
		case status/100 == 3 && location != "":
			next, err := url.Parse(location)
			if err != nil {
				return multistatus{}, fmt.Errorf("%w: icloud: %s: a broken redirect", provider.ErrUnavailable, method)
			}
			u = u.ResolveReference(next)
			continue
		case status == http.StatusMultiStatus:
			var m multistatus
			if err := xml.Unmarshal(answer, &m); err != nil {
				return multistatus{}, fmt.Errorf("%w: icloud: %s: an unreadable answer", provider.ErrUnavailable, method)
			}
			return m, nil
		case status == http.StatusUnauthorized:
			return multistatus{}, provider.ErrInvalidGrant
		case status == http.StatusTooManyRequests:
			return multistatus{}, provider.ErrRateLimited
		case status == http.StatusNotFound:
			return multistatus{}, provider.ErrNotFound
		case status/100 == 4: // a sync token Apple forgot is a 403, 409 or 410 (RFC 6578 §3.2)
			return multistatus{}, fmt.Errorf("%w: icloud: %s: status %d", provider.ErrRefused, method, status)
		default:
			return multistatus{}, fmt.Errorf("%w: icloud: %s: status %d", provider.ErrUnavailable, method, status)
		}
	}
}

func (s *session) do(req *http.Request) (status int, location string, body []byte, err error) {
	resp, err := s.p.http.Do(req)
	if err != nil {
		return 0, "", nil, err
	}
	defer func() { _ = resp.Body.Close() }()
	body, err = io.ReadAll(io.LimitReader(resp.Body, maxBody))
	return resp.StatusCode, resp.Header.Get("Location"), body, err
}
