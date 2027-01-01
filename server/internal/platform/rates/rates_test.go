package rates

import (
	"bytes"
	"context"
	"errors"
	"log/slog"
	"maps"
	"net/http"
	"net/http/httptest"
	"os"
	"regexp"
	"slices"
	"strings"
	"sync"
	"testing"
	"testing/synctest"
	"time"
)

const sample = `[{"date":"2027-01-01","base":"USD","quote":"MDL","rate":18.7636},
{"date":"2026-12-31","base":"USD","quote":"PEN","rate":3.4992},
{"date":"2027-01-02","base":"USD","quote":"EUR","rate":0.94284},
{"date":"2026-11-01","base":"USD","quote":"RUB","rate":83.5},
{"date":"2026-12-31","base":"USD","quote":"ADA","rate":8.0271},
{"date":"2027-01-02","base":"USD","quote":"GBP","rate":0},
{"date":"2027-01-02","base":"USD","quote":"JPY","rate":-162.6},
{"date":"2027-01-02","base":"EUR","quote":"CHF","rate":0.92},
{"date":"soon","base":"USD","quote":"PLN","rate":4.19}]`

// fake is the source, without a network: synctest's clock runs only while nothing waits for one.
type fake struct {
	mu     sync.Mutex
	status int
	body   string
	etag   string
	err    error
	takes  time.Duration
	asked  []*http.Request
}

func (f *fake) RoundTrip(r *http.Request) (*http.Response, error) {
	f.mu.Lock()
	f.asked = append(f.asked, r)
	status, body, etag, err, takes := f.status, f.body, f.etag, f.err, f.takes
	f.mu.Unlock()
	select {
	case <-time.After(takes):
	case <-r.Context().Done():
		return nil, r.Context().Err()
	}
	if err != nil {
		return nil, err
	}
	rec := httptest.NewRecorder()
	if etag != "" {
		rec.Header().Set("ETag", etag)
		if r.Header.Get("If-None-Match") == etag {
			status, body = http.StatusNotModified, ""
		}
	}
	rec.WriteHeader(status)
	_, _ = rec.WriteString(body)
	return rec.Result(), nil
}

func (f *fake) set(change func(*fake)) {
	f.mu.Lock()
	defer f.mu.Unlock()
	change(f)
}

func (f *fake) count() int {
	f.mu.Lock()
	defer f.mu.Unlock()
	return len(f.asked)
}

func open(f *fake, logs *bytes.Buffer) *Client {
	return New(Options{URL: "https://rates.test/v2/rates", HTTP: &http.Client{Transport: f}, Log: slog.New(slog.NewTextHandler(logs, nil))})
}

func latest(t *testing.T, c *Client) Table {
	t.Helper()
	table, err := c.Latest(t.Context())
	if err != nil {
		t.Fatal(err)
	}
	return table
}

func TestTheTableHasOurCurrenciesOnly(t *testing.T) {
	f := &fake{status: 200, body: sample}
	table := latest(t, open(f, &bytes.Buffer{}))
	if want := map[string]float64{"USD": 1, "MDL": 18.7636, "PEN": 3.4992, "EUR": 0.94284}; !maps.Equal(table.Rates, want) {
		t.Errorf("rates = %v, want %v", table.Rates, want)
	}
	if table.Date != "2026-12-31" {
		t.Errorf("date = %s, want the oldest of the rates in it", table.Date)
	}
	r := f.asked[0]
	if q := r.URL.Query(); q.Get("base") != "USD" || !strings.Contains(q.Get("quotes"), "MDL") || strings.Contains(q.Get("quotes"), "USD") {
		t.Errorf("asked %s", r.URL)
	}
	if r.Header.Get("User-Agent") != "todopia-rates/1" {
		t.Errorf("User-Agent = %q", r.Header.Get("User-Agent"))
	}
}

func TestTheListIsTheWebs(t *testing.T) {
	src, err := os.ReadFile("../../../../web/src/lib/life/domain/currencies.ts")
	if err != nil {
		t.Fatal(err)
	}
	var web []string
	for _, m := range regexp.MustCompile(`(?m)^  ([A-Z]{3}): \[`).FindAllStringSubmatch(string(src), -1) {
		web = append(web, m[1])
	}
	if !slices.Equal(web, Currencies) {
		t.Errorf("web has %v, we have %v", web, Currencies)
	}
}

func TestACopyIsKeptForTwelveHoursAndRefreshedBehindTheAnswer(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		f := &fake{status: 200, body: sample, takes: time.Second}
		c := open(f, &bytes.Buffer{})
		latest(t, c)
		time.Sleep(11 * time.Hour)
		latest(t, c)
		if f.count() != 1 {
			t.Fatalf("asked %d times within 12 hours", f.count())
		}
		f.set(func(f *fake) { f.body = strings.ReplaceAll(sample, "18.7636", "19") })
		time.Sleep(time.Hour)
		start := time.Now()
		if got := latest(t, c).Rates["MDL"]; got != 18.7636 || time.Since(start) != 0 {
			t.Errorf("got %v after %v, want the old copy at once", got, time.Since(start))
		}
		latest(t, c)
		time.Sleep(2 * time.Second)
		if got := latest(t, c).Rates["MDL"]; got != 19 || f.count() != 2 {
			t.Errorf("got %v after %d requests, want the new one after 2", got, f.count())
		}
	})
}

func TestTheSameTagKeepsTheCopy(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		f := &fake{status: 200, body: sample, etag: `"a"`}
		c := open(f, &bytes.Buffer{})
		latest(t, c)
		time.Sleep(13 * time.Hour)
		latest(t, c)
		synctest.Wait()
		if got := f.asked[1].Header.Get("If-None-Match"); got != `"a"` {
			t.Errorf("If-None-Match = %q", got)
		}
		if got := latest(t, c).Rates["MDL"]; got != 18.7636 || f.count() != 2 {
			t.Errorf("got %v after %d requests: the copy is right for 12 hours more", got, f.count())
		}
	})
}

func TestOneRequestForEverybody(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		f := &fake{status: 200, body: sample, takes: time.Second}
		c := open(f, &bytes.Buffer{})
		ctx, leave := context.WithCancel(t.Context())
		left := make(chan error, 1)
		go func() {
			_, err := c.Latest(ctx)
			left <- err
		}()
		synctest.Wait()
		var wg sync.WaitGroup
		for range 5 {
			wg.Go(func() { latest(t, c) })
		}
		leave() // the one who asked first goes: the others still get their answer
		if err := <-left; !errors.Is(err, context.Canceled) || !errors.Is(err, ErrUnavailable) {
			t.Errorf("the one who left got %v", err)
		}
		wg.Wait()
		if f.count() != 1 {
			t.Errorf("asked %d times", f.count())
		}
	})
}

func TestAFailureKeepsTheCopyIsLoggedAndRests(t *testing.T) {
	for name, fail := range map[string]func(*fake){
		"unreachable":     func(f *fake) { f.err = errors.New("no route") },
		"500":             func(f *fake) { f.status = 500 },
		"not JSON":        func(f *fake) { f.body = "<html>" },
		"nothing of ours": func(f *fake) { f.body = `[{"date":"2027-01-01","base":"USD","quote":"ADA","rate":1}]` },
		"too slow":        func(f *fake) { f.takes = time.Minute },
	} {
		t.Run(name, func(t *testing.T) {
			synctest.Test(t, func(t *testing.T) {
				var logs bytes.Buffer
				f := &fake{status: 200, body: sample}
				c := open(f, &logs)
				latest(t, c)
				f.set(fail)
				time.Sleep(13 * time.Hour)
				latest(t, c)
				time.Sleep(time.Minute)
				if got := latest(t, c).Rates["MDL"]; got != 18.7636 || f.count() != 2 {
					t.Errorf("got %v after %d requests, want the old copy and a rest", got, f.count())
				}
				if !strings.Contains(logs.String(), "refresh failed") {
					t.Errorf("not logged: %q", logs.String())
				}
				f.set(func(f *fake) { f.status, f.body, f.err, f.takes = 200, sample, nil, 0 })
				time.Sleep(failureBackoff)
				latest(t, c)
				synctest.Wait()
				if f.count() != 3 {
					t.Errorf("asked %d times, want once more after the rest", f.count())
				}
			})
		})
	}
}

func TestWithoutACopyAFailureIsSaid(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		f := &fake{status: 503}
		c := open(f, &bytes.Buffer{})
		for range 3 {
			if _, err := c.Latest(t.Context()); !errors.Is(err, ErrUnavailable) {
				t.Fatalf("err = %v", err)
			}
		}
		if f.count() != 1 {
			t.Errorf("asked %d times within the rest", f.count())
		}
		f.set(func(f *fake) { f.status, f.body = 200, sample })
		time.Sleep(failureBackoff)
		latest(t, c)
	})
}

func TestOff(t *testing.T) {
	c := New(Options{})
	if _, err := c.Latest(t.Context()); !errors.Is(err, ErrOff) {
		t.Errorf("err = %v", err)
	}
	if _, err := c.On(t.Context(), "2026-11-30"); !errors.Is(err, ErrOff) {
		t.Errorf("a past day: err = %v", err)
	}
}

// synctest's clock begins at 2000-01-01.
func on(t *testing.T, c *Client, day string) Table {
	t.Helper()
	table, err := c.On(t.Context(), day)
	if err != nil {
		t.Fatalf("%s: %v", day, err)
	}
	return table
}

func TestAPastDayIsAskedForOnceAndKept(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		f := &fake{status: 200, body: sample, takes: time.Second}
		c := open(f, &bytes.Buffer{})
		var wg sync.WaitGroup
		for range 5 {
			wg.Go(func() { on(t, c, "1999-11-30") })
		}
		wg.Wait()
		if got := f.asked[0].URL.Query().Get("date"); f.count() != 1 || got != "1999-11-30" {
			t.Fatalf("asked %d times, for %q", f.count(), got)
		}
		time.Sleep(1000 * time.Hour)
		on(t, c, "1999-11-30")
		synctest.Wait()
		if f.count() != 1 {
			t.Errorf("a day that is over was asked for again")
		}
		latest(t, c)
		if f.count() != 2 || f.asked[1].URL.Query().Has("date") {
			t.Errorf("the latest rates are a copy of their own")
		}
	})
}

func TestADayThatIsHardlyOverIsAskedForAgain(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		f := &fake{status: 200, body: sample}
		c := open(f, &bytes.Buffer{})
		on(t, c, "1999-12-31")
		time.Sleep(13 * time.Hour)
		on(t, c, "1999-12-31")
		synctest.Wait()
		if f.count() != 2 {
			t.Fatalf("asked %d times: a bank may publish its rate a day later", f.count())
		}
		time.Sleep(4 * 24 * time.Hour)
		on(t, c, "1999-12-31")
		synctest.Wait()
		time.Sleep(100 * 24 * time.Hour)
		on(t, c, "1999-12-31")
		synctest.Wait()
		if f.count() != 3 {
			t.Errorf("asked %d times, want once more after it settled", f.count())
		}
	})
}

func TestADayThatIsNoneIsNotAskedFor(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		f := &fake{status: 200, body: sample}
		c := open(f, &bytes.Buffer{})
		for _, day := range []string{"", "soon", "1999-02-30", "1999-1-1", "2000-01-02", "1989-12-01", "1999-11-30&base=EUR"} {
			if _, err := c.On(t.Context(), day); !errors.Is(err, ErrDay) {
				t.Errorf("%q: err = %v", day, err)
			}
		}
		if f.count() != 0 {
			t.Errorf("asked %d times", f.count())
		}
		on(t, c, "2000-01-01")
	})
}

func TestAPastDayThatFailsRestsAlone(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		f := &fake{status: 500}
		c := open(f, &bytes.Buffer{})
		for range 3 {
			if _, err := c.On(t.Context(), "1999-11-30"); !errors.Is(err, ErrUnavailable) {
				t.Fatalf("err = %v", err)
			}
		}
		if f.count() != 1 {
			t.Errorf("asked %d times within the rest", f.count())
		}
		f.set(func(f *fake) { f.status, f.body = 200, sample })
		on(t, c, "1999-10-31")
		time.Sleep(failureBackoff)
		on(t, c, "1999-11-30")
	})
}

func TestTheDaysInMemoryAreBounded(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		c := open(&fake{status: 200, body: sample}, &bytes.Buffer{})
		day := time.Now()
		for range maxDays + 50 {
			day = day.AddDate(0, 0, -1)
			on(t, c, day.Format(time.DateOnly))
		}
		if len(c.days) != maxDays {
			t.Errorf("%d days are kept", len(c.days))
		}
	})
}
