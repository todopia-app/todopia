package mcpapi

import (
	"context"
	"errors"
	"log/slog"
	"net/http"
	"time"

	"github.com/modelcontextprotocol/go-sdk/auth"
	"github.com/modelcontextprotocol/go-sdk/mcp"

	"todopia/server/internal/assistants/tools"
	"todopia/server/internal/identity/grant"
)

// errVerify is the 500's text when the grant cannot be read (the SDK writes a verifier's error as the body).
var errVerify = errors.New("temporarily unavailable")

// MCP returns the handler of /mcp: d.Tools over the streamable HTTP transport (stateless, JSON answers) behind the
// bearer check of an assistant's access token, never stored. A missing or refused token is a 401 whose
// WWW-Authenticate names the protected resource's metadata (RFC 9728 §5.1). api/router mounts it outside the session
// middleware: an access token is not a session, and a session is not one.
func MCP(d Deps) http.Handler {
	if d.Log == nil {
		d.Log = slog.Default()
	}
	if d.Now == nil {
		d.Now = time.Now
	}
	a := &api{d: d}
	a.gateTools(d.Tools)
	h := mcp.NewStreamableHTTPHandler(func(*http.Request) *mcp.Server { return d.Tools }, &mcp.StreamableHTTPOptions{
		Stateless: true, JSONResponse: true,
		// The protection is for a local server a web page reaches by DNS rebinding; this one is reached through Caddy (a
		// loopback listener, the public Host) and answers only a bearer token, which a page never holds.
		DisableLocalhostProtection: true,
	})
	return noStore(auth.RequireBearerToken(a.verify, &auth.RequireBearerTokenOptions{
		ResourceMetadataURL: d.Origin + "/.well-known/oauth-protected-resource/mcp",
		// grant.Store.Verify refuses an expired access token, or a grant past its idle expiry, on the store's clock;
		// the middleware's own check, on the wall clock, would be a second clock deciding the same thing.
		AllowMissingExpiration: true,
	})(h))
}

// verify checks an access token on every request (a revoked grant stops at once) and hands the tools its Caller.
func (a *api) verify(ctx context.Context, token string, r *http.Request) (*auth.TokenInfo, error) {
	g, err := a.d.Grants.Verify(ctx, token)
	if errors.Is(err, grant.ErrInvalidToken) {
		return nil, auth.ErrInvalidToken
	}
	if err != nil {
		a.fail(r, "verify access", err)
		return nil, errVerify
	}
	c := tools.Caller{GrantID: g.ID, UserID: g.UserID, WorkspaceID: g.WorkspaceID, ClientID: g.ClientID, ClientName: g.ClientName, Known: g.Known,
		Hosted: g.Hosted, Zone: g.Zone}
	scopes := make([]string, 0, len(g.Scopes))
	for _, s := range g.Scopes {
		scopes = append(scopes, string(s))
		if s == grant.ScopeWrite {
			c.Write = true
		}
	}
	return &auth.TokenInfo{Scopes: scopes, UserID: g.UserID.String(), Extra: map[string]any{tools.CallerKey: c}}, nil
}
