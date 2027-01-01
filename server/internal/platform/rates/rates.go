// Package rates is the server's copy of the day's exchange rates for the Money page, and of those of a day in the past
// (ADR 0099): central banks' daily rates, blended by Frankfurter (https://frankfurter.dev, no key). One table a day for
// everybody, kept in memory; nothing about a person is in the request.
package rates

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
	"strings"
	"sync"
	"time"
)

// Base is the currency every rate is for one unit of.
const Base = "USD"

// Currencies are the ones a planner knows, Base among them: web/src/lib/life/domain/currencies.ts.
var Currencies = []string{"USD", "EUR", "GBP", "AED", "AMD", "ARS", "AUD", "AZN", "BAM", "BRL", "BYN", "CAD", "CHF", "CLP",
	"COP", "CZK", "DKK", "GEL", "HUF", "ILS", "INR", "ISK", "JPY", "KGS", "KRW", "KZT", "MDL", "MXN", "NOK", "NZD", "PEN",
	"PLN", "RON", "RSD", "RUB", "SEK", "SGD", "TRY", "UAH", "UZS", "ZAR"}

const (
	// maxAge is how old a copy gets before it is asked for again.
	maxAge = 12 * time.Hour
	// failureBackoff is how long the source is left alone after a failure.
	failureBackoff = 5 * time.Minute
	// timeout bounds a whole exchange with the source.
	timeout = 10 * time.Second
	// maxBody bounds the answer (all of the source's 200 currencies are 13 KB).
	maxBody = 1 << 20
	// maxLag is how far a currency may be behind the newest one: banks rest at weekends and holidays, but a source that
	// stopped weeks ago is no rate of today.
	maxLag = 10 * 24 * time.Hour
	// settledAfter is when a day's rates no longer change: some banks publish theirs a day or two later.
	settledAfter = 3 * 24 * time.Hour
	// oldest is how far back a day may be asked for.
	oldest = 10 * 366 * 24 * time.Hour
	// maxDays bounds the tables of past days in memory (2 KB each): the last days of all the months there are to ask for,
	// and some.
	maxDays = 200

	userAgent = "todopia-rates/1"
)

var (
	// ErrOff: no source is configured.
	ErrOff = errors.New("rates: switched off")
	// ErrUnavailable: there is no copy and the source does not answer.
	ErrUnavailable = errors.New("rates: unavailable")
	// ErrDay: the day asked for is none, is still ahead, or is too long ago.
	ErrDay = errors.New("rates: no such day")
)

// Table is how much of each currency one unit of Base buys.
type Table struct {
	// Date is the day of the oldest rate in it, YYYY-MM-DD.
	Date  string
	Rates map[string]float64 // never changed after it is made; Base is in it
}

// Options configures a Client.
type Options struct {
	// URL is the source's address without a query; empty = switched off.
	URL string
	// HTTP is the HTTP client; nil means a default one.
	HTTP *http.Client
	// Now is the clock; nil means time.Now.
	Now func() time.Time
	// Log receives the failures; nil means slog.Default.
	Log *slog.Logger
}

// Client keeps the latest table and refreshes it, and those of past days. Safe for concurrent use.
type Client struct {
	o Options

	mu     sync.Mutex
	latest kept
	days   map[string]*kept // by YYYY-MM-DD; at most maxDays
}

// kept is the copy of one table.
type kept struct {
	day       string        // "" = the latest
	table     Table         // no Rates = none yet
	etag      string        // of the table
	fetched   time.Time     // when the source last said that the table is right
	notBefore time.Time     // after a failure: no request until then
	asking    chan struct{} // closed when the request under way is over; nil = none is
}

// New returns a Client; it asks for nothing yet.
func New(o Options) *Client {
	if o.HTTP == nil {
		o.HTTP = &http.Client{}
	}
	if o.Now == nil {
		o.Now = time.Now
	}
	if o.Log == nil {
		o.Log = slog.Default()
	}
	return &Client{o: o, days: map[string]*kept{}}
}

// Latest returns the latest table. A copy is returned at once, whatever its age, and one older than 12 hours is refreshed
// behind it; only without any copy does the caller wait for the source. One request at a time; a failure keeps the old
// copy, is logged, and leaves the source alone for 5 minutes.
func (c *Client) Latest(ctx context.Context) (Table, error) {
	if c.o.URL == "" {
		return Table{}, ErrOff
	}
	return c.get(ctx, &c.latest)
}

// On returns the table of a day in the past, YYYY-MM-DD, by the same rules; once the day is settled its table is kept
// as it is. ErrDay for a day that is none, is ahead (in UTC) or is more than ten years ago.
func (c *Client) On(ctx context.Context, day string) (Table, error) {
	if c.o.URL == "" {
		return Table{}, ErrOff
	}
	at, err := time.Parse(time.DateOnly, day)
	if now := c.o.Now(); err != nil || at.After(now) || now.Sub(at) > oldest {
		return Table{}, ErrDay
	}
	c.mu.Lock()
	k := c.days[day]
	if k == nil {
		c.makeRoom()
		k = &kept{day: day}
		c.days[day] = k
	}
	c.mu.Unlock()
	return c.get(ctx, k)
}

// makeRoom drops a past day's table, any one, when there are too many: it can be asked for again. c.mu is held.
func (c *Client) makeRoom() {
	for day, k := range c.days {
		if len(c.days) < maxDays {
			return
		}
		if k.asking == nil {
			delete(c.days, day)
		}
	}
}

// isFresh reports whether the source need not be asked about k again.
func (k *kept) isFresh(now time.Time) bool {
	if k.table.Rates == nil {
		return false
	}
	if at, err := time.Parse(time.DateOnly, k.day); err == nil && k.fetched.Sub(at) >= settledAfter {
		return true
	}
	return now.Sub(k.fetched) < maxAge
}

func (c *Client) get(ctx context.Context, k *kept) (Table, error) {
	c.mu.Lock()
	now := c.o.Now()
	if !k.isFresh(now) && k.asking == nil && !now.Before(k.notBefore) {
		k.asking = make(chan struct{})
		// The answer is for everybody: the one who asked first may leave.
		go c.refresh(context.WithoutCancel(ctx), k, k.etag)
	}
	table, asking := k.table, k.asking
	c.mu.Unlock()
	if table.Rates != nil {
		return table, nil
	}
	if asking == nil {
		return Table{}, ErrUnavailable
	}
	select {
	case <-asking:
	case <-ctx.Done():
		return Table{}, fmt.Errorf("%w: %w", ErrUnavailable, ctx.Err())
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	if k.table.Rates == nil {
		return Table{}, ErrUnavailable
	}
	return k.table, nil
}

func (c *Client) refresh(ctx context.Context, k *kept, etag string) {
	table, tag, err := c.ask(ctx, k.day, etag)
	c.mu.Lock()
	defer c.mu.Unlock()
	now := c.o.Now()
	switch {
	case err != nil:
		c.o.Log.Warn("rates: refresh failed", "err", err, "day", k.day, "have_copy", k.table.Rates != nil)
		k.notBefore = now.Add(failureBackoff)
	case table.Rates == nil: // not modified
		k.fetched = now
	default:
		k.table, k.etag, k.fetched = table, tag, now
	}
	close(k.asking)
	k.asking = nil
}

// ask fetches the table of a day ("" = the latest) and its ETag; a table without Rates means that the one with etag is still right.
func (c *Client) ask(ctx context.Context, day, etag string) (Table, string, error) {
	ctx, cancel := context.WithTimeout(ctx, timeout)
	defer cancel()
	query := url.Values{"base": {Base}, "quotes": {strings.Join(Currencies[1:], ",")}}
	if day != "" {
		query.Set("date", day)
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, c.o.URL+"?"+query.Encode(), nil)
	if err != nil {
		return Table{}, "", fmt.Errorf("building the request: %w", err)
	}
	req.Header.Set("User-Agent", userAgent)
	req.Header.Set("Accept", "application/json")
	if etag != "" {
		req.Header.Set("If-None-Match", etag)
	}
	resp, err := c.o.HTTP.Do(req)
	if err != nil {
		return Table{}, "", err
	}
	defer func() { _ = resp.Body.Close() }()
	if resp.StatusCode == http.StatusNotModified && etag != "" {
		return Table{}, etag, nil
	}
	if resp.StatusCode != http.StatusOK {
		_, _ = io.Copy(io.Discard, io.LimitReader(resp.Body, 4096))
		return Table{}, "", fmt.Errorf("status %d", resp.StatusCode)
	}
	table, err := read(io.LimitReader(resp.Body, maxBody))
	return table, resp.Header.Get("ETag"), err
}

// row is one rate of the source's answer.
type row struct {
	Date  string  `json:"date"`
	Base  string  `json:"base"`
	Quote string  `json:"quote"`
	Rate  float64 `json:"rate"`
}

// read makes the table of our currencies. Other rows (the source has crypto too), rates that are no rates and those of
// a source that stopped are left out.
func read(body io.Reader) (Table, error) {
	var rows []row
	if err := json.NewDecoder(body).Decode(&rows); err != nil {
		return Table{}, fmt.Errorf("unreadable body: %w", err)
	}
	ours := make(map[string]bool, len(Currencies))
	for _, c := range Currencies {
		ours[c] = true
	}
	type dated struct {
		quote string
		rate  float64
		day   time.Time
	}
	var good []dated
	var newest time.Time
	for _, r := range rows {
		day, err := time.Parse(time.DateOnly, r.Date)
		if err != nil || r.Base != Base || r.Quote == Base || !ours[r.Quote] || !(r.Rate > 0) || math.IsInf(r.Rate, 0) {
			continue
		}
		good = append(good, dated{r.Quote, r.Rate, day})
		if day.After(newest) {
			newest = day
		}
	}
	if len(good) == 0 {
		return Table{}, errors.New("unreadable body: no rate of ours in it")
	}
	table := Table{Rates: map[string]float64{Base: 1}}
	oldest := newest
	for _, d := range good {
		if newest.Sub(d.day) > maxLag {
			continue
		}
		table.Rates[d.quote] = d.rate
		if d.day.Before(oldest) {
			oldest = d.day
		}
	}
	table.Date = oldest.Format(time.DateOnly)
	return table, nil
}
