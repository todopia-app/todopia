package push

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"sync"
	"time"
)

// Capture is the dev and e2e transport (TP_PUSH_CAPTURE_FILE, spec A38): each send appends one JSON
// line {"endpoint", "payload" (the payload object as is), "ttl" (seconds), "urgency", "topic"} to a
// file instead of reaching a push service. Config refuses it when TP_ENV=prod.
type Capture struct {
	path string
	mu   sync.Mutex // serializes appends, so concurrent sends never interleave
}

// NewCapture returns a Capture appending to path (created with mode 0600 on the first send).
func NewCapture(path string) *Capture { return &Capture{path: path} }

// Send appends t's endpoint, payload (which must be JSON) and o as one line; it refuses what WebPush
// refuses before any request (an oversized payload, a negative TTL, a bad Topic).
func (c *Capture) Send(_ context.Context, t Target, payload []byte, o Options) error {
	// The same refusals as WebPush, so dev and e2e fail like production.
	if err := check(payload, o); err != nil {
		return err
	}
	line, err := json.Marshal(struct {
		Endpoint string          `json:"endpoint"`
		Payload  json.RawMessage `json:"payload"`
		TTL      int             `json:"ttl"`
		Urgency  string          `json:"urgency"`
		Topic    string          `json:"topic"`
	}{t.Endpoint, payload, int(o.TTL / time.Second), o.Urgency, o.Topic})
	if err != nil {
		return fmt.Errorf("push capture: %w", err)
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	f, err := os.OpenFile(c.path, os.O_APPEND|os.O_CREATE|os.O_WRONLY, 0o600)
	if err != nil {
		return fmt.Errorf("push capture: %w", err)
	}
	if _, err := f.Write(append(line, '\n')); err != nil {
		_ = f.Close()
		return fmt.Errorf("push capture: %w", err)
	}
	return f.Close()
}
