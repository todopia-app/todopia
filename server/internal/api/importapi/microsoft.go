package importapi

import (
	"context"
	"io"
	"net/http"
	"time"

	"github.com/google/uuid"

	"todopia/server/internal/identity/session"
	"todopia/server/internal/imports/model"
	"todopia/server/internal/imports/pull"
	"todopia/server/internal/platform/ratelimit"
)

// Microsoft To Do (spec docs/specs/2026-12-20-microsoft-todo-import-design.md §5): the browser goes to Microsoft and
// comes back, the account is read while the import screen asks how far it is, and the preview and the import work on
// what was read.

// The status is asked for every second while an account is read; a sign-in is a whole read of it.
var (
	statusRule   = ratelimit.Rule{Name: "importapi.user.status", Burst: 1200, Per: time.Hour}
	connectRule  = ratelimit.Rule{Name: "importapi.user.connect", Burst: 10, Per: time.Hour}
	callbackRule = ratelimit.Rule{Name: "importapi.user.callback", Burst: 20, Per: time.Hour}
)

// backToImport is where the browser lands after Microsoft: the settings screen opens Import on this fragment, and the
// section asks for the status.
const backToImport = "/app/settings#import=microsoft-todo"

// Puller is the read of an account (*pull.Service).
type Puller interface {
	Begin(user, ws uuid.UUID) string
	Finish(ctx context.Context, user uuid.UUID, state, code, msErr string)
	Status(user, ws uuid.UUID) pull.Status
	Open(user, ws uuid.UUID) (io.Reader, bool)
	Forget(user uuid.UUID)
}

// microsoftOn answers 503 microsoft_off when no app is registered.
func (a *api) microsoftOn(w http.ResponseWriter) bool {
	if a.d.Microsoft == nil {
		writeError(w, http.StatusServiceUnavailable, "microsoft_off")
		return false
	}
	return true
}

// microsoftStatus answers where the person's read stands (pull.Status), or {"state":"off"} without a registration:
// the import screen then offers no Microsoft To Do.
func (a *api) microsoftStatus(w http.ResponseWriter, r *http.Request) {
	user, ws, ok := a.member(w, r, "import_failed")
	if !ok {
		return
	}
	if a.d.Microsoft == nil {
		writeJSON(w, http.StatusOK, pull.Status{State: "off"})
		return
	}
	writeJSON(w, http.StatusOK, a.d.Microsoft.Status(user, ws))
}

// microsoftConnect sends the browser to Microsoft's sign-in; a workspace without access is 402 before the person
// allows anything.
func (a *api) microsoftConnect(w http.ResponseWriter, r *http.Request) {
	if !a.microsoftOn(w) {
		return
	}
	user, ws, ok := a.member(w, r, "import_failed")
	if !ok || !a.writable(w, r, ws, "import_failed") {
		return
	}
	http.Redirect(w, r, a.d.Microsoft.Begin(user, ws), http.StatusFound)
}

// microsoftCallback is the return from Microsoft: always back to the import screen, which asks how it went.
func (a *api) microsoftCallback(w http.ResponseWriter, r *http.Request) {
	if !a.microsoftOn(w) {
		return
	}
	if user, signedIn := session.UserID(r.Context()); signedIn {
		if a.d.Limits != nil {
			if ok, wait := a.d.Limits.Allow(ratelimit.Check{Rule: callbackRule, Key: user.String()}); !ok {
				tooMany(w, wait)
				return
			}
		}
		q := r.URL.Query()
		a.d.Microsoft.Finish(r.Context(), user, q.Get("state"), q.Get("code"), q.Get("error"))
	}
	http.Redirect(w, r, backToImport, http.StatusFound)
}

// pulled is the answer that waits for the person, as the one file of its source; 409 not_connected without one.
func (a *api) pulled(w http.ResponseWriter, user, ws uuid.UUID) ([]model.File, bool) {
	if !a.microsoftOn(w) {
		return nil, false
	}
	data, ok := a.d.Microsoft.Open(user, ws)
	if !ok {
		writeError(w, http.StatusConflict, "not_connected")
		return nil, false
	}
	return []model.File{{Reader: data}}, true
}

// microsoftPreview is preview for what was read.
func (a *api) microsoftPreview(w http.ResponseWriter, r *http.Request) {
	user, ws, ok := a.member(w, r, "import_failed")
	if !ok {
		return
	}
	files, ok := a.pulled(w, user, ws)
	if !ok {
		return
	}
	sum, err := a.d.Runner.PreviewFiles(r.Context(), ws, user, model.SourceMicrosoftToDo, files)
	a.previewed(w, r, ws, sum, err, nil)
}

// microsoftImport is importFile for what was read, which is forgotten once it is in.
func (a *api) microsoftImport(w http.ResponseWriter, r *http.Request) {
	user, ws, ok := a.member(w, r, "import_failed")
	if !ok || !a.writable(w, r, ws, "import_failed") {
		return
	}
	files, ok := a.pulled(w, user, ws)
	if !ok {
		return
	}
	ran, err := a.d.Runner.ImportFiles(r.Context(), ws, user, model.SourceMicrosoftToDo, files)
	if err == nil {
		a.d.Microsoft.Forget(user)
	}
	a.imported(w, r, ws, user, ran, err, nil)
}

// microsoftForget drops what was read, or stops the read: the person left.
func (a *api) microsoftForget(w http.ResponseWriter, r *http.Request) {
	user, _, ok := a.member(w, r, "import_failed")
	if !ok {
		return
	}
	if a.d.Microsoft != nil {
		a.d.Microsoft.Forget(user)
	}
	w.WriteHeader(http.StatusNoContent)
}
