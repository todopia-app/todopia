// Package workspace builds the personal workspace, its Inbox list and its
// owner's settings row.
package workspace

import (
	"github.com/google/uuid"

	"todopia/server/internal/planner/list"
	"todopia/server/internal/planner/settings"
)

// Workspace is a container of lists and tasks owned by one user.
type Workspace struct {
	ID, OwnerID uuid.UUID
	Name, Kind  string
}

// NewPersonal returns a user's personal workspace together with its Inbox and
// the owner's settings row (defaults). Ids are drawn from newID in that order.
func NewPersonal(userID uuid.UUID, newID func() uuid.UUID) (Workspace, list.List, settings.Settings) {
	ws := Workspace{ID: newID(), OwnerID: userID, Name: "Personal", Kind: "personal"}
	inbox := list.List{ID: newID(), WorkspaceID: ws.ID, Name: "Inbox", SortKey: "a1", Kind: "inbox"}
	return ws, inbox, settings.Defaults(ws.ID, userID, newID())
}
