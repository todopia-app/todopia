// Package icloudtest is a fake iCloud CalDAV service, for tests only: discovery on one host, the account's
// calendars on another, sync tokens, items with a series and its exceptions.
package icloudtest

import (
	"encoding/xml"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"sync"
	"testing"

	"todopia/server/internal/platform/safehttp"
)

// The one account of the fake.
const (
	User     = "ada.icloud@example.com"
	Password = "abcd-efgh-ijkl-mnop"
	// Root is where discovery starts, Partition the host it names for the account.
	Root      = "caldav.icloud.com"
	Partition = "p42-caldav.icloud.com"
	home      = "/4242/calendars/"
)

// Server is the fake.
type Server struct {
	srv *httptest.Server
	mu  sync.Mutex
	// HomeHost is the host discovery answers for the calendars (Partition).
	HomeHost string
	revoked  bool
	minToken int
	version  int
	page     int
	cals     map[string]*cal
	requests []string
	// Broken items answer 503 inside a 207, Omitted ones are left out of a multiget, BrokenCalendar's description fails.
	Broken, Omitted map[string]bool
	BrokenCalendar  string
}

type cal struct {
	name, color string
	shared      bool
	todo        bool
	items       map[string]*item
}

type item struct {
	data    string
	version int
	gone    bool
}

// New starts the fake; it stops with the test.
func New(t testing.TB) *Server {
	t.Helper()
	s := &Server{HomeHost: Partition, cals: map[string]*cal{}}
	s.srv = httptest.NewServer(http.HandlerFunc(s.serve))
	t.Cleanup(s.srv.Close)
	return s
}

// Transport sends iCloud's requests here.
func (s *Server) Transport() http.RoundTripper { return safehttp.FakeHost(s.srv.URL) }

// AddCalendar adds a calendar; shared is one somebody shares with the account.
func (s *Server) AddCalendar(id, name, color string, shared bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.cals[id] = &cal{name: name, color: color, shared: shared, items: map[string]*item{}}
}

// AddReminders adds a list of reminders: a collection without events.
func (s *Server) AddReminders(id string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.cals[id] = &cal{name: "Reminders", todo: true, items: map[string]*item{}}
}

// RemoveCalendar removes a calendar.
func (s *Server) RemoveCalendar(id string) { s.mu.Lock(); delete(s.cals, id); s.mu.Unlock() }

// Put writes an item of a calendar: the VEVENT blocks of one UID.
func (s *Server) Put(calendar, id string, events ...string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.version++
	s.cals[calendar].items[id] = &item{version: s.version, data: "BEGIN:VCALENDAR\r\nVERSION:2.0\r\n" + strings.Join(events, "") + "END:VCALENDAR\r\n"}
}

// Delete deletes an item.
func (s *Server) Delete(calendar, id string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.version++
	s.cals[calendar].items[id] = &item{version: s.version, gone: true}
}

// Revoke makes the password wrong; ForgetTokens the sync tokens given so far unknown; PageLimit cuts a sync answer
// after n items (507), 0 never.
func (s *Server) Revoke()         { s.mu.Lock(); s.revoked = true; s.mu.Unlock() }
func (s *Server) ForgetTokens()   { s.mu.Lock(); s.version++; s.minToken = s.version; s.mu.Unlock() }
func (s *Server) PageLimit(n int) { s.mu.Lock(); s.page = n; s.mu.Unlock() }

// Requests are the requests so far, as "METHOD host path".
func (s *Server) Requests() []string {
	s.mu.Lock()
	defer s.mu.Unlock()
	return append([]string(nil), s.requests...)
}

var tokenIn = regexp.MustCompile(`<d:sync-token>token-(\d+)</d:sync-token>`)
var hrefIn = regexp.MustCompile(`<d:href>([^<]+)</d:href>`)

func esc(s string) string {
	var b strings.Builder
	_ = xml.EscapeText(&b, []byte(s))
	return b.String()
}

func response(href, prop string) string {
	return `<response><href>` + href + `</href><propstat><prop>` + prop + `</prop><status>HTTP/1.1 200 OK</status></propstat></response>`
}

func (s *Server) serve(w http.ResponseWriter, r *http.Request) {
	s.mu.Lock()
	defer s.mu.Unlock()
	host := r.Header.Get("X-Forwarded-Host")
	s.requests = append(s.requests, r.Method+" "+host+" "+r.URL.Path)
	user, pass, _ := r.BasicAuth()
	if s.revoked || user != User || pass != Password {
		w.WriteHeader(http.StatusUnauthorized)
		return
	}
	body, _ := io.ReadAll(r.Body)
	answer := func(inner string) {
		w.Header().Set("Content-Type", "application/xml")
		w.WriteHeader(http.StatusMultiStatus)
		_, _ = io.WriteString(w, `<?xml version="1.0" encoding="UTF-8"?><multistatus xmlns="DAV:" xmlns:C="urn:ietf:params:xml:ns:caldav" xmlns:A="http://apple.com/ns/ical/" xmlns:CS="http://calendarserver.org/ns/">`+inner+`</multistatus>`)
	}
	switch path := r.URL.Path; {
	case r.Method == "PROPFIND" && path == "/" && host == Root:
		answer(response("/", `<current-user-principal><href>/4242/principal/</href></current-user-principal>`))
	case r.Method == "PROPFIND" && path == "/4242/principal/":
		answer(response(path, `<C:calendar-home-set><href>https://`+s.HomeHost+`:443`+home+`</href></C:calendar-home-set>`+
			`<C:calendar-user-address-set><href>mailto:ada@example.com</href><href>/4242/principal/</href></C:calendar-user-address-set>`))
	case host != Partition+":443":
		w.WriteHeader(http.StatusNotFound)
	case r.Method == "PROPFIND" && path == home:
		out := response(home, `<resourcetype><collection/></resourcetype>`)
		ids := make([]string, 0, len(s.cals))
		for id := range s.cals {
			ids = append(ids, id)
		}
		sort.Strings(ids)
		for _, id := range ids {
			c := s.cals[id]
			if s.BrokenCalendar == id {
				out += `<response><href>` + home + id + `/</href><propstat><prop><resourcetype/></prop><status>HTTP/1.1 500 Internal Server Error</status></propstat></response>`
				continue
			}
			comp, shared := "VEVENT", ""
			if c.todo {
				comp = "VTODO"
			}
			if c.shared {
				shared = "<CS:shared/>"
			}
			out += response(home+id+"/", `<displayname>`+esc(c.name)+`</displayname><resourcetype><collection/><C:calendar/>`+shared+`</resourcetype>`+
				`<current-user-privilege-set><privilege><read/></privilege></current-user-privilege-set>`+
				`<C:supported-calendar-component-set><C:comp name="`+comp+`"/></C:supported-calendar-component-set><A:calendar-color>`+c.color+`</A:calendar-color>`)
		}
		answer(out)
	default:
		c, ok := s.cals[strings.Trim(strings.TrimPrefix(path, home), "/")]
		if !ok {
			w.WriteHeader(http.StatusNotFound)
			return
		}
		s.collection(w, r, path, string(body), c, answer)
	}
}

func (s *Server) collection(w http.ResponseWriter, r *http.Request, path, body string, c *cal, answer func(string)) {
	ids := make([]string, 0, len(c.items))
	for id := range c.items {
		ids = append(ids, id)
	}
	sort.Slice(ids, func(i, j int) bool { return c.items[ids[i]].version < c.items[ids[j]].version })
	href := func(id string) string { return path + id + ".ics" }
	data := func(id string) string {
		it := c.items[id]
		if s.Broken[id] {
			return `<response><href>` + href(id) + `</href><status>HTTP/1.1 503 Service Unavailable</status></response>`
		}
		return response(href(id), `<getetag>"`+strconv.Itoa(it.version)+`"</getetag><C:calendar-data>`+esc(it.data)+`</C:calendar-data>`)
	}
	switch {
	case r.Method == "PROPFIND":
		answer(response(path, fmt.Sprintf(`<sync-token>token-%d</sync-token>`, s.version)))
	case strings.Contains(body, "calendar-query"):
		out := ""
		for _, id := range ids {
			if !c.items[id].gone {
				out += data(id)
			}
		}
		answer(out)
	case strings.Contains(body, "calendar-multiget"):
		out := ""
		for _, m := range hrefIn.FindAllStringSubmatch(body, -1) {
			id := strings.TrimSuffix(strings.TrimPrefix(m[1], path), ".ics")
			if s.Omitted[id] {
				continue
			}
			if it, ok := c.items[id]; ok && !it.gone {
				out += data(id)
			} else {
				out += `<response><href>` + m[1] + `</href><status>HTTP/1.1 404 Not Found</status></response>`
			}
		}
		answer(out)
	case strings.Contains(body, "sync-collection"):
		m := tokenIn.FindStringSubmatch(body)
		since := 0
		if m != nil {
			since, _ = strconv.Atoi(m[1])
		}
		if m == nil || since < s.minToken {
			w.WriteHeader(http.StatusForbidden)
			return
		}
		out, n, token := "", 0, s.version
		for _, id := range ids {
			it := c.items[id]
			if it.version <= since {
				continue
			}
			if s.page > 0 && n == s.page {
				out += `<response><href>` + path + `</href><status>HTTP/1.1 507 Insufficient Storage</status></response>`
				break
			}
			n++
			if s.page > 0 {
				token = it.version
			}
			if it.gone {
				out += `<response><href>` + href(id) + `</href><status>HTTP/1.1 404 Not Found</status></response>`
			} else {
				out += response(href(id), `<getetag>"`+strconv.Itoa(it.version)+`"</getetag>`)
			}
		}
		answer(out + fmt.Sprintf(`<sync-token>token-%d</sync-token>`, token))
	default:
		w.WriteHeader(http.StatusBadRequest)
	}
}
