// Package umami sends events to a self-hosted Umami (funnel analytics spec §5.2): a bounded queue
// and one worker that POSTs each event to Umami's /api/send. Sending never blocks the caller and
// never fails it: a full queue or an unreachable Umami drops the event and logs it (at most once
// a minute). The package knows nothing about accounts or channels.
package umami

import (
	"bytes"
	"cmp"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"sync"
	"time"
)

// ServerUserAgent is the User-Agent of an event that no browser sent (a webhook, a sync push). Umami drops an event
// whose User-Agent its bot check (isbot) flags, and "todopia-server/1" was flagged (the word "server"): this one passes
// Umami 3.5's check, and scripts' funnel walk (web/scripts/funnel-walk.mjs) fails if a goal stops arriving.
const ServerUserAgent = "Mozilla/5.0 (X11; Linux x86_64) todopia/1"

// ClientIPHeader carries the visitor's address to Umami, which reads it through its
// CLIENT_IP_HEADER setting (deploy/umami.env.example, docker-compose.yml).
const ClientIPHeader = "X-TP-Client-IP"

const (
	defaultQueue   = 1024
	defaultTimeout = 5 * time.Second
	logEvery       = time.Minute
)

// Config is where events go. A Sender with an empty URL is off.
type Config struct {
	// URL is Umami's origin (no trailing slash); WebsiteID the website's id there; Hostname the
	// site's host the events are counted under (todopia.app).
	URL, WebsiteID, Hostname string
	// Client posts the events; nil = a client with Timeout.
	Client *http.Client
	// Queue is the queue's capacity (default 1 024); Timeout one POST's (default 5 s).
	Queue   int
	Timeout time.Duration
}

// Event is one pageview (no Name) or named event. IP and UserAgent are the visitor's, when a
// browser request carried the event; empty UserAgent = ServerUserAgent.
type Event struct {
	Name, URL, Referrer, Title, Screen, Language string
	Data                                         map[string]any
	IP, UserAgent                                string
	// Hostname is the site the event is counted under; empty = Config.Hostname.
	Hostname string
}

// Sender queues events and posts them from one goroutine. A nil *Sender is off: every method is a
// no-op.
type Sender struct {
	cfg  Config
	log  *slog.Logger
	q    chan Event
	done chan struct{}

	mu     sync.RWMutex // guards closed against Send racing Close
	closed bool

	logMu   sync.Mutex
	lastLog time.Time
	dropped int
}

// New starts a Sender, or returns nil (off) when cfg.URL is empty.
func New(cfg Config, log *slog.Logger) *Sender {
	if cfg.URL == "" {
		return nil
	}
	if cfg.Queue <= 0 {
		cfg.Queue = defaultQueue
	}
	if cfg.Timeout <= 0 {
		cfg.Timeout = defaultTimeout
	}
	if cfg.Client == nil {
		cfg.Client = &http.Client{Timeout: cfg.Timeout}
	}
	if log == nil {
		log = slog.Default()
	}
	s := &Sender{cfg: cfg, log: log, q: make(chan Event, cfg.Queue), done: make(chan struct{})}
	go s.run()
	return s
}

// Send queues e without blocking; a full queue (or a closed Sender) drops it.
func (s *Sender) Send(e Event) {
	if s == nil {
		return
	}
	s.mu.RLock()
	defer s.mu.RUnlock()
	if s.closed {
		return
	}
	select {
	case s.q <- e:
	default:
		s.warn("umami: queue full, event dropped", nil)
	}
}

// Close stops taking events and waits up to timeout for the queued ones to be sent; what is left
// then is dropped.
func (s *Sender) Close(timeout time.Duration) {
	if s == nil {
		return
	}
	s.mu.Lock()
	if !s.closed {
		s.closed = true
		close(s.q)
	}
	s.mu.Unlock()
	select {
	case <-s.done:
	case <-time.After(timeout):
		s.log.Warn("umami: close timed out, queued events dropped", "left", len(s.q))
	}
}

func (s *Sender) run() {
	defer close(s.done)
	for e := range s.q {
		if err := s.post(e); err != nil {
			s.warn("umami: send failed", err)
		}
	}
}

type payload struct {
	Website  string         `json:"website"`
	Hostname string         `json:"hostname,omitempty"`
	URL      string         `json:"url,omitempty"`
	Referrer string         `json:"referrer,omitempty"`
	Title    string         `json:"title,omitempty"`
	Screen   string         `json:"screen,omitempty"`
	Language string         `json:"language,omitempty"`
	Name     string         `json:"name,omitempty"`
	Data     map[string]any `json:"data,omitempty"`
}

func (s *Sender) post(e Event) error {
	body, err := json.Marshal(struct {
		Type    string  `json:"type"`
		Payload payload `json:"payload"`
	}{"event", payload{
		Website: s.cfg.WebsiteID, Hostname: cmp.Or(e.Hostname, s.cfg.Hostname), URL: e.URL, Referrer: e.Referrer, Title: e.Title,
		Screen: e.Screen, Language: e.Language, Name: e.Name, Data: e.Data,
	}})
	if err != nil {
		return fmt.Errorf("encode: %w", err)
	}
	ctx, cancel := context.WithTimeout(context.Background(), s.cfg.Timeout)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, s.cfg.URL+"/api/send", bytes.NewReader(body))
	if err != nil {
		return err
	}
	req.Header.Set("Content-Type", "application/json")
	ua := e.UserAgent
	if ua == "" {
		ua = ServerUserAgent
	}
	req.Header.Set("User-Agent", ua)
	if e.IP != "" {
		req.Header.Set(ClientIPHeader, e.IP)
	}
	resp, err := s.cfg.Client.Do(req)
	if err != nil {
		return err
	}
	_, _ = io.Copy(io.Discard, io.LimitReader(resp.Body, 4096)) // drain so the connection is reused
	if err := resp.Body.Close(); err != nil {
		return err
	}
	if resp.StatusCode/100 != 2 {
		return fmt.Errorf("status %d", resp.StatusCode)
	}
	return nil
}

// warn logs a dropped or failed event at most once a minute, with the count since the last line.
func (s *Sender) warn(msg string, err error) {
	s.logMu.Lock()
	defer s.logMu.Unlock()
	s.dropped++
	now := time.Now()
	if now.Sub(s.lastLog) < logEvery {
		return
	}
	attrs := []any{"events", s.dropped}
	if err != nil {
		attrs = append(attrs, "err", err)
	}
	s.log.Warn(msg, attrs...)
	s.lastLog, s.dropped = now, 0
}
