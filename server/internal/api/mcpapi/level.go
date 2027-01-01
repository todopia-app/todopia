package mcpapi

import (
	"context"
	"net/http"

	"github.com/google/uuid"
	"github.com/modelcontextprotocol/go-sdk/mcp"

	"todopia/server/internal/api/billingapi"
	"todopia/server/internal/assistants/tools"
	"todopia/server/internal/platform/db/q"
)

// The one gate of the assistants' level (ADR 0110): AI assistants, and Raycast, which signs in as one, are the full
// version's. An account at the Chill level connects none (fullVersion, the consent page's Allow) and the tools of those
// it has connected answer chillText instead of working (gateTools); nothing is disconnected, so they work again with the
// full version. An account without any access keeps what it had: reading, and writes the engine refuses.

// chillText is what a tool answers at the Chill level; the assistant tells it to the person.
const chillText = "AI assistants are part of the full version, and this account has Chill. Nothing was read or changed. " +
	"The connection stays: it works again once the full version is bought in Settings, under Plan."

// gateTools puts the gate before every tool call of s. The list of the tools stays readable, so a client does not take
// the connection for a broken one.
func (a *api) gateTools(s *mcp.Server) {
	s.AddReceivingMiddleware(func(next mcp.MethodHandler) mcp.MethodHandler {
		return func(ctx context.Context, method string, req mcp.Request) (mcp.Result, error) {
			call, ok := req.(*mcp.CallToolRequest)
			if !ok {
				return next(ctx, method, req)
			}
			c, err := tools.CallerFrom(call)
			if err != nil {
				return nil, err
			}
			chill, err := billingapi.AtChill(ctx, q.New(a.d.DB), c.WorkspaceID, a.d.Now())
			if err != nil {
				a.d.Log.ErrorContext(ctx, "mcpapi: read the level", "workspace", c.WorkspaceID, "error", err)
				return nil, errVerify
			}
			if chill {
				return &mcp.CallToolResult{IsError: true, Content: []mcp.Content{&mcp.TextContent{Text: chillText}}}, nil
			}
			return next(ctx, method, req)
		}
	})
}

// fullVersion refuses a new connection at the Chill level: 402 full_version.
func (a *api) fullVersion(w http.ResponseWriter, r *http.Request, ws uuid.UUID) bool {
	chill, err := billingapi.AtChill(r.Context(), q.New(a.d.DB), ws, a.d.Now())
	switch {
	case err != nil:
		a.fail(r, "consent: read the level", err)
		writeError(w, http.StatusInternalServerError, "connect_failed")
		return false
	case chill:
		writeError(w, http.StatusPaymentRequired, "full_version")
		return false
	}
	return true
}
