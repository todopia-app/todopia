// Package importapi is the HTTP surface of imports (spec docs/specs/2026-11-22-ticktick-import-design.md
// §5.3, §9; docs/specs/2026-12-20-todoist-import-design.md §7): a TickTick backup or Todoist's files
// uploaded to be previewed or imported, the workspace's import runs and the undo of a run. Microsoft To Do, which
// is an account and not a file, is in microsoft.go.
package importapi

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"mime/multipart"
	"net/http"
	"strconv"
	"time"

	"github.com/google/uuid"

	"todopia/server/internal/api/billingapi"
	"todopia/server/internal/identity/session"
	"todopia/server/internal/imports/model"
	"todopia/server/internal/imports/mstodo"
	"todopia/server/internal/imports/plan"
	"todopia/server/internal/imports/run"
	"todopia/server/internal/imports/ticktick"
	"todopia/server/internal/imports/todoist"
	"todopia/server/internal/platform/db/q"
	"todopia/server/internal/platform/ratelimit"
)

const (
	// maxUpload bounds a request body: a backup of at most 20 MB.
	maxUpload = 20 << 20
	// maxModified bounds the text of a part "modified".
	maxModified = 32
)

// Per-user limits (§5.3): 10 previews and 3 imports an hour; an undo spends an import's token; the
// list of runs is a read.
var (
	previewRule = ratelimit.Rule{Name: "importapi.user.preview", Burst: 10, Per: time.Hour}
	importRule  = ratelimit.Rule{Name: "importapi.user.import", Burst: 3, Per: time.Hour}
	runsRule    = ratelimit.Rule{Name: "importapi.user.runs", Burst: 600, Per: time.Hour}
)

// Runner is what the routes call (*run.Runner).
type Runner interface {
	Preview(ctx context.Context, ws, user uuid.UUID, src model.Source, file io.Reader) (plan.Summary, error)
	Import(ctx context.Context, ws, user uuid.UUID, src model.Source, file io.Reader) (run.Run, error)
	PreviewFiles(ctx context.Context, ws, user uuid.UUID, src model.Source, files []model.File) (plan.Summary, error)
	ImportFiles(ctx context.Context, ws, user uuid.UUID, src model.Source, files []model.File) (run.Run, error)
	Runs(ctx context.Context, ws uuid.UUID) ([]run.Run, error)
	Undo(ctx context.Context, ws, user, runID uuid.UUID) (run.UndoResult, error)
}

// Members answers whether a user belongs to a workspace (*engine.Engine).
type Members interface {
	IsMember(ctx context.Context, ws, user uuid.UUID) (bool, error)
}

// Deps are the collaborators of the import routes.
type Deps struct {
	Runner Runner
	Engine Members
	// DB is where the write gate reads the workspace's entitlement (billingapi.Writable): an import
	// and its undo need access (billing spec §5.3).
	DB q.DBTX
	// Now is the write gate's clock (time.Now when nil).
	Now func() time.Time
	// Limits holds the per-user buckets; nil disables the limits.
	Limits *ratelimit.Limiter
	// PublicOrigin is the only Origin accepted on POST.
	PublicOrigin string
	// Microsoft reads a Microsoft To Do account (microsoft.go); nil when no app is registered with Microsoft, and the
	// option does not show. cmd/server never passes a typed nil.
	Microsoft Puller
	// Funnel, when set, is told that an import created rows: the person is activated (funnel
	// analytics spec §5.4); *funnel.Recorder implements it.
	Funnel Activator
	Log    *slog.Logger
}

// Activator marks an account activated (once).
type Activator interface {
	Activated(ctx context.Context, userID uuid.UUID) error
}

// created reports whether an import's summary counts any created list, tag or task.
func created(s plan.Summary) bool {
	c := s.Tasks
	if c.Open+c.Done+c.WontDo+c.Notes+c.Subtasks > 0 {
		return true
	}
	for _, n := range append(append([]plan.Named(nil), s.Lists...), s.Tags...) {
		if !n.Merged {
			return true
		}
	}
	return false
}

type api struct{ d Deps }

// Register mounts the routes on mux, all behind session.Require.
func Register(mux *http.ServeMux, d Deps) {
	if d.Log == nil {
		d.Log = slog.Default()
	}
	if d.Now == nil {
		d.Now = time.Now
	}
	a := &api{d}
	read := func(h http.HandlerFunc, rule ratelimit.Rule) http.Handler {
		return noStore(session.Require(a.limited(h, rule)))
	}
	write := func(h http.HandlerFunc, rule ratelimit.Rule) http.Handler {
		return noStore(session.Require(a.origin(a.limited(h, rule))))
	}
	mux.Handle("POST /api/import/ticktick/preview", write(a.preview, previewRule))
	mux.Handle("POST /api/import/ticktick", write(a.importFile, importRule))
	mux.Handle("POST /api/import/todoist/preview", write(a.previewFiles, previewRule))
	mux.Handle("POST /api/import/todoist", write(a.importFiles, importRule))
	mux.Handle("GET /api/import/microsoft-todo/status", read(a.microsoftStatus, statusRule))
	mux.Handle("GET /api/import/microsoft-todo/connect", read(a.microsoftConnect, connectRule))
	// The return from Microsoft is checked by its state, not by an Origin, and answers a signed-out browser too.
	mux.Handle("GET /api/import/microsoft-todo/callback", noStore(http.HandlerFunc(a.microsoftCallback)))
	mux.Handle("POST /api/import/microsoft-todo/preview", write(a.microsoftPreview, previewRule))
	mux.Handle("POST /api/import/microsoft-todo", write(a.microsoftImport, importRule))
	mux.Handle("DELETE /api/import/microsoft-todo", write(a.microsoftForget, statusRule))
	mux.Handle("GET /api/import/runs", read(a.runs, runsRule))
	mux.Handle("POST /api/import/runs/{id}/undo", write(a.undo, importRule))
}

// noStore marks every answer no-store: session.Require's 401 / 503 included.
func noStore(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")
		next.ServeHTTP(w, r)
	})
}

// origin guards a state-changing route: the Origin must be the public origin, so a cross-site fetch
// cannot act with the user's cookie.
func (a *api) origin(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Origin") != a.d.PublicOrigin {
			writeError(w, http.StatusForbidden, "forbidden_origin")
			return
		}
		next.ServeHTTP(w, r)
	})
}

// limited spends a token of the rule's bucket for the user before the handler runs.
func (a *api) limited(next http.HandlerFunc, rule ratelimit.Rule) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if a.d.Limits != nil {
			user, _ := session.UserID(r.Context())
			if ok, wait := a.d.Limits.Allow(ratelimit.Check{Rule: rule, Key: user.String()}); !ok {
				tooMany(w, wait)
				return
			}
		}
		next(w, r)
	}
}

// member returns the session user and the workspace of the ?ws= parameter, or answers 400
// bad_workspace (missing or not a UUID) or 403 forbidden (not a member). A failing lookup is logged
// and answered 500 with code.
func (a *api) member(w http.ResponseWriter, r *http.Request, code string) (user, ws uuid.UUID, ok bool) {
	user, _ = session.UserID(r.Context())
	ws, err := uuid.Parse(r.URL.Query().Get("ws"))
	if err != nil {
		writeError(w, http.StatusBadRequest, "bad_workspace")
		return user, ws, false
	}
	yes, err := a.d.Engine.IsMember(r.Context(), ws, user)
	switch {
	case err != nil:
		a.fail(w, r, ws, code, err)
		return user, ws, false
	case !yes:
		writeError(w, http.StatusForbidden, "forbidden")
		return user, ws, false
	}
	return user, ws, true
}

// writable answers 402 payment_required when ws has no access (billing spec §5.3), or logs a failing
// read and answers 500 with code; true when the write may go on.
func (a *api) writable(w http.ResponseWriter, r *http.Request, ws uuid.UUID, code string) bool {
	ok, err := billingapi.Writable(r.Context(), q.New(a.d.DB), ws, a.d.Now())
	switch {
	case err != nil:
		a.fail(w, r, ws, code, err)
		return false
	case !ok:
		billingapi.PaymentRequired(w)
		return false
	}
	return true
}

// full answers 402 without the full version, whose imports are (ADR 0110): payment_required without access, full_version
// at the Chill level; or logs a failing read and answers 500 with code. Undoing an import needs access only (writable).
func (a *api) full(w http.ResponseWriter, r *http.Request, ws uuid.UUID, code string) bool {
	ok, err := billingapi.Full(r.Context(), w, q.New(a.d.DB), ws, a.d.Now())
	if err != nil {
		a.fail(w, r, ws, code, err)
	}
	return ok
}

// upload is a request body that remembers the first error its reader failed with, so the 20 MB cap
// is told from any other failure however the multipart reader or the file reader wrap it.
type upload struct {
	io.ReadCloser
	err error
}

func (u *upload) Read(p []byte) (int, error) {
	n, err := u.ReadCloser.Read(p)
	if err != nil && err != io.EOF && u.err == nil {
		u.err = err
	}
	return n, err
}

// tooLarge reports that the body went over the cap.
func (u *upload) tooLarge() bool {
	var mbe *http.MaxBytesError
	return errors.As(u.err, &mbe)
}

// openFile returns the multipart field "file" of the request, streamed (nothing is buffered), and
// the body to ask whether the cap was hit. Without the field (or a multipart body at all) it answers
// 400 no_file, an oversized body 413 too_large.
func (a *api) openFile(w http.ResponseWriter, r *http.Request) (io.Reader, *upload, bool) {
	body := &upload{ReadCloser: http.MaxBytesReader(w, r.Body, maxUpload)}
	r.Body = body
	mr, err := r.MultipartReader()
	for err == nil {
		var part *multipart.Part
		if part, err = mr.NextPart(); err == nil && part.FormName() == "file" {
			return part, body, true
		}
	}
	noFile(w, body)
	return nil, body, false
}

// noFile answers a body without a file: over the cap, or none sent.
func noFile(w http.ResponseWriter, body *upload) {
	if body.tooLarge() {
		writeError(w, http.StatusRequestEntityTooLarge, "too_large")
	} else {
		writeError(w, http.StatusBadRequest, "no_file")
	}
}

// openFiles reads every multipart field "file" of the request into memory (a source of several
// files, a ZIP among them, cannot be read as one stream; the cap bounds them together), with its
// name and the time of the field "modified" before it (Unix milliseconds; none when absent or
// unreadable). Without a file, or when the body breaks off, it answers as openFile does.
func (a *api) openFiles(w http.ResponseWriter, r *http.Request) ([]model.File, *upload, bool) {
	body := &upload{ReadCloser: http.MaxBytesReader(w, r.Body, maxUpload)}
	r.Body = body
	var files []model.File
	var modified time.Time
	mr, err := r.MultipartReader()
	for err == nil {
		var part *multipart.Part
		if part, err = mr.NextPart(); err != nil {
			break
		}
		var data []byte
		switch part.FormName() {
		case "modified":
			if data, err = io.ReadAll(io.LimitReader(part, maxModified)); err == nil {
				if ms, bad := strconv.ParseInt(string(data), 10, 64); bad == nil && ms > 0 {
					modified = time.UnixMilli(ms)
				}
			}
		case "file":
			if data, err = io.ReadAll(part); err == nil {
				files = append(files, model.File{Reader: bytes.NewReader(data), Name: part.FileName(), Modified: modified})
				modified = time.Time{}
			}
		}
	}
	if len(files) == 0 || err != io.EOF { // exactly io.EOF: every part was read (net/http fails a body cut short with another)
		noFile(w, body)
		return nil, body, false
	}
	return files, body, true
}

// preview answers what an import of the uploaded backup would do now (plan.Summary); it writes
// nothing.
func (a *api) preview(w http.ResponseWriter, r *http.Request) {
	user, ws, ok := a.member(w, r, "import_failed")
	if !ok {
		return
	}
	file, body, ok := a.openFile(w, r)
	if !ok {
		return
	}
	sum, err := a.d.Runner.Preview(r.Context(), ws, user, model.SourceTickTickFile, file)
	a.previewed(w, r, ws, sum, err, body)
}

// previewFiles is preview for Todoist's files.
func (a *api) previewFiles(w http.ResponseWriter, r *http.Request) {
	user, ws, ok := a.member(w, r, "import_failed")
	if !ok {
		return
	}
	files, body, ok := a.openFiles(w, r)
	if !ok {
		return
	}
	sum, err := a.d.Runner.PreviewFiles(r.Context(), ws, user, model.SourceTodoistFile, files)
	a.previewed(w, r, ws, sum, err, body)
}

// previewed answers a preview.
func (a *api) previewed(w http.ResponseWriter, r *http.Request, ws uuid.UUID, sum plan.Summary, err error, body *upload) {
	switch {
	case err == nil:
		writeJSON(w, http.StatusOK, sum)
	case errors.Is(err, run.ErrNothingNew):
		writeJSON(w, http.StatusUnprocessableEntity, struct {
			Error           string `json:"error"`
			AlreadyImported int    `json:"already_imported"`
		}{"nothing_new", sum.AlreadyImported})
	default:
		a.importError(w, r, ws, err, body)
	}
}

// importFile imports the uploaded backup and answers its run (run.Run); 402 payment_required
// without access.
func (a *api) importFile(w http.ResponseWriter, r *http.Request) {
	user, ws, ok := a.member(w, r, "import_failed")
	if !ok || !a.full(w, r, ws, "import_failed") {
		return
	}
	file, body, ok := a.openFile(w, r)
	if !ok {
		return
	}
	ran, err := a.d.Runner.Import(r.Context(), ws, user, model.SourceTickTickFile, file)
	a.imported(w, r, ws, user, ran, err, body)
}

// importFiles is importFile for Todoist's files.
func (a *api) importFiles(w http.ResponseWriter, r *http.Request) {
	user, ws, ok := a.member(w, r, "import_failed")
	if !ok || !a.full(w, r, ws, "import_failed") {
		return
	}
	files, body, ok := a.openFiles(w, r)
	if !ok {
		return
	}
	ran, err := a.d.Runner.ImportFiles(r.Context(), ws, user, model.SourceTodoistFile, files)
	a.imported(w, r, ws, user, ran, err, body)
}

// imported answers an import.
func (a *api) imported(w http.ResponseWriter, r *http.Request, ws, user uuid.UUID, ran run.Run, err error, body *upload) {
	if err != nil {
		a.importError(w, r, ws, err, body)
		return
	}
	if a.d.Funnel != nil && created(ran.Summary) {
		_ = a.d.Funnel.Activated(r.Context(), user) // logs its own failures; never fails the import
	}
	writeJSON(w, http.StatusOK, ran)
}

// importError answers a failed preview or import. A body over the cap is 413 whatever the reader
// made of it; body is nil for a source that is not uploaded.
func (a *api) importError(w http.ResponseWriter, r *http.Request, ws uuid.UUID, err error, body *upload) {
	var version *ticktick.UnsupportedVersionError
	switch {
	case body != nil && body.tooLarge(), errors.Is(err, ticktick.ErrTooManyRows), errors.Is(err, todoist.ErrTooLarge), errors.Is(err, mstodo.ErrTooManyTasks):
		writeError(w, http.StatusRequestEntityTooLarge, "too_large")
	case errors.Is(err, ticktick.ErrNotTickTick):
		writeError(w, http.StatusUnprocessableEntity, "not_ticktick")
	case errors.Is(err, todoist.ErrNotTodoist):
		writeError(w, http.StatusUnprocessableEntity, "not_todoist")
	case errors.As(err, &version):
		writeJSON(w, http.StatusUnprocessableEntity, struct {
			Error   string `json:"error"`
			Version string `json:"version"`
		}{"unsupported_version", version.Version})
	case errors.Is(err, run.ErrNothingNew):
		writeError(w, http.StatusUnprocessableEntity, "nothing_new")
	case errors.Is(err, run.ErrRunning):
		writeError(w, http.StatusConflict, "import_running")
	default:
		a.fail(w, r, ws, "import_failed", err)
	}
}

// runs answers the workspace's runs, newest first.
func (a *api) runs(w http.ResponseWriter, r *http.Request) {
	_, ws, ok := a.member(w, r, "runs_failed")
	if !ok {
		return
	}
	runs, err := a.d.Runner.Runs(r.Context(), ws)
	if err != nil {
		a.fail(w, r, ws, "runs_failed", err)
		return
	}
	writeJSON(w, http.StatusOK, map[string][]run.Run{"runs": runs})
}

// undo deletes for good what a run created (run.UndoResult). A run id that is no UUID is 404;
// without access 402 payment_required.
func (a *api) undo(w http.ResponseWriter, r *http.Request) {
	user, ws, ok := a.member(w, r, "undo_failed")
	if !ok || !a.writable(w, r, ws, "undo_failed") {
		return
	}
	id, err := uuid.Parse(r.PathValue("id"))
	if err != nil {
		writeError(w, http.StatusNotFound, "not_found")
		return
	}
	res, err := a.d.Runner.Undo(r.Context(), ws, user, id)
	switch {
	case err == nil:
		writeJSON(w, http.StatusOK, res)
	case errors.Is(err, run.ErrNotFound):
		writeError(w, http.StatusNotFound, "not_found")
	case errors.Is(err, run.ErrAlreadyUndone):
		writeError(w, http.StatusConflict, "already_undone")
	case errors.Is(err, run.ErrRunning):
		writeError(w, http.StatusConflict, "import_running")
	default:
		a.fail(w, r, ws, "undo_failed", err)
	}
}

// fail logs an unexpected error with the workspace (never the file) and answers 500 with code.
func (a *api) fail(w http.ResponseWriter, r *http.Request, ws uuid.UUID, code string, err error) {
	if r.Context().Err() == nil {
		a.d.Log.ErrorContext(r.Context(), "importapi: "+code, "workspace", ws, "error", err)
	}
	writeError(w, http.StatusInternalServerError, code)
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}

// writeError writes exactly {"error":"<code>"}.
func writeError(w http.ResponseWriter, status int, code string) {
	writeJSON(w, status, map[string]string{"error": code})
}

// tooMany answers 429 rate_limited with Retry-After in whole seconds, rounded up (at least 1).
func tooMany(w http.ResponseWriter, wait time.Duration) {
	secs := max(int64((wait+time.Second-1)/time.Second), 1)
	w.Header().Set("Retry-After", strconv.FormatInt(secs, 10))
	writeError(w, http.StatusTooManyRequests, "rate_limited")
}
