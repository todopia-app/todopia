package metno

import (
	"container/list"
	"slices"
	"sync"
	"time"
)

// maxPoints is how many forecast points the cache holds (spec §7: a shared in-memory cache).
const maxPoints = 4096

// point is a coordinate pair rounded to 2 decimals, in hundredths of a degree: the cache key.
type point struct{ lat, lon int }

// entry is the last response of one point.
type entry struct {
	key          point
	steps        []Step
	fetched      time.Time // when the steps were fetched, or confirmed by a 304
	lastModified string    // MET's Last-Modified, sent back as If-Modified-Since
	nextFetch    time.Time // not before: the later of Expires and fetched + the terms' minimum
}

// cache is an LRU of entries. The clock lives in the Client; the cache only orders.
type cache struct {
	mu  sync.Mutex
	max int
	ll  *list.List // front = most recently used; values are *entry
	m   map[point]*list.Element
	bad map[point]failure
}

// failure is an upstream failure remembered for a point until its time.
type failure struct {
	until time.Time
	err   error
}

func newCache(max int) *cache {
	return &cache{max: max, ll: list.New(), m: map[point]*list.Element{}, bad: map[point]failure{}}
}

// get returns a copy of the point's entry and marks it used.
func (c *cache) get(k point) (entry, bool) {
	c.mu.Lock()
	defer c.mu.Unlock()
	el, ok := c.m[k]
	if !ok {
		return entry{}, false
	}
	c.ll.MoveToFront(el)
	return *el.Value.(*entry), true
}

// put stores the entry, evicting the least recently used when full.
func (c *cache) put(e entry) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if el, ok := c.m[e.key]; ok {
		*el.Value.(*entry) = e
		c.ll.MoveToFront(el)
		return
	}
	c.m[e.key] = c.ll.PushFront(&e)
	for c.ll.Len() > c.max {
		last := c.ll.Back()
		c.ll.Remove(last)
		delete(c.m, last.Value.(*entry).key)
	}
}

// fail remembers err for the point until the time. Failures already spent at now are dropped when the map
// outgrows the cache, which bounds it.
func (c *cache) fail(k point, now, until time.Time, err error) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if len(c.bad) >= c.max {
		for p, f := range c.bad {
			if !now.Before(f.until) {
				delete(c.bad, p)
			}
		}
		if len(c.bad) >= c.max { // none was spent: drop one to stay bounded
			for p := range c.bad {
				delete(c.bad, p)
				break
			}
		}
	}
	c.bad[k] = failure{until: until, err: err}
}

// failed returns the point's remembered failure while it lasts; a RetryError comes back with
// the wait that is left.
func (c *cache) failed(k point, now time.Time) error {
	c.mu.Lock()
	defer c.mu.Unlock()
	f, ok := c.bad[k]
	if !ok {
		return nil
	}
	if !now.Before(f.until) {
		delete(c.bad, k)
		return nil
	}
	if _, isRetry := f.err.(*RetryError); isRetry {
		return &RetryError{RetryAfter: f.until.Sub(now)}
	}
	return f.err
}

// forecast returns the entry as a Forecast with its own copy of the steps.
func (e entry) forecast() Forecast {
	return Forecast{Steps: slices.Clone(e.steps), Fetched: e.fetched, Expires: e.nextFetch}
}

// carryWindow is how far before a new response's first step the steps of earlier responses are kept: MET's
// series starts at the current hour, and a day's summary needs the hours already gone.
const carryWindow = 24 * time.Hour

// carry returns steps preceded by the steps of prev that are earlier than steps' first one and no older
// than carryWindow before it. The result is a new slice; neither argument is modified.
func carry(prev, steps []Step) []Step {
	if len(steps) == 0 {
		return steps
	}
	first := steps[0].At
	from := slices.IndexFunc(prev, func(s Step) bool { return !s.At.Before(first.Add(-carryWindow)) })
	if from < 0 {
		return steps
	}
	to := slices.IndexFunc(prev[from:], func(s Step) bool { return !s.At.Before(first) })
	if to < 0 {
		to = len(prev) - from
	}
	if to == 0 {
		return steps
	}
	out := make([]Step, 0, to+len(steps))
	out = append(out, prev[from:from+to]...)
	return append(out, steps...)
}
