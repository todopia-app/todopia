// Package metno is the server's client of MET Norway's Locationforecast 2.0 (compact) for the
// weather feature (spec weather §3, §7). It honours MET's terms: a User-Agent naming the app,
// the response's Expires, never a refetch before 30 minutes (the Nordic region) or 3 hours
// (elsewhere), and If-Modified-Since. Coordinates are rounded to 2 decimals and are never logged.
package metno

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"math"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"
)

const (
	// timeout bounds every upstream call on top of the caller's context (Options.Timeout).
	timeout = 5 * time.Second
	// maxRetryAfter caps a remembered Retry-After.
	maxRetryAfter = time.Hour
	// maxBody bounds a response body (a compact forecast is about 100-200 KB).
	maxBody = 8 << 20
	// defaultBase is MET's API origin and path prefix.
	defaultBase = "https://api.met.no/weatherapi"
	// minNordic and minWorld are the terms' minimum times between two requests for a point.
	minNordic = 30 * time.Minute
	minWorld  = 3 * time.Hour
	// failureBackoff is how long a point is left alone after an upstream failure, or a 429
	// without a Retry-After.
	failureBackoff = time.Minute
)

var (
	// ErrUnavailable: MET asked us to slow down (429). Carries a *RetryError.
	ErrUnavailable = errors.New("metno: unavailable")
	// ErrUpstream: MET could not be reached or answered with an error or an unreadable body.
	ErrUpstream = errors.New("metno: upstream failed")
)

// RetryError is an ErrUnavailable with the wait MET asked for (Retry-After, 60 s when it gave none, at most 1 h).
type RetryError struct{ RetryAfter time.Duration }

func (e *RetryError) Error() string { return "metno: unavailable, retry later" }

// Unwrap makes errors.Is(err, ErrUnavailable) hold.
func (e *RetryError) Unwrap() error { return ErrUnavailable }

// Step is one forecast time step.
type Step struct {
	At       time.Time
	TempC    float64
	Sky      Sky
	Day      bool    // a daytime symbol
	PrecipMM float64 // the precipitation of the next Hours hours
	Hours    int     // 1 or 6: the span PrecipMM (and the symbol) covers
}

// Forecast is one point's steps with the instant they were last fetched (or confirmed by a 304)
// and the time before which asking again is pointless.
type Forecast struct {
	Steps   []Step
	Fetched time.Time
	Expires time.Time
}

// UserAgent is MET's required User-Agent: the product token "todopia/<version>" and, as the
// contact URL, the instance's public origin (https://todopia.app for the cloud).
func UserAgent(version, publicOrigin string) string {
	return "todopia/" + version + " " + strings.TrimRight(publicOrigin, "/")
}

// Options configures a Client.
type Options struct {
	// BaseURL is MET's origin plus the "/weatherapi" prefix; empty means production.
	BaseURL string
	// UserAgent names the app and a contact: "todopia/<version> <public origin>" (see UserAgent).
	UserAgent string
	// HTTP is the HTTP client; nil means a default one.
	HTTP *http.Client
	// Timeout bounds one upstream call; 0 means 5 s.
	Timeout time.Duration
	// Now is the clock; nil means time.Now.
	Now func() time.Time
	// Log receives the warnings; nil means slog.Default. Nothing logged carries a coordinate.
	Log *slog.Logger
}

// Client fetches and caches forecasts. Safe for concurrent use; concurrent calls for one point
// may each reach MET (no in-flight deduplication).
type Client struct {
	base, ua string
	http     *http.Client
	now      func() time.Time
	log      *slog.Logger
	cache    *cache
	timeout  time.Duration
}

// New returns a Client.
func New(o Options) *Client {
	c := &Client{
		base: strings.TrimRight(o.BaseURL, "/"), ua: o.UserAgent, http: o.HTTP, now: o.Now, log: o.Log,
		cache: newCache(maxPoints),
	}
	c.timeout = o.Timeout
	if c.timeout <= 0 {
		c.timeout = timeout
	}
	if c.base == "" {
		c.base = defaultBase
	}
	if c.http == nil {
		c.http = &http.Client{}
	}
	if c.now == nil {
		c.now = time.Now
	}
	if c.log == nil {
		c.log = slog.Default()
	}
	return c
}

// Forecast returns the steps for the point (rounded to 2 decimals) and the time before which
// asking again is pointless: the later of MET's Expires and the terms' minimum. A point still
// fresh in the cache makes no request. A failure is remembered for the point (a 429 for its
// Retry-After, else 60 s) and returned again, without a request, until then; the steps are
// a copy the caller may change.
func (c *Client) Forecast(ctx context.Context, lat, lon float64) (Forecast, error) {
	k := point{lat: hundredths(lat), lon: hundredths(lon)}
	prev, have := c.cache.get(k)
	now := c.now()
	if have && now.Before(prev.nextFetch) {
		return prev.forecast(), nil
	}
	if err := c.cache.failed(k, now); err != nil {
		return Forecast{}, err
	}

	parent := ctx
	ctx, cancel := context.WithTimeout(ctx, c.timeout)
	defer cancel()
	q := url.Values{"lat": {coord(k.lat)}, "lon": {coord(k.lon)}}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, c.base+"/locationforecast/2.0/compact?"+q.Encode(), nil)
	if err != nil {
		return Forecast{}, fmt.Errorf("%w: building the request", ErrUpstream)
	}
	req.Header.Set("User-Agent", c.ua)
	req.Header.Set("Accept", "application/json")
	if have && prev.lastModified != "" {
		req.Header.Set("If-Modified-Since", prev.lastModified)
	}
	resp, err := c.http.Do(req)
	if err != nil {
		// Only the caller's own cancellation or deadline is not MET's fault; our timeout is.
		if parent.Err() != nil {
			return Forecast{}, fmt.Errorf("%w: %w", ErrUpstream, parent.Err())
		}
		// A *url.Error carries the URL, which holds the coordinates: keep only its cause.
		var ue *url.Error
		if errors.As(err, &ue) {
			err = ue.Err
		}
		c.log.Warn("metno: request failed", "err", err)
		return Forecast{}, c.fail(k, now, fmt.Errorf("%w: unreachable", ErrUpstream), failureBackoff)
	}
	defer func() { _ = resp.Body.Close() }()

	switch resp.StatusCode {
	case http.StatusTooManyRequests:
		_, _ = io.Copy(io.Discard, io.LimitReader(resp.Body, 4096))
		c.log.Warn("metno: rate limited", "status", resp.StatusCode)
		wait := retryAfter(resp.Header.Get("Retry-After"), now)
		if wait <= 0 {
			wait = failureBackoff
		}
		wait = min(wait, maxRetryAfter)
		return Forecast{}, c.fail(k, now, &RetryError{RetryAfter: wait}, wait)
	case http.StatusNotModified:
		if !have {
			return Forecast{}, fmt.Errorf("%w: unexpected 304", ErrUpstream)
		}
		prev.nextFetch = c.nextFetch(k, resp.Header, now)
		prev.fetched = now
		c.cache.put(prev)
		return prev.forecast(), nil
	case http.StatusOK, http.StatusNonAuthoritativeInfo:
		if resp.StatusCode == http.StatusNonAuthoritativeInfo {
			c.log.Warn("metno: the API is deprecated (203)")
		}
	default:
		c.log.Warn("metno: unexpected status", "status", resp.StatusCode)
		return Forecast{}, c.fail(k, now, fmt.Errorf("%w: status %d", ErrUpstream, resp.StatusCode), failureBackoff)
	}

	var doc compact
	if err := json.NewDecoder(io.LimitReader(resp.Body, maxBody)).Decode(&doc); err != nil {
		// Only the caller's own cancellation or deadline is not MET's fault, as above.
		if parent.Err() != nil {
			return Forecast{}, fmt.Errorf("%w: %w", ErrUpstream, parent.Err())
		}
		c.log.Warn("metno: unreadable body")
		return Forecast{}, c.fail(k, now, fmt.Errorf("%w: unreadable body", ErrUpstream), failureBackoff)
	}
	e := entry{key: k, steps: carry(prev.steps, doc.steps()), lastModified: resp.Header.Get("Last-Modified"), fetched: now, nextFetch: c.nextFetch(k, resp.Header, now)}
	c.cache.put(e)
	return e.forecast(), nil
}

// fail remembers err for the point for d, so MET is not asked again meanwhile, and returns it.
func (c *Client) fail(k point, now time.Time, err error, d time.Duration) error {
	c.cache.fail(k, now, now.Add(d), err)
	return err
}

// nextFetch is the later of the response's Expires and now plus the terms' minimum for the point.
func (c *Client) nextFetch(k point, h http.Header, now time.Time) time.Time {
	next := now.Add(minimum(k))
	if exp, err := http.ParseTime(h.Get("Expires")); err == nil && exp.After(next) {
		next = exp
	}
	return next
}

// minimum is the terms' shortest time between two requests: 30 minutes inside the Nordic box
// (lat 54-72, lon 3-32, our approximation of MET's region), 3 hours elsewhere.
func minimum(k point) time.Duration {
	if k.lat >= 5400 && k.lat <= 7200 && k.lon >= 300 && k.lon <= 3200 {
		return minNordic
	}
	return minWorld
}

// hundredths rounds a degree value to hundredths.
func hundredths(v float64) int { return int(math.Round(v * 100)) }

// coord formats hundredths of a degree with exactly 2 decimals.
func coord(h int) string {
	sign := ""
	if h < 0 {
		sign, h = "-", -h
	}
	return fmt.Sprintf("%s%d.%02d", sign, h/100, h%100)
}

// retryAfter reads Retry-After: seconds or an HTTP date; 0 when absent or unreadable (the caller then waits 60 s).
func retryAfter(v string, now time.Time) time.Duration {
	if s, err := strconv.Atoi(strings.TrimSpace(v)); err == nil && s >= 0 {
		return time.Duration(s) * time.Second
	}
	if t, err := http.ParseTime(v); err == nil && t.After(now) {
		return t.Sub(now)
	}
	return 0
}

// compact is the part of the Locationforecast compact response that is read.
type compact struct {
	Properties struct {
		Timeseries []struct {
			Time time.Time `json:"time"`
			Data struct {
				Instant struct {
					Details struct {
						AirTemperature *float64 `json:"air_temperature"`
					} `json:"details"`
				} `json:"instant"`
				Next1 *span `json:"next_1_hours"`
				Next6 *span `json:"next_6_hours"`
			} `json:"data"`
		} `json:"timeseries"`
	} `json:"properties"`
}

type span struct {
	Summary struct {
		SymbolCode string `json:"symbol_code"`
	} `json:"summary"`
	Details struct {
		PrecipitationAmount float64 `json:"precipitation_amount"`
	} `json:"details"`
}

// steps turns the series into Steps: a step takes its next hour's summary, else its next six
// hours'; one with neither summary, or without a temperature, is skipped.
func (d compact) steps() []Step {
	out := make([]Step, 0, len(d.Properties.Timeseries))
	for _, ts := range d.Properties.Timeseries {
		sp, hours := ts.Data.Next1, 1
		if sp == nil || sp.Summary.SymbolCode == "" {
			sp, hours = ts.Data.Next6, 6
		}
		if sp == nil || sp.Summary.SymbolCode == "" || ts.Data.Instant.Details.AirTemperature == nil {
			continue
		}
		sky, day := SkyOf(sp.Summary.SymbolCode)
		out = append(out, Step{
			At: ts.Time.UTC(), TempC: *ts.Data.Instant.Details.AirTemperature, Sky: sky, Day: day,
			PrecipMM: sp.Details.PrecipitationAmount, Hours: hours,
		})
	}
	return out
}
