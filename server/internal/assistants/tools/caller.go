package tools

import (
	"errors"

	"github.com/google/uuid"
	"github.com/modelcontextprotocol/go-sdk/mcp"
)

// Caller is who calls a tool: the grant of the request's access token, which api/mcpapi's verifier puts in the token's
// info (auth.TokenInfo.Extra[CallerKey]).
type Caller struct {
	GrantID, UserID, WorkspaceID uuid.UUID
	// ClientID and ClientName are the assistant's, as the grant stores them.
	ClientID, ClientName string
	// Known is the known assistant's key the consent page showed (Grant.Known), "" when none.
	Known string
	// Write is the grant's tasks:write scope.
	Write bool
	// Hosted is the grant's: a hosted assistant (one grant per account, replaced on reconnect) undoes the changes of
	// every connection of its client and, with a Known key, of every client recorded under it (a vendor may register
	// a new client on each connection, ruling R51); one on a computer only its own connection's (undo_change).
	Hosted bool
	// Zone is the browser's IANA zone at Allow, "" when unknown (ResolveZone's third choice).
	Zone string
}

// CallerKey is the Caller's key in auth.TokenInfo.Extra.
const CallerKey = "caller"

var errNoCaller = errors.New("tools: the request carries no caller")

// CallerFrom returns the Caller of a tool call; an error when the request did not pass api/mcpapi's verifier.
func CallerFrom(req *mcp.CallToolRequest) (Caller, error) {
	if req == nil || req.Extra == nil || req.Extra.TokenInfo == nil {
		return Caller{}, errNoCaller
	}
	c, ok := req.Extra.TokenInfo.Extra[CallerKey].(Caller)
	if !ok || c.UserID == uuid.Nil || c.WorkspaceID == uuid.Nil {
		return Caller{}, errNoCaller
	}
	return c, nil
}
