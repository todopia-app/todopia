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
