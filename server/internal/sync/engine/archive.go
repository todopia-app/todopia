package engine

import (
	"context"
	"errors"
	"fmt"
	"strconv"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"

	"todopia/server/internal/platform/db"
	"todopia/server/internal/platform/db/q"
	pb "todopia/server/internal/platform/pb/todopia/sync/v1"
	"todopia/server/internal/sync/entity"
)

// archiveKindDone is the only archive kind served; "trash" is not one (ADR 0016: the bootstrap
// carries the trash).
const archiveKindDone = "done"

// Archive returns one page of the done tasks the bootstrap leaves out (ADR 0014): live done tasks
// completed before a cutoff, newest completion first, ArchivePageSize a page, with the task_tag
// links of the page's tasks whatever their tag's state. The cutoff (now - 90 days at the first
// page) and the keyset position travel in the opaque cursor, so one pass is consistent. One
// REPEATABLE READ read-only transaction; it never writes.
//
// Only kind "done" is served (ErrUnsupportedKind otherwise). A cursor that is not one of this
// kind's is ErrBadCursor.
func (e *Engine) Archive(ctx context.Context, ws uuid.UUID, kind, cursor string) (*pb.ArchivePage, error) {
	if kind != archiveKindDone {
		return nil, ErrUnsupportedKind
	}
	cur, err := e.parseCursor(cursor)
	if err != nil {
		return nil, err
	}
	var page *pb.ArchivePage
	err = e.inTx(ctx, readTx, func(tx pgx.Tx) error {
		wsID := pgUUID(ws)
		var (
			w     q.Workspace
			tasks []q.Task
		)
		if err := db.RunBatch(ctx, tx,
			func(qs *q.Queries) error {
				var err error
				w, err = qs.GetWorkspace(ctx, wsID)
				if errors.Is(err, pgx.ErrNoRows) {
					return ErrWorkspaceNotFound
				}
				if err != nil {
					return fmt.Errorf("get workspace: %w", err)
				}
				return nil
			},
			func(qs *q.Queries) error {
				var err error
				tasks, err = qs.ArchivedDoneTasks(ctx, q.ArchivedDoneTasksParams{
					WorkspaceID: wsID,
					Cutoff:      pgtype.Timestamptz{Time: cur.cutoff, Valid: true},
					AfterAt:     pgtype.Timestamptz{Time: cur.afterAt, Valid: true},
					AfterID:     pgUUID(cur.afterID),
					RowLimit:    ArchivePageSize + 1,
				})
				if err != nil {
					return fmt.Errorf("archived done tasks: %w", err)
				}
				return nil
			},
		); err != nil {
			return err
		}
		page = &pb.ArchivePage{SyncId: uint64(w.LastSyncID), Tasks: make([]*pb.Task, 0, min(len(tasks), ArchivePageSize))}
		if len(tasks) > ArchivePageSize {
			tasks = tasks[:ArchivePageSize]
			last := tasks[len(tasks)-1]
			page.NextCursor = archiveCursor{cur.cutoff, last.CompletedAt.Time, uuid.UUID(last.ID.Bytes)}.String()
		}
		if len(tasks) == 0 {
			return nil
		}
		ids := make([]pgtype.UUID, len(tasks))
		for i, t := range tasks {
			ids[i] = t.ID
			pt, err := entity.TaskToPB(t)
			if err != nil {
				return fmt.Errorf("encode task: %w", err)
			}
			page.Tasks = append(page.Tasks, pt)
		}
		// The bootstrap's rule: every link of the tasks, whatever its tag's state (ADR 0007).
		links, err := q.New(tx).TaskTagsByTasks(ctx, ids)
		if err != nil {
			return fmt.Errorf("archive task tags: %w", err)
		}
		page.TaskTags = make([]*pb.TaskTag, len(links))
		for i, l := range links {
			if l.WorkspaceID != wsID {
				return fmt.Errorf("task_tag %s of another workspace references a task of workspace %s", uuid.UUID(l.ID.Bytes), ws)
			}
			page.TaskTags[i] = entity.TaskTagToPB(l)
		}
		return nil
	})
	if err != nil {
		return nil, err
	}
	return page, nil
}

// archiveCursor is the decoded cursor of a done pass: text "done.<cutoff µs>.<after µs>.<after id>".
type archiveCursor struct {
	cutoff  time.Time // fixed by the first page
	afterAt time.Time // completed_at of the last row returned
	afterID uuid.UUID // its id
}

func (c archiveCursor) String() string {
	return fmt.Sprintf("%s.%d.%d.%s", archiveKindDone, c.cutoff.UnixMicro(), c.afterAt.UnixMicro(), c.afterID)
}

// Plausible instants of a cursor (Postgres timestamptz holds years 4713 BC - 294276 AD; the
// service only ever sees these).
var (
	cursorMin = time.Date(1, 1, 1, 0, 0, 0, 0, time.UTC)
	cursorMax = time.Date(9999, 12, 31, 23, 59, 59, 0, time.UTC)
)

// parseCursor parses cursor; the empty cursor starts a pass at the current clock.
func (e *Engine) parseCursor(cursor string) (archiveCursor, error) {
	if cursor == "" {
		cutoff := e.now().UTC().Add(-bootstrapDoneD * 24 * time.Hour).Truncate(time.Microsecond)
		// (cutoff, uuid.Max) sorts after every task that qualifies by completed_at alone.
		return archiveCursor{cutoff: cutoff, afterAt: cutoff, afterID: uuid.Max}, nil
	}
	parts := strings.Split(cursor, ".")
	if len(parts) != 4 || parts[0] != archiveKindDone {
		return archiveCursor{}, ErrBadCursor
	}
	var at [2]time.Time
	for i, s := range parts[1:3] {
		us, err := strconv.ParseInt(s, 10, 64)
		if err != nil || strconv.FormatInt(us, 10) != s {
			return archiveCursor{}, ErrBadCursor
		}
		// Bounds first: UnixMicro / time.UnixMicro overflow outside them.
		if us < cursorMin.UnixMicro() || us > cursorMax.UnixMicro() {
			return archiveCursor{}, ErrBadCursor
		}
		at[i] = time.UnixMicro(us).UTC()
	}
	id, err := uuid.Parse(parts[3])
	if err != nil || id.String() != parts[3] {
		return archiveCursor{}, ErrBadCursor
	}
	return archiveCursor{cutoff: at[0], afterAt: at[1], afterID: id}, nil
}
