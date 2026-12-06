package coverapi

import (
	"container/list"
	"sync"
	"time"
)

// cacheKey names one search answer: the normalized query and the page (A20).
type cacheKey struct {
	q    string
	page int
}

type cacheEntry struct {
	key  cacheKey
	body []byte // the encoded response
	at   time.Time
}

// cache is an LRU of encoded search answers with a TTL (A20). It is safe for concurrent use.
// It lives in the process: a second server instance has its own (the ADR 0002 seam).
type cache struct {
	mu    sync.Mutex
	max   int
	ttl   time.Duration
	now   func() time.Time
	order *list.List // front = most recently used
	items map[cacheKey]*list.Element
}

func newCache(max int, ttl time.Duration, now func() time.Time) *cache {
	return &cache{max: max, ttl: ttl, now: now, order: list.New(), items: make(map[cacheKey]*list.Element)}
}

// get returns a fresh entry and marks it used; an expired one is removed.
func (c *cache) get(k cacheKey) ([]byte, bool) {
	c.mu.Lock()
	defer c.mu.Unlock()
	el, ok := c.items[k]
	if !ok {
		return nil, false
	}
	e := el.Value.(*cacheEntry)
	if c.now().Sub(e.at) >= c.ttl {
		c.order.Remove(el)
		delete(c.items, k)
		return nil, false
	}
	c.order.MoveToFront(el)
	return e.body, true
}

// put stores body under k, evicting the least recently used entry beyond max.
func (c *cache) put(k cacheKey, body []byte) {
	c.mu.Lock()
	defer c.mu.Unlock()
	now := c.now()
	if el, ok := c.items[k]; ok {
		e := el.Value.(*cacheEntry)
		e.body, e.at = body, now
		c.order.MoveToFront(el)
		return
	}
	c.items[k] = c.order.PushFront(&cacheEntry{key: k, body: body, at: now})
	for c.order.Len() > c.max {
		last := c.order.Back()
		c.order.Remove(last)
		delete(c.items, last.Value.(*cacheEntry).key)
	}
}
