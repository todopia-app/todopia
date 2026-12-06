package weatherapi

import (
	"context"
	"encoding/json"
	"errors"
	"math"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"sync"
	"testing"
	"time"

	"todopia/server/internal/platform/metno"
	"todopia/server/internal/platform/places"
)

type fakeMet struct {
	steps   []metno.Step
	fetched time.Time
	expires time.Time
	err     error

	lat, lon float64
	calls    int
}

func (f *fakeMet) Forecast(_ context.Context, lat, lon float64) (metno.Forecast, error) {
	f.lat, f.lon = lat, lon
	f.calls++
	return metno.Forecast{Steps: f.steps, Fetched: f.fetched, Expires: f.expires}, f.err
}

var (
	indexOnce sync.Once
	index     *places.Index
	indexErr  error
)

func loadIndex() (*places.Index, error) {
	indexOnce.Do(func() { index, indexErr = places.Load() })
	return index, indexErr
}

var now = time.Date(2026, 11, 30, 9, 30, 0, 0, time.UTC)

// serve returns the handler of the three routes without the session (Require is tested over the
// real middleware in the integration test).
func serve(d Deps) http.Handler {
	if d.Now == nil {
		d.Now = func() time.Time { return now }
	}
	if d.Places == nil {
		d.Places = loadIndex
	}
	a := &api{d: d}
	if a.d.Log == nil {
		a.d.Log = discard()
	}
	mux := http.NewServeMux()
	mux.HandleFunc("GET /api/weather/forecast", a.forecast)
	mux.HandleFunc("GET /api/weather/places", a.places)
	mux.HandleFunc("GET /api/weather/places/near", a.near)
	return mux
}

func get(h http.Handler, path string, q url.Values) *httptest.ResponseRecorder {
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequestWithContext(context.Background(), http.MethodGet, path+"?"+q.Encode(), nil))
	return rec
}

func fc(lat, lon, tz string) url.Values { return url.Values{"lat": {lat}, "lon": {lon}, "tz": {tz}} }

func wantError(t *testing.T, rec *httptest.ResponseRecorder, status int, code string) {
	t.Helper()
	if rec.Code != status || strings.TrimSpace(rec.Body.String()) != `{"error":"`+code+`"}` {
		t.Fatalf("got %d %s, want %d %s", rec.Code, rec.Body.String(), status, code)
	}
	if rec.Header().Get("Cache-Control") != "no-store" {
		t.Fatalf("Cache-Control = %q", rec.Header().Get("Cache-Control"))
	}
}

func TestBadInput(t *testing.T) {
	f := &fakeMet{}
	h := serve(Deps{Metno: f})
	for _, c := range []url.Values{
		fc("abc", "10", "UTC"), fc("91", "10", "UTC"), fc("1e400", "10", "UTC"),
		fc("10", "181", "UTC"), fc("NaN", "10", "UTC"), fc("", "", "UTC"),
	} {
		wantError(t, get(h, "/api/weather/forecast", c), 400, "bad_coords")
	}
	for _, tz := range []string{"Mars/Base", "", "Local"} {
		wantError(t, get(h, "/api/weather/forecast", fc("10", "10", tz)), 400, "bad_zone")
	}
	wantError(t, get(h, "/api/weather/places", url.Values{"q": {strings.Repeat("a", 101)}}), 400, "bad_query")
	wantError(t, get(h, "/api/weather/places/near", fc("x", "1", "")), 400, "bad_coords")
	if f.calls != 0 {
		t.Fatalf("upstream called %d times for bad input", f.calls)
	}
}

func TestForecastRoundsCoordsAndShapesAnswer(t *testing.T) {
	var steps []metno.Step
	start := time.Date(2026, 12, 1, 0, 0, 0, 0, time.UTC)
	for i := range 24 {
		steps = append(steps, metno.Step{At: start.Add(time.Duration(i) * time.Hour), TempC: float64(i) + 0.04, Sky: metno.SkyRain, Day: i >= 8 && i < 20, PrecipMM: 0.26, Hours: 1})
	}
	// a step before today's start must not reach hours
	steps = append([]metno.Step{{At: time.Date(2026, 11, 29, 12, 0, 0, 0, time.UTC), TempC: 1, Sky: metno.SkyClear, Hours: 1}}, steps...)
	f := &fakeMet{steps: steps, fetched: now.Add(-20 * time.Minute), expires: now.Add(90 * time.Second)}
	rec := get(serve(Deps{Metno: f}), "/api/weather/forecast", fc("59.9134", "10.7522", "UTC"))
	if rec.Code != 200 {
		t.Fatalf("%d %s", rec.Code, rec.Body)
	}
	if f.lat != 59.91 || f.lon != 10.75 {
		t.Fatalf("forecast asked for %v, %v", f.lat, f.lon)
	}
	if got := rec.Header().Get("Cache-Control"); got != "private, max-age=90" {
		t.Fatalf("Cache-Control = %q", got)
	}
	var body struct {
		Days []struct {
			Date, Sky        string
			Max, Min, Precip float64
		}
		Hours []struct {
			T    int64
			Sky  string
			Temp float64
			Day  bool
		}
		Updated int64
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
		t.Fatal(err)
	}
	if len(body.Days) != 1 || body.Days[0].Date != "2026-12-01" || body.Days[0].Sky != "rain" ||
		body.Days[0].Max != 23 || body.Days[0].Min != 0 || body.Days[0].Precip != 6.2 {
		t.Fatalf("days %+v", body.Days)
	}
	if len(body.Hours) != 24 || body.Hours[0].T != start.Unix() || body.Hours[0].Temp != 0 || body.Hours[0].Day || !body.Hours[10].Day {
		t.Fatalf("hours %+v", body.Hours)
	}
	if body.Updated != now.Add(-20*time.Minute).Unix() {
		t.Fatalf("updated %d", body.Updated)
	}
}

func TestHoursStartAtTodayInZone(t *testing.T) {
	// 09:30 UTC is 18:30 on 30 Nov in Tokyo; Tokyo's today starts at 15:00 UTC on 29 Nov.
	tokyo := time.FixedZone("x", 9*3600)
	start := time.Date(2026, 11, 30, 0, 0, 0, 0, tokyo)
	f := &fakeMet{steps: []metno.Step{
		{At: start.Add(-time.Hour), Hours: 1, Sky: metno.SkyClear},
		{At: start, Hours: 1, Sky: metno.SkyClear},
		{At: now, Hours: 1, Sky: metno.SkyClear},
	}, expires: now}
	rec := get(serve(Deps{Metno: f}), "/api/weather/forecast", fc("35", "139", "Asia/Tokyo"))
	var body struct{ Hours []struct{ T int64 } }
	_ = json.Unmarshal(rec.Body.Bytes(), &body)
	if len(body.Hours) != 2 || body.Hours[0].T != start.Unix() {
		t.Fatalf("hours %+v", body.Hours)
	}
}

func TestNegativeZeroIsZero(t *testing.T) {
	f := &fakeMet{steps: []metno.Step{{At: now, TempC: -0.04, Sky: metno.SkyClear, Hours: 1}}, expires: now}
	rec := get(serve(Deps{Metno: f}), "/api/weather/forecast", fc("-0.004", "-0.004", "UTC"))
	if strings.Contains(rec.Body.String(), "-0") {
		t.Fatalf("a negative zero on the wire: %s", rec.Body)
	}
	if f.lat != 0 || math.Signbit(f.lat) || math.Signbit(f.lon) {
		t.Fatalf("coordinates %v, %v", f.lat, f.lon)
	}
	rec = get(serve(Deps{}), "/api/weather/places/near", url.Values{"lat": {"-0.04"}, "lon": {"-0.04"}})
	if rec.Code != 200 {
		t.Fatalf("%d", rec.Code)
	}
}

func TestEmptyForecastIsArrays(t *testing.T) {
	rec := get(serve(Deps{Metno: &fakeMet{expires: now}}), "/api/weather/forecast", fc("1", "1", "UTC"))
	if !strings.Contains(rec.Body.String(), `"days":[]`) || !strings.Contains(rec.Body.String(), `"hours":[]`) {
		t.Fatalf("%s", rec.Body)
	}
	if rec.Header().Get("Cache-Control") != "private, max-age=0" {
		t.Fatalf("Cache-Control = %q", rec.Header().Get("Cache-Control"))
	}
}

func TestUpstreamErrors(t *testing.T) {
	rec := get(serve(Deps{Metno: &fakeMet{err: &metno.RetryError{RetryAfter: 90 * time.Second}}}), "/api/weather/forecast", fc("1", "1", "UTC"))
	wantError(t, rec, 503, "unavailable")
	if rec.Header().Get("Retry-After") != "90" {
		t.Fatalf("Retry-After = %q", rec.Header().Get("Retry-After"))
	}
	rec = get(serve(Deps{Metno: &fakeMet{err: metno.ErrUnavailable}}), "/api/weather/forecast", fc("1", "1", "UTC"))
	wantError(t, rec, 503, "unavailable")
	if rec.Header().Get("Retry-After") == "" {
		t.Fatal("no Retry-After")
	}
	wantError(t, get(serve(Deps{Metno: &fakeMet{err: errors.Join(metno.ErrUpstream)}}), "/api/weather/forecast", fc("1", "1", "UTC")), 502, "upstream")
}

func TestPlaces(t *testing.T) {
	h := serve(Deps{})
	rec := get(h, "/api/weather/places", url.Values{"q": {"  Oslo "}})
	var body struct {
		Places []struct {
			Name, Region, Country string
			Lat, Lon              float64
		}
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil || rec.Code != 200 {
		t.Fatalf("%d %s %v", rec.Code, rec.Body, err)
	}
	if len(body.Places) == 0 || len(body.Places) > 5 || body.Places[0].Name != "Oslo" {
		t.Fatalf("places %+v", body.Places)
	}
	if rec := get(h, "/api/weather/places", url.Values{"q": {"o"}}); !strings.Contains(rec.Body.String(), `"places":[]`) {
		t.Fatalf("%s", rec.Body)
	}
}

func TestNear(t *testing.T) {
	h := serve(Deps{})
	rec := get(h, "/api/weather/places/near", url.Values{"lat": {"59.92"}, "lon": {"10.75"}})
	if !strings.Contains(rec.Body.String(), `"name":"Oslo"`) {
		t.Fatalf("%s", rec.Body)
	}
	rec = get(h, "/api/weather/places/near", url.Values{"lat": {"-45"}, "lon": {"-150"}}) // open ocean
	if rec.Code != 200 || strings.TrimSpace(rec.Body.String()) != `{"place":null}` {
		t.Fatalf("%d %s", rec.Code, rec.Body)
	}
}

func TestPlacesIndexFailure(t *testing.T) {
	var logs strings.Builder
	h := serve(Deps{Places: func() (*places.Index, error) { return nil, errors.New("boom") }, Log: textLog(&logs)})
	for range 3 {
		rec := get(h, "/api/weather/places", url.Values{"q": {"oslo"}})
		wantError(t, rec, 503, "unavailable")
		if rec.Header().Get("Retry-After") == "" {
			t.Fatal("no Retry-After")
		}
	}
	if n := strings.Count(logs.String(), "place index unavailable"); n != 1 {
		t.Fatalf("logged %d times:\n%s", n, logs.String())
	}
}
