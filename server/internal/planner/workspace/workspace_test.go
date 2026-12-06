package workspace_test

import (
	"testing"

	"github.com/google/uuid"

	"todopia/server/internal/planner/workspace"
)

func TestNewPersonal(t *testing.T) {
	user := uuid.New()
	n := 0
	ids := []uuid.UUID{uuid.New(), uuid.New(), uuid.New()}
	ws, inbox, prefs := workspace.NewPersonal(user, func() uuid.UUID { n++; return ids[n-1] })
	if ws.Kind != "personal" || ws.Name != "Personal" || ws.OwnerID != user || ws.ID != ids[0] {
		t.Errorf("workspace: %+v", ws)
	}
	if inbox.Kind != "inbox" || inbox.Name != "Inbox" || inbox.SortKey != "a1" || inbox.ParentID != nil {
		t.Errorf("inbox: %+v", inbox)
	}
	if inbox.WorkspaceID != ws.ID || inbox.ID != ids[1] {
		t.Errorf("inbox ids: %+v", inbox)
	}
	if prefs.ID != ids[2] || prefs.WorkspaceID != ws.ID || prefs.UserID != user || prefs.DefaultDurationMin != 60 {
		t.Errorf("settings: %+v", prefs)
	}
}
