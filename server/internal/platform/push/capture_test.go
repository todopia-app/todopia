package push

import (
	"bufio"
	"context"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"
)

type captured struct {
	Endpoint string          `json:"endpoint"`
	Payload  json.RawMessage `json:"payload"`
	TTL      int             `json:"ttl"`
	Urgency  string          `json:"urgency"`
	Topic    string          `json:"topic"`
}

func readLines(t *testing.T, path string) []captured {
	t.Helper()
	f, err := os.Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = f.Close() }()
	var out []captured
	sc := bufio.NewScanner(f)
	for sc.Scan() {
		var c captured
		if err := json.Unmarshal(sc.Bytes(), &c); err != nil {
			t.Fatalf("line %q: %v", sc.Text(), err)
		}
		out = append(out, c)
	}
	if err := sc.Err(); err != nil {
		t.Fatal(err)
	}
	return out
}

func TestCaptureWritesOneLinePerSend(t *testing.T) {
	path := filepath.Join(t.TempDir(), "push.jsonl")
	c := NewCapture(path)
	tg := Target{Endpoint: "https://fcm.googleapis.com/fcm/send/abc", P256dh: []byte{4, 1}, Auth: []byte{2}}
	if err := c.Send(context.Background(), tg, []byte(`{"v":1,"title":"Stand-up"}`), Options{TTL: 3599500 * time.Millisecond, Urgency: "high", Topic: "t0p1c"}); err != nil {
		t.Fatal(err)
	}
	if err := c.Send(context.Background(), tg, []byte(`{"v":1,"title":"Second"}`), Options{TTL: time.Minute, Urgency: "high"}); err != nil {
		t.Fatal(err)
	}
	lines := readLines(t, path)
	if len(lines) != 2 {
		t.Fatalf("%d lines, want 2", len(lines))
	}
	first := lines[0]
	if first.Endpoint != tg.Endpoint || first.TTL != 3599 || first.Urgency != "high" || first.Topic != "t0p1c" {
		t.Fatalf("line = %+v", first)
	}
	var p map[string]any
	if err := json.Unmarshal(first.Payload, &p); err != nil || p["title"] != "Stand-up" || p["v"] != float64(1) {
		t.Fatalf("payload = %s (%v), want the payload object", first.Payload, err)
	}
	if string(lines[1].Payload) != `{"v":1,"title":"Second"}` || lines[1].TTL != 60 {
		t.Fatalf("second line = %+v", lines[1])
	}
}

func TestCaptureRefusesAPayloadThatIsNotJSON(t *testing.T) {
	path := filepath.Join(t.TempDir(), "push.jsonl")
	if err := NewCapture(path).Send(context.Background(), Target{Endpoint: "https://x"}, []byte("not json"), Options{}); err == nil {
		t.Fatal("Send = nil, want an error")
	}
	if _, err := os.Stat(path); !os.IsNotExist(err) {
		t.Fatalf("the capture file exists after a refused send (%v)", err)
	}
}

func TestCaptureConcurrentSendsNeverInterleave(t *testing.T) {
	path := filepath.Join(t.TempDir(), "push.jsonl")
	c := NewCapture(path)
	const per = 200
	// A large payload makes an interleaved write show as a broken line.
	big := make([]byte, 3000)
	for i := range big {
		big[i] = 'a' + byte(i%26)
	}
	var wg sync.WaitGroup
	for g := range 2 {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for i := range per {
				payload := fmt.Appendf(nil, `{"g":%d,"i":%d,"pad":%q}`, g, i, big)
				if err := c.Send(context.Background(), Target{Endpoint: fmt.Sprintf("https://e/%d", g)}, payload, Options{TTL: time.Minute}); err != nil {
					t.Error(err)
					return
				}
			}
		}()
	}
	wg.Wait()
	lines := readLines(t, path)
	if len(lines) != 2*per {
		t.Fatalf("%d lines, want %d", len(lines), 2*per)
	}
	seen := map[string]bool{}
	for _, l := range lines {
		var p struct{ G, I int }
		if err := json.Unmarshal(l.Payload, &p); err != nil {
			t.Fatal(err)
		}
		key := fmt.Sprintf("%d/%d", p.G, p.I)
		if seen[key] || l.Endpoint != fmt.Sprintf("https://e/%d", p.G) {
			t.Fatalf("line %s duplicated or mismatched (%s)", key, l.Endpoint)
		}
		seen[key] = true
	}
}

// Dev and e2e fail like production: a payload over MaxPayload is refused.
func TestCaptureRefusesAnOversizedPayload(t *testing.T) {
	path := filepath.Join(t.TempDir(), "push.jsonl")
	payload := fmt.Appendf(nil, `{"pad":%q}`, strings.Repeat("x", MaxPayload-9))
	if len(payload) != MaxPayload+1 {
		t.Fatalf("test payload of %d bytes", len(payload))
	}
	if err := NewCapture(path).Send(context.Background(), Target{Endpoint: "https://x"}, payload, Options{}); err == nil {
		t.Fatal("Send = nil, want an error")
	}
	if _, err := os.Stat(path); !os.IsNotExist(err) {
		t.Fatalf("the capture file exists after a refused send (%v)", err)
	}
	ok := fmt.Appendf(nil, `{"pad":%q}`, strings.Repeat("x", MaxPayload-10))
	if len(ok) != MaxPayload {
		t.Fatalf("test payload of %d bytes", len(ok))
	}
	if err := NewCapture(path).Send(context.Background(), Target{Endpoint: "https://x"}, ok, Options{}); err != nil {
		t.Fatalf("a %d-byte payload: %v", MaxPayload, err)
	}
}
