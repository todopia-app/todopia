// Package run is the import runner (spec docs/specs/2026-11-22-ticktick-import-design.md §5.1-§5.7,
// §7, ADR 0037): it reads the workspace's state, calls a source's reader and the planner, writes
// the plan and its run record in one transaction through the sync engine's ApplySystemResetFn
// (all or nothing, the devices reset instead of receiving thousands of deltas), lists the runs
// and undoes a run for good.
package run

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"slices"
	"sync"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/jackc/pgx/v5/pgxpool"

	"todopia/server/internal/imports/model"
	"todopia/server/internal/imports/mstodo"
	"todopia/server/internal/imports/plan"
	"todopia/server/internal/imports/ticktick"
	"todopia/server/internal/imports/todoist"
	"todopia/server/internal/planner"
	"todopia/server/internal/platform/db"
	"todopia/server/internal/platform/db/q"
	pb "todopia/server/internal/platform/pb/todopia/sync/v1"
)

// Errors of the runner; a reader's errors (ticktick.ErrNotTickTick, ErrUnsupportedVersion,
// ErrTooManyRows; todoist.ErrNotTodoist, ErrTooLarge; mstodo.ErrTooManyTasks) pass through unwrapped.
var (
	// ErrNothingNew is an import whose plan creates no task (an empty file, or every row older
	// than the last import's watermark): nothing is written, no run recorded. Preview returns it
	// (with the summary) only when rows were left out as already imported.
	ErrNothingNew = errors.New("imports: nothing new to import")
	// ErrRunning is an Import or Undo while another one of the workspace runs.
	ErrRunning = errors.New("imports: an import of this workspace is running")
	// ErrNotFound is a run that is not the workspace's.
	ErrNotFound = errors.New("imports: no such import run")
	// ErrAlreadyUndone is the undo of an undone run.
	ErrAlreadyUndone = errors.New("imports: the import run is undone already")
)

// Applier writes the server's bulk mutations in one transaction and resets the devices
// (*engine.Engine): build computes them inside the transaction, after the workspace lock, and
// writes the server-only rows with its queries (an import's run record, an undo's plan and mark).
type Applier interface {
	ApplySystemResetFn(ctx context.Context, ws uuid.UUID, build func(ctx context.Context, qs *q.Queries) ([]*pb.Mutation, error)) (uint64, error)
}

// Runner runs imports. Every field is required; use it by pointer (it holds the per-workspace
// guards).
type Runner struct {
	Pool   *pgxpool.Pool
	Engine Applier
	Now    func() time.Time
	Log    *slog.Logger

	// guards hold one *sync.Mutex per workspace: an Import or Undo holds it for its whole run,
	// so a second one answers ErrRunning (one server process, the CX23).
	guards sync.Map
	// batches sends the pipelined state reads (nil: Pool); tests make it fail.
	batches db.BatchSender
}

// Run is one import as Settings → Import lists it.
type Run struct {
	ID         uuid.UUID    `json:"id"`
	Source     model.Source `json:"source"`
	StartedAt  time.Time    `json:"started_at"`
	FinishedAt *time.Time   `json:"finished_at"`
	UndoneAt   *time.Time   `json:"undone_at"`
	Summary    plan.Summary `json:"summary"`
}

// UndoResult is what an undo deleted for good: Tasks, Lists and Tags the run's rows (live, or
// already in the Trash); PurgedFromTrash the person's own tasks and lists that were already in
// the Trash and went with them (in a batch rooted at a run row, or nested under one, R27); Kept
// the person's live tasks it kept (moved out from under the run's tasks or left in its lists).
type UndoResult struct {
	Tasks           int `json:"tasks"`
	Lists           int `json:"lists"`
	Tags            int `json:"tags"`
	Kept            int `json:"kept"`
	PurgedFromTrash int `json:"purged_from_trash"`
}

// marshal encodes a run's summary for import_run.summary (a variable: tests make it fail).
var marshal = json.Marshal

func newID() uuid.UUID { return uuid.Must(uuid.NewV7()) }

func pgu(u uuid.UUID) pgtype.UUID { return pgtype.UUID{Bytes: u, Valid: true} }

func goUUID(u pgtype.UUID) uuid.UUID { return uuid.UUID(u.Bytes) }

func pgTime(t time.Time) pgtype.Timestamptz { return pgtype.Timestamptz{Time: t, Valid: !t.IsZero()} }

func timep(t pgtype.Timestamptz) *time.Time {
	if !t.Valid {
		return nil
	}
	v := t.Time.UTC()
	return &v
}

func (r *Runner) sender() db.BatchSender {
	if r.batches != nil {
		return r.batches
	}
	return r.Pool
}

// now is the runner's clock at the database's precision.
func (r *Runner) now() time.Time { return r.Now().UTC().Truncate(time.Microsecond) }

// lock takes ws's guard; false when an Import or Undo of ws holds it.
func (r *Runner) lock(ws uuid.UUID) (unlock func(), ok bool) {
	m, _ := r.guards.LoadOrStore(ws, &sync.Mutex{})
	mu := m.(*sync.Mutex)
	if !mu.TryLock() {
		return nil, false
	}
	return mu.Unlock, true
}

// Preview reads and plans file against ws for user and writes nothing: the summary of what an
// Import would do now. When the plan creates no task and rows were left out as already imported,
// it returns the summary and ErrNothingNew both (the API answers nothing_new with
// already_imported); an empty file previews with its summary and no error.
func (r *Runner) Preview(ctx context.Context, ws, user uuid.UUID, src model.Source, file io.Reader) (plan.Summary, error) {
	return r.PreviewFiles(ctx, ws, user, src, []model.File{{Reader: file}})
}

// PreviewFiles is Preview for a source that comes as one or more named files.
func (r *Runner) PreviewFiles(ctx context.Context, ws, user uuid.UUID, src model.Source, files []model.File) (plan.Summary, error) {
	p, err := r.plan(ctx, ws, user, src, files)
	if err != nil {
		return plan.Summary{}, err
	}
	if !createsTasks(p) && p.Summary.AlreadyImported > 0 {
		return p.Summary, ErrNothingNew
	}
	return p.Summary, nil
}

func createsTasks(p plan.Plan) bool {
	return slices.ContainsFunc(p.Entities, func(e plan.Entity) bool { return e.Kind == plan.KindTask })
}

// Import reads and plans file, then writes the plan and records the run and what it created in one
// ApplySystemResetFn (one transaction, all or nothing; the devices reset): the data and its run
// commit together, so there is never data without its run (no undo, no watermark, a re-import
// duplicating it) nor a run without its data. Reading and planning honour ctx's cancellation; the
// write runs under context.WithoutCancel(ctx), so a request dropped meanwhile cannot abort a
// transaction in flight nor report a failure for a commit that landed. A domain rejection is
// logged with the refused mutation's op, entity kind and id (never content, spec §5.4).
func (r *Runner) Import(ctx context.Context, ws, user uuid.UUID, src model.Source, file io.Reader) (Run, error) {
	return r.ImportFiles(ctx, ws, user, src, []model.File{{Reader: file}})
}

// ImportFiles is Import for a source that comes as one or more named files.
func (r *Runner) ImportFiles(ctx context.Context, ws, user uuid.UUID, src model.Source, files []model.File) (Run, error) {
	unlock, ok := r.lock(ws)
	if !ok {
		return Run{}, ErrRunning
	}
	defer unlock()
	started := r.now()
	p, err := r.plan(ctx, ws, user, src, files)
	if err != nil {
		return Run{}, err
	}
	if !createsTasks(p) {
		return Run{}, ErrNothingNew
	}
	sum, err := marshal(p.Summary)
	if err != nil {
		return Run{}, fmt.Errorf("encode the summary: %w", err)
	}
	run := Run{ID: newID(), Source: src, StartedAt: started, Summary: p.Summary}
	_, err = r.Engine.ApplySystemResetFn(context.WithoutCancel(ctx), ws, func(ctx context.Context, qs *q.Queries) ([]*pb.Mutation, error) {
		finished := r.now()
		run.FinishedAt = &finished
		return p.Mutations, record(ctx, qs, ws, user, run, sum, p.Entities)
	})
	if err != nil {
		var pe *planner.Error
		if errors.As(err, &pe) {
			// A rejection the planner did not foresee is a bug (spec §5.4): the error names the
			// refused mutation by its op, entity kind and id, never its content.
			r.Log.ErrorContext(ctx, "import refused by the domain", "workspace", ws, "run", run.ID, "error", err)
		}
		return Run{}, fmt.Errorf("apply: %w", err)
	}
	return run, nil
}

// record writes run, its entities and its finish with the apply's queries, in its transaction
// (before the plan's mutations, which do not read them). A zero watermark (nothing imported) is
// stored as none (R18).
func record(ctx context.Context, qs *q.Queries, ws, user uuid.UUID, run Run, sum []byte, ents []plan.Entity) error {
	kinds, ids, keys := make([]string, len(ents)), make([]pgtype.UUID, len(ents)), make([]string, len(ents))
	for i, e := range ents {
		kinds[i], ids[i], keys[i] = e.Kind, pgu(e.ID), e.SourceKey
	}
	id := pgu(run.ID)
	if err := qs.InsertImportRun(ctx, q.InsertImportRunParams{ID: id, WorkspaceID: pgu(ws), UserID: pgu(user), Source: string(run.Source),
		StartedAt: pgTime(run.StartedAt), Watermark: pgTime(run.Summary.Watermark), Summary: sum}); err != nil {
		return fmt.Errorf("record the run: %w", err)
	}
	if err := qs.InsertImportEntities(ctx, q.InsertImportEntitiesParams{RunID: id, Kinds: kinds, EntityIds: ids, SourceKeys: keys}); err != nil {
		return fmt.Errorf("record the run's entities: %w", err)
	}
	if err := qs.FinishImportRun(ctx, q.FinishImportRunParams{ID: id, FinishedAt: pgTime(*run.FinishedAt)}); err != nil {
		return fmt.Errorf("finish the run: %w", err)
	}
	return nil
}

// read is src's reader over the upload. TickTick's backup is one file.
func read(src model.Source, files []model.File) (model.Snapshot, error) {
	switch src {
	case model.SourceTickTickFile:
		return ticktick.Read(files[0])
	case model.SourceTodoistFile:
		return todoist.Read(files)
	case model.SourceMicrosoftToDo:
		return mstodo.Read(files[0])
	}
	return model.Snapshot{}, fmt.Errorf("imports: unknown source %q", src)
}

// plan reads files with src's reader and plans them against ws's state.
func (r *Runner) plan(ctx context.Context, ws, user uuid.UUID, src model.Source, files []model.File) (plan.Plan, error) {
	s, err := read(src, files)
	if err != nil {
		return plan.Plan{}, err
	}
	st, err := r.state(ctx, ws, user, src, s)
	if err != nil {
		return plan.Plan{}, err
	}
	p, err := plan.Build(s, st, newID)
	if err != nil {
		return plan.Plan{}, fmt.Errorf("plan: %w", err)
	}
	return p, nil
}

// Runs lists ws's runs, newest first (undone ones included).
func (r *Runner) Runs(ctx context.Context, ws uuid.UUID) ([]Run, error) {
	rows, err := q.New(r.Pool).ImportRunsByWorkspace(ctx, pgu(ws))
	if err != nil {
		return nil, fmt.Errorf("import runs: %w", err)
	}
	out := make([]Run, 0, len(rows))
	for _, row := range rows {
		run := Run{ID: goUUID(row.ID), Source: model.Source(row.Source), StartedAt: row.StartedAt.Time.UTC(),
			FinishedAt: timep(row.FinishedAt), UndoneAt: timep(row.UndoneAt)}
		if err := json.Unmarshal(row.Summary, &run.Summary); err != nil {
			return nil, fmt.Errorf("import run %s summary: %w", run.ID, err)
		}
		out = append(out, run)
	}
	return out, nil
}
