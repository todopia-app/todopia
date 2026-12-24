// Package statsapi is the browser's one analytics endpoint, POST /api/e (funnel analytics spec
// §5.2), and the short links GET /try/<code>, /lifetime/<code> (§5.9) that bring a post's readers in with its UTM
// tags. The collector checks and trims a pageview or an allowed event and hands it to growth/funnel,
// which adds the signed-in account's channel and forwards it to Umami with the visitor's address and
// User-Agent. It always answers 204 with no body, so a client learns nothing and never retries. A request without a
// User-Agent or with a data centre's screen (botScreens) is dropped here; Umami's own bot check drops the known bots by
// their User-Agent.
package statsapi

import (
	"context"
	"encoding/json"
	"log/slog"
	"net/http"
	"net/url"
	"regexp"
	"strings"
	"time"

	"github.com/google/uuid"

	"todopia/server/internal/growth/funnel"
	"todopia/server/internal/identity/session"
	"todopia/server/internal/platform/ratelimit"
	"todopia/server/internal/platform/umami"
)

// Tracker receives the checked event; *funnel.Recorder implements it.
type Tracker interface {
	Track(ctx context.Context, userID *uuid.UUID, e umami.Event)
}

// Deps are the collector's collaborators.
type Deps struct {
	Tracker Tracker
	Limits  *ratelimit.Limiter
	Log     *slog.Logger
	// Now is the clock of the short links' campaign (nil = time.Now).
	Now func() time.Time
}

// perIP is the collector's rate limit: a page sends one pageview, so 60 a minute is generous.
var perIP = ratelimit.Rule{Name: "statsapi.ip", Burst: 60, Per: time.Minute}

const (
	maxBody = 2048
	maxURL  = 512
)

var (
	screenRE   = regexp.MustCompile(`^[0-9]{1,5}x[0-9]{1,5}$`)
	languageRE = regexp.MustCompile(`^[A-Za-z]{2,8}(-[A-Za-z0-9]{1,8}){0,3}$`)
)

// botScreens are the screens of browsers run by machines that pass for people: link checkers and crawlers in data
// centres (Google's, Meta's, Amazon's) with an ordinary User-Agent. People do not have them: 800x600 is a headless
// browser's default window, 2000x2000 no monitor's size. A visit with one is not counted; the page still answers it.
var botScreens = map[string]bool{"800x600": true, "2000x2000": true}

// Register mounts POST /api/e on mux (behind the session and visitor middleware of router.New).
func Register(mux *http.ServeMux, d Deps) {
	if d.Log == nil {
		d.Log = slog.Default()
	}
	if d.Now == nil {
		d.Now = time.Now
	}
	mux.HandleFunc("POST /api/e", func(w http.ResponseWriter, r *http.Request) {
		collect(d, r) // never blocks on Umami: the tracker only queues
		w.WriteHeader(http.StatusNoContent)
	})
	// The short links of social posts (spec §5.9): a 302, never cached, so a target can change; every code, even an
	// unknown one, lands on the demo, the landing or the pricing of this site.
	short := func(kind funnel.ShortLinkKind) http.HandlerFunc {
		return func(w http.ResponseWriter, r *http.Request) {
			w.Header().Set("Cache-Control", "no-store")
			w.Header().Set("Location", funnel.ShortLink(kind, r.PathValue("code"), d.Now()))
			w.WriteHeader(http.StatusFound)
		}
	}
	for prefix, kind := range map[string]funnel.ShortLinkKind{"/try": funnel.ShortTry, "/go": funnel.ShortGo, "/lifetime": funnel.ShortLifetime} {
		mux.HandleFunc("GET "+prefix, short(kind))
		mux.HandleFunc("GET "+prefix+"/{code...}", short(kind))
	}
}

// body is what a browser sends; anything else is ignored.
type body struct {
	URL      string `json:"url"`
	Referrer string `json:"referrer"`
	Screen   string `json:"screen"`
	Language string `json:"language"`
	Name     string `json:"name"`
}

func collect(d Deps, r *http.Request) {
	v, _ := funnel.VisitorFrom(r.Context())
	// Real people only. Umami's bot check (isbot) drops crawlers, previews and HTTP libraries by their User-Agent but
	// passes an empty one, which every browser sends and the umami sender would replace with the server's own.
	if strings.TrimSpace(v.UserAgent) == "" {
		return
	}
	if d.Limits != nil {
		if ok, _ := d.Limits.Allow(ratelimit.Check{Rule: perIP, Key: v.IP}); !ok {
			return
		}
	}
	var b body
	if err := json.NewDecoder(http.MaxBytesReader(nil, r.Body, maxBody)).Decode(&b); err != nil {
		return
	}
	e, ok := check(b)
	if !ok {
		return
	}
	e.IP, e.UserAgent = v.IP, v.UserAgent
	var user *uuid.UUID
	if cur, ok := session.Current(r.Context()); ok {
		user = &cur.UserID
	}
	d.Tracker.Track(r.Context(), user, e)
}

// check turns a browser's body into an event, or false when it is not one we take: the URL must be
// a path of this site (its query keeps only the UTM tags and ref), the referrer becomes its origin,
// the name must be empty (a pageview) or in funnel.ClientEvents, the screen not a bot's.
func check(b body) (umami.Event, bool) {
	if botScreens[b.Screen] {
		return umami.Event{}, false
	}
	if b.Name != "" && !funnel.ClientEvents[b.Name] {
		return umami.Event{}, false
	}
	path, ok := sitePath(b.URL)
	if !ok {
		return umami.Event{}, false
	}
	e := umami.Event{Name: b.Name, URL: path, Referrer: origin(b.Referrer)}
	if screenRE.MatchString(b.Screen) {
		e.Screen = b.Screen
	}
	if languageRE.MatchString(b.Language) {
		e.Language = b.Language
	}
	return e, true
}

// sitePath is raw as a path of this site with only utm_* and ref in its query, or false.
func sitePath(raw string) (string, bool) {
	if len(raw) > maxURL || !strings.HasPrefix(raw, "/") || strings.HasPrefix(raw, "//") || strings.ContainsAny(raw, "\\\x00") {
		return "", false
	}
	u, err := url.Parse(raw)
	if err != nil || u.Scheme != "" || u.Host != "" {
		return "", false
	}
	kept := url.Values{}
	for k, vs := range u.Query() {
		if (strings.HasPrefix(k, "utm_") || k == "ref") && len(vs) > 0 {
			kept.Set(k, vs[0])
		}
	}
	out := u.EscapedPath()
	if len(kept) > 0 {
		out += "?" + kept.Encode()
	}
	return out, true
}

// origin is an absolute http(s) referrer reduced to its origin (no path or query: they may carry a
// search or an address), or "".
func origin(raw string) string {
	u, err := url.Parse(raw)
	if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Host == "" {
		return ""
	}
	return u.Scheme + "://" + u.Host + "/"
}
