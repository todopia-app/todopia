package log

import (
	"bytes"
	"encoding/json"
	"log/slog"
	"strings"
	"testing"
)

func TestNewJSONInProd(t *testing.T) {
	var buf bytes.Buffer
	New(&buf, slog.LevelInfo, "prod").Info("hello")
	var m map[string]any
	if err := json.Unmarshal(buf.Bytes(), &m); err != nil {
		t.Fatalf("not JSON: %v: %q", err, buf.String())
	}
	if m["msg"] != "hello" {
		t.Fatalf("msg = %v", m["msg"])
	}
}

func TestNewTextInDev(t *testing.T) {
	var buf bytes.Buffer
	New(&buf, slog.LevelInfo, "dev").Info("hello")
	out := buf.String()
	if json.Valid(buf.Bytes()) || !strings.Contains(out, "msg=hello") {
		t.Fatalf("expected text output, got %q", out)
	}
}
