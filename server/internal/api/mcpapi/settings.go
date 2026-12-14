package mcpapi

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"net/http"
	"slices"
	"time"

	"github.com/google/uuid"

	"todopia/server/internal/assistants/actions"
	"todopia/server/internal/identity/grant"
	"todopia/server/internal/identity/session"
	pb "todopia/server/internal/platform/pb/todopia/sync/v1"
	"todopia/server/internal/platform/ratelimit"
)

// Activation records the funnel's goal of an account's first connected assistant (growth/funnel.Recorder).
type Activation interface {
	AssistantConnected(ctx context.Context, user uuid.UUID) error
}

// undoRule limits the Settings undo per account: an undo is a push through the engine, and a person clicks one at a
// time.
var undoRule = ratelimit.Rule{Name: "assistants.undo", Burst: 30, Per: time.Minute}

// actionsPage is how many actions a page of Settings' Recent changes holds.
const actionsPage = 20

// grantView is a connected assistant as Settings lists it.
type grantView struct {
	ID string `json:"id"`
	// Name is the known assistant's name when one matched, else the name the client gave.
	Name string `json:"name"`
	// Known is the known assistant's key, "" when none matched.
	Known string `json:"known"`
	// Native is an app on the person's device (grant.IsNative), not a hosted assistant.
	Native     bool      `json:"native"`
	Write      bool      `json:"write"`
	CreatedAt  time.Time `json:"createdAt"`
	LastUsedAt time.Time `json:"lastUsedAt"`
}

// actionView is one change of an assistant as Settings lists it.
type actionView struct {
	ID        string    `json:"id"`
	Client    string    `json:"client"`
	Known     string    `json:"known"`
	Tool      string    `json:"tool"`
	Summary   string    `json:"summary"`
	Titles    []string  `json:"titles"`
	CreatedAt time.Time `json:"createdAt"`
	Undone    bool      `json:"undone"`
}

// knownLookup finds the known assistant a client id is, by the redirects the client registered (grant.KnownOf judges a
// redirect, and a grant or an action keeps none): with native set, only those native or hosted as wanted. It reads each
// client once. A client the store no longer knows (a document that cannot be fetched again) is none.
type knownLookup struct {
	a     *api
	r     *http.Request
	cache map[string]*grant.Client
}

func (k *knownLookup) of(clientID string, native *bool) (grant.Known, bool) {
	c, seen := k.cache[clientID]
	if !seen {
		got, err := k.a.d.Grants.Client(k.r.Context(), clientID)
		if err == nil {
			c = &got
		} else if !errors.Is(err, grant.ErrNotFound) {
			k.a.fail(k.r, "settings: read client", err)
		}
		k.cache[clientID] = c
	}
	if c == nil {
		return grant.Known{}, false
	}
	for _, redirect := range c.RedirectURIs {
		if native != nil && grant.IsNative(redirect) != *native {
			continue
		}
		if kn, ok := grant.KnownOf(*c, redirect); ok {
			return kn, true
		}
	}
	return grant.Known{}, false
}

// grants answers the account's connected assistants, newest first.
func (a *api) grants(w http.ResponseWriter, r *http.Request) {
	user, _ := session.UserID(r.Context())
	list, err := a.d.Grants.List(r.Context(), user)
	if err != nil {
		a.fail(r, "settings: list grants", err)
		writeError(w, http.StatusInternalServerError, "list_failed")
		return
	}
	k := &knownLookup{a: a, r: r, cache: map[string]*grant.Client{}}
	out := make([]grantView, 0, len(list))
	for _, g := range list {
		native := !g.Hosted
		v := grantView{
			ID: g.ID.String(), Name: g.ClientName, Native: native, Write: slices.Contains(g.Scopes, grant.ScopeWrite),
			CreatedAt: g.CreatedAt, LastUsedAt: g.LastUsedAt,
		}
		if kn, ok := k.of(g.ClientID, &native); ok {
			v.Name, v.Known = kn.Name, kn.Key
		}
		out = append(out, v)
	}
	writeJSON(w, http.StatusOK, out)
}

// disconnect revokes the account's grant and its tokens; unknown or another account's is 404 not_found.
func (a *api) disconnect(w http.ResponseWriter, r *http.Request) {
	id, err := uuid.Parse(r.PathValue("id"))
	if err != nil {
		writeError(w, http.StatusNotFound, "not_found")
		return
	}
	user, _ := session.UserID(r.Context())
	switch err := a.d.Grants.Revoke(r.Context(), a.d.DB, user, id); {
	case err == nil:
		w.WriteHeader(http.StatusNoContent)
	case errors.Is(err, grant.ErrNotFound):
		writeError(w, http.StatusNotFound, "not_found")
	default:
		a.fail(r, "settings: revoke", err)
		writeError(w, http.StatusInternalServerError, "disconnect_failed")
	}
}

// cursorJSON is the opaque cursor's content: the last entry's created_at (microseconds, Postgres' precision) and id.
type cursorJSON struct {
	T int64     `json:"t"`
	I uuid.UUID `json:"i"`
}

func encodeCursor(e actions.Entry) string {
	raw, _ := json.Marshal(cursorJSON{T: e.CreatedAt.UnixMicro(), I: e.ID})
	return base64.RawURLEncoding.EncodeToString(raw)
}

func decodeCursor(s string) (*actions.Cursor, bool) {
	raw, err := base64.RawURLEncoding.DecodeString(s)
	if err != nil {
		return nil, false
	}
	var c cursorJSON
	if err := json.Unmarshal(raw, &c); err != nil || c.I == uuid.Nil {
		return nil, false
	}
	return &actions.Cursor{CreatedAt: time.UnixMicro(c.T).UTC(), ID: c.I}, true
}

// actionsList answers one page of the account's actions of the last 30 days, newest first: {"actions", "next"}, next
// the opaque cursor of the page after it ("" at the end). A malformed cursor is 400 bad_cursor.
func (a *api) actionsList(w http.ResponseWriter, r *http.Request) {
	var after *actions.Cursor
	if s := r.URL.Query().Get("cursor"); s != "" {
		var ok bool
		if after, ok = decodeCursor(s); !ok {
			writeError(w, http.StatusBadRequest, "bad_cursor")
			return
		}
	}
	user, _ := session.UserID(r.Context())
	// One more than a page tells whether another follows.
	rows, err := actions.Page(r.Context(), a.d.DB, user, a.d.Now().Add(-actions.Window), after, actionsPage+1)
	if err != nil {
		a.fail(r, "settings: list actions", err)
		writeError(w, http.StatusInternalServerError, "list_failed")
		return
	}
	next := ""
	if len(rows) > actionsPage {
		rows = rows[:actionsPage]
		next = encodeCursor(rows[actionsPage-1])
	}
	k := &knownLookup{a: a, r: r, cache: map[string]*grant.Client{}}
	out := make([]actionView, 0, len(rows))
	for _, e := range rows {
		v := actionView{
			ID: e.ID.String(), Client: e.ClientName, Tool: e.Tool, Summary: e.Summary, Titles: e.Titles,
			CreatedAt: e.CreatedAt, Undone: e.UndoneAt != nil,
		}
		if v.Titles == nil {
			v.Titles = []string{}
		}
		if kn, ok := k.of(e.ClientID, nil); ok {
			v.Client, v.Known = kn.Name, kn.Key
		}
		out = append(out, v)
	}
	writeJSON(w, http.StatusOK, struct {
		Actions []actionView `json:"actions"`
		Next    string       `json:"next"`
	}{out, next})
}

// refusalView is an item an undo could not put back, in plain words.
type refusalView struct {
	Title  string `json:"title"`
	Reason string `json:"reason"`
}

// reasonOf says in plain words why the engine refused to put an item back; the reject's own message names ids.
func reasonOf(c pb.RejectCode) string {
	switch c {
	case pb.RejectCode_REJECT_CODE_DELETED, pb.RejectCode_REJECT_CODE_NOT_FOUND:
		return "It was removed since, or what it belongs to was."
	case pb.RejectCode_REJECT_CODE_DEPTH_EXCEEDED:
		return "It would sit too deep in its list."
	case pb.RejectCode_REJECT_CODE_CYCLE:
		return "It would end up inside itself."
	case pb.RejectCode_REJECT_CODE_INBOX_IMMUTABLE:
		return "Inbox cannot be changed that way."
	case pb.RejectCode_REJECT_CODE_HAS_CHILDREN:
		return "It still holds other items."
	case pb.RejectCode_REJECT_CODE_QUOTA_EXCEEDED:
		return "Your storage is full."
	default:
		return "It cannot be put back as it was."
	}
}

// undo undoes the account's action as Settings does (any assistant's): {"undone","kept","keptTitles","keptKind"}.
// already_undone is 409, too_old 410, payment_required 402, refused 409 with the reasons, an unknown or another
// account's action 404 not_found. Limit assistants.undo, per account.
func (a *api) undo(w http.ResponseWriter, r *http.Request) {
	id, err := uuid.Parse(r.PathValue("id"))
	if err != nil {
		writeError(w, http.StatusNotFound, "not_found")
		return
	}
	user, _ := session.UserID(r.Context())
	if a.d.Limits != nil {
		if ok, wait := a.d.Limits.Allow(ratelimit.Check{Rule: undoRule, Key: user.String()}); !ok {
			tooMany(w, wait)
			return
		}
	}
	out, err := actions.Undo(r.Context(), a.d.DB, a.d.Engine, a.d.Now(), user, id, actions.Only{})
	var refused *actions.RefusedError
	switch {
	case err == nil:
		kind := ""
		switch out.KeptKind {
		case pb.EntityKind_ENTITY_KIND_TASK:
			kind = "task"
		case pb.EntityKind_ENTITY_KIND_LIST:
			kind = "list"
		case pb.EntityKind_ENTITY_KIND_TAG:
			kind = "tag"
		}
		titles := out.KeptTitles
		if titles == nil {
			titles = []string{}
		}
		writeJSON(w, http.StatusOK, map[string]any{"undone": out.Undone, "kept": out.Kept, "keptTitles": titles, "keptKind": kind})
	case errors.Is(err, actions.ErrNotYours):
		writeError(w, http.StatusNotFound, "not_found")
	case errors.Is(err, actions.ErrAlreadyUndone):
		writeError(w, http.StatusConflict, "already_undone")
	case errors.Is(err, actions.ErrTooOld):
		writeError(w, http.StatusGone, "too_old")
	case errors.Is(err, actions.ErrPaymentRequired):
		writeError(w, http.StatusPaymentRequired, "payment_required") // billingapi.PaymentRequired's body
	case errors.As(err, &refused):
		// The engine's messages name ids: logged, never shown.
		a.d.Log.WarnContext(r.Context(), "mcpapi: undo refused", "error", err)
		reasons := make([]refusalView, len(refused.Refused))
		for i, f := range refused.Refused {
			reasons[i] = refusalView{Title: f.Title, Reason: reasonOf(f.Code)}
		}
		writeJSON(w, http.StatusConflict, map[string]any{"error": "refused", "reasons": reasons})
	case errors.Is(err, actions.ErrTooLarge):
		writeError(w, http.StatusConflict, "too_large")
	default:
		a.fail(r, "settings: undo", err)
		writeError(w, http.StatusInternalServerError, "undo_failed")
	}
}

// settings mounts Settings → AI assistants' routes: the session, no-store, and the Origin of the web app on writes.
func (a *api) settings(mux *http.ServeMux) {
	read := func(h http.HandlerFunc) http.Handler { return noStore(session.Require(h)) }
	write := func(h http.HandlerFunc) http.Handler { return noStore(session.Require(a.origin(h))) }
	mux.Handle("GET /api/assistants/grants", read(a.grants))
	mux.Handle("DELETE /api/assistants/grants/{id}", write(a.disconnect))
	mux.Handle("GET /api/assistants/actions", read(a.actionsList))
	if a.d.Engine != nil {
		mux.Handle("POST /api/assistants/actions/{id}/undo", write(a.undo))
	}
}
