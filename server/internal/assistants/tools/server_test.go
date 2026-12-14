package tools

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"log/slog"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/modelcontextprotocol/go-sdk/auth"
	"github.com/modelcontextprotocol/go-sdk/mcp"

	"todopia/server/internal/platform/ratelimit"
)

// The handler answers a refusal as itself, never the error that wraps it (its prefix is todopia's, not the person's
// words); errInternal, bare or wrapped, is a failure: logged as an error, answered as itself.
func TestHandlerAnswersTheRefusalItself(t *testing.T) {
	var log bytes.Buffer
	ts := &toolset{d: Deps{Log: slog.New(slog.NewTextHandler(&log, nil)), Now: time.Now}}
	req := &mcp.CallToolRequest{Extra: &mcp.RequestExtra{TokenInfo: &auth.TokenInfo{Extra: map[string]any{
		CallerKey: Caller{UserID: uuid.New(), WorkspaceID: uuid.New(), Write: true}}}}}
	plain := &refusal{msg: "Plain words."}
	for _, c := range []struct {
		name    string
		err     error
		want    error
		outcome string
	}{
		{"a wrapped refusal", fmt.Errorf("create_tasks: %w", plain), plain, "outcome=refused"},
		{"errInternal", errInternal, errInternal, "outcome=error"},
		{"a wrapped errInternal", fmt.Errorf("create_tasks: %w", errInternal), errInternal, "outcome=error"},
		{"a failure", errors.New("database gone"), errInternal, "outcome=error"},
	} {
		log.Reset()
		h := handler(ts, "x", true, func(context.Context, Caller, struct{}) (struct{}, error) { return struct{}{}, c.err })
		_, _, err := h(context.Background(), req, struct{}{})
		if err != c.want {
			t.Errorf("%s: answered %v, want %v", c.name, err, c.want)
		}
		if !strings.Contains(log.String(), c.outcome) {
			t.Errorf("%s: logged %q, want %s", c.name, log.String(), c.outcome)
		}
	}
}

// Whether a tool writes is its own annotations' say, whatever registers it: a tool that is not read-only (or carries no
// annotations) refuses a view-only grant and spends assistants.write besides assistants.call; a read tool spends the
// call limit alone.
func TestWriteChecksFollowTheAnnotations(t *testing.T) {
	now := time.Date(2026, 12, 13, 10, 0, 0, 0, time.UTC)
	for _, c := range []struct {
		name  string
		tool  *mcp.Tool
		write bool
	}{
		{"a read tool", readTool("r", "Read", "Reads."), false},
		{"a write tool", writeTool("w", "Write", "Writes.", false), true},
		{"a destructive write tool", writeTool("d", "Delete", "Deletes.", true), true},
		{"a tool without annotations", &mcp.Tool{Name: "n", Title: "None", Description: "Says nothing."}, true},
	} {
		t.Run(c.name, func(t *testing.T) {
			ts := &toolset{d: Deps{Log: slog.New(slog.DiscardHandler), Now: time.Now, Limits: ratelimit.New(func() time.Time { return now })}}
			h := toolHandler(ts, c.tool, func(context.Context, Caller, struct{}) (struct{}, error) { return struct{}{}, nil })
			call := func(write bool) error {
				req := &mcp.CallToolRequest{Extra: &mcp.RequestExtra{TokenInfo: &auth.TokenInfo{Extra: map[string]any{
					CallerKey: Caller{UserID: uuid.MustParse("01938c3e-0000-7000-8000-000000000001"), WorkspaceID: uuid.New(), Write: write}}}}}
				_, _, err := h(context.Background(), req, struct{}{})
				return err
			}
			if err := call(false); (err == errViewOnly) != c.write {
				t.Fatalf("a view-only grant: %v", err)
			}
			for i := range 29 { // the view-only call above spent the call limit only
				if err := call(true); err != nil {
					t.Fatalf("call %d: %v", i+2, err)
				}
			}
			if err := call(true); err != nil {
				t.Fatalf("the 30th write: %v", err)
			}
			err := call(true)
			if limited := err != nil && strings.HasPrefix(err.Error(), "Too many requests"); limited != c.write {
				t.Fatalf("the 31st call: %v; limited by assistants.write: %v, want %v", err, limited, c.write)
			}
		})
	}
}

// A tool's work that panics fails that call alone (ruling R38): the handler recovers it, logs one error record with
// the tool, the account and the stack — the panic's value only when it is the runtime's own (a nil pointer, say),
// never a value that might carry the person's text — and answers errInternal.
func TestHandlerRecoversAPanic(t *testing.T) {
	var log bytes.Buffer
	ts := &toolset{d: Deps{Log: slog.New(slog.NewTextHandler(&log, nil)), Now: time.Now}}
	user := uuid.New()
	req := &mcp.CallToolRequest{Extra: &mcp.RequestExtra{TokenInfo: &auth.TokenInfo{Extra: map[string]any{
		CallerKey: Caller{UserID: user, WorkspaceID: uuid.New(), Write: true}}}}}
	for _, c := range []struct {
		name, want, never string
		work              func()
	}{
		{"a runtime panic", "nil pointer dereference", "", func() {
			var m map[string]*struct{ x int }
			_ = m["x"].x
		}},
		{"a panic with a value", "string", "Buy milk", func() { panic("Buy milk") }},
	} {
		log.Reset()
		h := handler(ts, "undo_change", true, func(context.Context, Caller, struct{}) (struct{}, error) {
			c.work()
			return struct{}{}, nil
		})
		_, _, err := h(context.Background(), req, struct{}{})
		if err != errInternal {
			t.Errorf("%s: answered %v, want errInternal", c.name, err)
		}
		got := log.String()
		if strings.Count(got, "level=ERROR") != 1 || strings.Count(got, "\n") != 1 || !strings.Contains(got, "tool=undo_change") ||
			!strings.Contains(got, "user="+user.String()) || !strings.Contains(got, "outcome=panic") || !strings.Contains(got, "stack=") ||
			!strings.Contains(got, c.want) || (c.never != "" && strings.Contains(got, c.never)) {
			t.Errorf("%s: logged %q, want one error record with the tool, the account, %q and the stack", c.name, got, c.want)
		}
	}
}
