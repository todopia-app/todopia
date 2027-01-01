package weatherapi

import (
	"context"
	"encoding/json"
	"errors"
	"log/slog"
	"math"
	"net/http"
	"strconv"
	"strings"
	"sync"
	"time"
	"unicode"
	"unicode/utf8"

	"todopia/server/internal/identity/session"
	"todopia/server/internal/platform/metno"
	"todopia/server/internal/platform/places"
	"todopia/server/internal/platform/ratelimit"
)

// Forecaster is the forecast source (platform/metno.Client); it caches per point itself.
type Forecaster interface {
	Forecast(ctx context.Context, lat, lon float64) (metno.Forecast, error)
}

// Deps are the collaborators of the weather endpoints.
type Deps struct {
	Metno Forecaster
	// Places returns the embedded city index, loaded once (cmd/server); an error answers the
	// places routes 503 unavailable.
	Places func() (*places.Index, error)
	// Limits holds the per-user buckets; nil = no limit (tests that do not wire it).
	Limits *ratelimit.Limiter
	Log    *slog.Logger
	// Now is the clock; nil = time.Now.
	Now func() time.Time
}

const (
	maxQuery = 100
	maxZone  = 64
	// placeLimit is the most suggestions an answer holds (spec §7).
	placeLimit = 5
	// nearKm is how far the nearest place may be.
	nearKm = 50
	// placesRetry is the Retry-After of a places index that failed to load.
	placesRetry = time.Minute
)

// Per-user limits (spec §7), keyed by user id.
var (
	forecastRule = ratelimit.Rule{Name: "weather-forecast", Burst: 30, Per: time.Minute}
	placesRule   = ratelimit.Rule{Name: "weather-places", Burst: 60, Per: time.Minute}
)

type api struct {
	d       Deps
	loadErr sync.Once
}

// Register mounts GET /api/weather/forecast, /api/weather/places and /api/weather/places/near
// on mux, all behind session.Require. The mux must sit behind session.Middleware (router.New does that).
func Register(mux *http.ServeMux, d Deps) {
	if d.Log == nil {
		d.Log = slog.Default()
	}
	if d.Now == nil {
		d.Now = time.Now
	}
	a := &api{d: d}
	mux.Handle("GET /api/weather/forecast", gate(http.HandlerFunc(a.forecast)))
	mux.Handle("GET /api/weather/places", gate(http.HandlerFunc(a.places)))
	mux.Handle("GET /api/weather/places/near", gate(http.HandlerFunc(a.near)))
}

// gate is the one seam of the three routes: the session today; the Pro check joins it when
// billing lands (spec §7), so nothing else changes.
func gate(next http.Handler) http.Handler { return session.Require(next) }

type dayJSON struct {
	Date   string  `json:"date"`
	Sky    string  `json:"sky"`
	Max    float64 `json:"max"`
	Min    float64 `json:"min"`
	Precip float64 `json:"precip"`
}

type hourJSON struct {
	T    int64   `json:"t"`
	Sky  string  `json:"sky"`
	Temp float64 `json:"temp"`
	Day  bool    `json:"day"`
}

type forecastJSON struct {
	Days    []dayJSON  `json:"days"`
	Hours   []hourJSON `json:"hours"`
	Updated int64      `json:"updated"`
}

// forecast answers the days and the steps for the point, in the device's zone.
func (a *api) forecast(w http.ResponseWriter, r *http.Request) {
	params := r.URL.Query()
	lat, lon, ok := parseCoords(params.Get("lat"), params.Get("lon"))
	if !ok {
		writeError(w, http.StatusBadRequest, "bad_coords")
		return
	}
	zone, ok := parseZone(params.Get("tz"))
	if !ok {
		writeError(w, http.StatusBadRequest, "bad_zone")
		return
	}
	if !a.allow(w, r, forecastRule) {
		return
	}
	fc, err := a.d.Metno.Forecast(r.Context(), lat, lon)
	if err != nil {
		a.upstream(w, r, err)
		return
	}
	steps, now := fc.Steps, a.d.Now()
	local := now.In(zone)
	start := time.Date(local.Year(), local.Month(), local.Day(), 0, 0, 0, 0, zone)

	days := metno.Days(steps, zone, now)
	out := forecastJSON{Days: make([]dayJSON, 0, len(days)), Hours: make([]hourJSON, 0, len(steps)), Updated: fc.Fetched.Unix()}
	for _, d := range days {
		out.Days = append(out.Days, dayJSON{Date: d.Date, Sky: string(d.Sky), Max: round1(d.MaxC), Min: round1(d.MinC), Precip: round1(d.PrecipMM)})
	}
	for _, s := range steps {
		if s.At.Before(start) {
			continue
		}
		out.Hours = append(out.Hours, hourJSON{T: s.At.Unix(), Sky: string(s.Sky), Temp: round1(s.TempC), Day: s.Day})
	}
	body, err := json.Marshal(out)
	if err != nil {
		a.d.Log.ErrorContext(r.Context(), "weatherapi: encode forecast", "err", err)
		writeError(w, http.StatusInternalServerError, "internal")
		return
	}
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "private, max-age="+strconv.FormatInt(max(int64(fc.Expires.Sub(now)/time.Second), 0), 10))
	w.WriteHeader(http.StatusOK)
	_, _ = w.Write(body)
}

type placeJSON struct {
	Name    string  `json:"name"`
	Region  string  `json:"region"`
	Country string  `json:"country"`
	Lat     float64 `json:"lat"`
	Lon     float64 `json:"lon"`
}

func toJSON(p places.Place) placeJSON {
	return placeJSON{Name: p.Name, Region: p.Region, Country: p.Country, Lat: p.Lat, Lon: p.Lon}
}

// index returns the place index, or answers 503 when it cannot be loaded (logged once).
func (a *api) index(w http.ResponseWriter, r *http.Request) *places.Index {
	idx, err := a.d.Places()
	if err != nil || idx == nil {
		a.loadErr.Do(func() { a.d.Log.ErrorContext(r.Context(), "weatherapi: place index unavailable", "err", err) })
		setRetryAfter(w, placesRetry)
		writeError(w, http.StatusServiceUnavailable, "unavailable")
		return nil
	}
	return idx
}

// places answers up to placeLimit cities matching q (an empty or one-letter q finds none).
func (a *api) places(w http.ResponseWriter, r *http.Request) {
	q, ok := normalizeQuery(r.URL.Query().Get("q"))
	if !ok {
		writeError(w, http.StatusBadRequest, "bad_query")
		return
	}
	if !a.allow(w, r, placesRule) {
		return
	}
	idx := a.index(w, r)
	if idx == nil {
		return
	}
	found := idx.Search(q, placeLimit)
	out := struct {
		Places []placeJSON `json:"places"`
	}{Places: make([]placeJSON, 0, len(found))}
	for _, p := range found {
		out.Places = append(out.Places, toJSON(p))
	}
	writeJSON(w, out)
}

// near answers the nearest city within nearKm of the point, or null.
func (a *api) near(w http.ResponseWriter, r *http.Request) {
	params := r.URL.Query()
	lat, lon, ok := parseCoords(params.Get("lat"), params.Get("lon"))
	if !ok {
		writeError(w, http.StatusBadRequest, "bad_coords")
		return
	}
	if !a.allow(w, r, placesRule) {
		return
	}
	idx := a.index(w, r)
	if idx == nil {
		return
	}
	var out struct {
		Place *placeJSON `json:"place"`
	}
	if p, ok := idx.Nearest(lat, lon, nearKm); ok {
		pj := toJSON(p)
		out.Place = &pj
	}
	writeJSON(w, out)
}

// upstream answers a failed forecast: MET's request to slow down → 503 unavailable with
// Retry-After, anything else → 502 upstream. Logs carry no coordinates.
func (a *api) upstream(w http.ResponseWriter, r *http.Request, err error) {
	var re *metno.RetryError
	switch {
	case errors.As(err, &re):
		setRetryAfter(w, re.RetryAfter)
		writeError(w, http.StatusServiceUnavailable, "unavailable")
	case errors.Is(err, metno.ErrUnavailable):
		setRetryAfter(w, time.Minute)
		writeError(w, http.StatusServiceUnavailable, "unavailable")
	default:
		if r.Context().Err() == nil {
			a.d.Log.WarnContext(r.Context(), "weatherapi: forecast failed", "err", err)
		}
		writeError(w, http.StatusBadGateway, "upstream")
	}
}

// parseCoords reads lat and lon: finite, in range, rounded to 2 decimals.
func parseCoords(rawLat, rawLon string) (lat, lon float64, ok bool) {
	lat, err1 := strconv.ParseFloat(rawLat, 64)
	lon, err2 := strconv.ParseFloat(rawLon, 64)
	if err1 != nil || err2 != nil || math.IsNaN(lat) || math.IsNaN(lon) || math.Abs(lat) > 90 || math.Abs(lon) > 180 {
		return 0, 0, false
	}
	return round2(lat), round2(lon), true
}

// parseZone loads an IANA zone name ("Local" and the empty name are not zones).
func parseZone(name string) (*time.Location, bool) {
	if name == "" || name == "Local" || len(name) > maxZone {
		return nil, false
	}
	loc, err := time.LoadLocation(name)
	if err != nil {
		return nil, false
	}
	return loc, true
}

// normalizeQuery trims q, collapses its white space and lowercases it. Invalid UTF-8, a
// control character or more than maxQuery runes is refused; empty stays empty.
func normalizeQuery(raw string) (string, bool) {
	if !utf8.ValidString(raw) {
		return "", false
	}
	q := strings.ToLower(strings.Join(strings.Fields(raw), " "))
	if utf8.RuneCountInString(q) > maxQuery || strings.IndexFunc(q, unicode.IsControl) >= 0 {
		return "", false
	}
	return q, true
}

func round1(v float64) float64 { return unsigned(math.Round(v*10) / 10) }

func round2(v float64) float64 { return unsigned(math.Round(v*100) / 100) }

// unsigned turns a negative zero (-0.04 rounded) into 0, so the wire never says -0.
func unsigned(v float64) float64 {
	if v == 0 {
		return 0
	}
	return v
}

// allow spends one token of rule for the session's user; over it answers 429 rate_limited.
func (a *api) allow(w http.ResponseWriter, r *http.Request, rule ratelimit.Rule) bool {
	if a.d.Limits == nil {
		return true
	}
	user, _ := session.UserID(r.Context())
	if ok, wait := a.d.Limits.Allow(ratelimit.Check{Rule: rule, Key: user.String()}); !ok {
		setRetryAfter(w, wait)
		writeError(w, http.StatusTooManyRequests, "rate_limited")
		return false
	}
	return true
}

func writeJSON(w http.ResponseWriter, v any) {
	body, err := json.Marshal(v)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "internal")
		return
	}
	writeBody(w, http.StatusOK, body)
}

func writeBody(w http.ResponseWriter, status int, body []byte) {
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(status)
	_, _ = w.Write(body)
}

// writeError writes exactly {"error":"<code>"}.
func writeError(w http.ResponseWriter, status int, code string) {
	body, _ := json.Marshal(map[string]string{"error": code})
	writeBody(w, status, body)
}

// setRetryAfter sets Retry-After in whole seconds, rounded up (at least 1).
func setRetryAfter(w http.ResponseWriter, wait time.Duration) {
	secs := max(int64((wait+time.Second-1)/time.Second), 1)
	w.Header().Set("Retry-After", strconv.FormatInt(secs, 10))
}
