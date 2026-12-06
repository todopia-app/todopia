package queue

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"sync"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"

	"todopia/server/internal/planner"
	"todopia/server/internal/planner/recurrence"
	"todopia/server/internal/planner/series"
	"todopia/server/internal/planner/task"
	"todopia/server/internal/platform/db"
	"todopia/server/internal/platform/db/q"
	pb "todopia/server/internal/platform/pb/todopia/sync/v1"
	"todopia/server/internal/sync/engine"
	"todopia/server/internal/sync/entity"
)

// Queue recomputes reminder_queue. The engine's Hook carries no clock, so the
// queue has its own: give it the clock the engine has.
type Queue struct {
	Now func() time.Time
	Log *slog.Logger
}

// New is a Queue on the clock now, logging to slog.Default().
func New(now func() time.Time) *Queue { return &Queue{Now: now, Log: slog.Default()} }

// Hook is the sync.OnApply hook: it brings reminder_queue in line with the
// tasks the push changed (spec M5c §5.5). It runs inside the apply transaction
// under the workspace lock; an error rolls the push back, so only the
// database, or a stored row that does not decode, can make it fail (a zone the
// server cannot load reads as none, A5).
// Idempotent: running it again over the same changes changes nothing.
func (qu *Queue) Hook(ctx context.Context, tx pgx.Tx, changes []engine.Change) error {
	qs := q.New(tx)
	set, err := changed(changes)
	if err != nil {
		return err
	}
	zones := map[uuid.UUID]*time.Location{}
	if len(set.settings) > 0 {
		// Pipeline AllDayReminderTasks and OwnerTimezone for every workspace
		// whose settings changed in one round-trip.
		allRows := make([][]q.Task, len(set.settings))
		zoneNames := make([]string, len(set.settings))
		fns := make([]func(*q.Queries) error, 0, len(set.settings)*2)
		for i, ws := range set.settings {
			wsID := pgUUID(ws)
			fns = append(fns,
				func(bqs *q.Queries) error {
					var err error
					allRows[i], err = bqs.AllDayReminderTasks(ctx, wsID)
					if err != nil {
						return fmt.Errorf("all-day reminder tasks: %w", err)
					}
					return nil
				},
				func(bqs *q.Queries) error {
					name, err := bqs.OwnerTimezone(ctx, wsID)
					if err != nil && !errors.Is(err, pgx.ErrNoRows) {
						return fmt.Errorf("owner timezone: %w", err)
					}
					zoneNames[i] = name
					return nil
				},
			)
		}
		if err := db.RunBatch(ctx, tx, fns...); err != nil {
			return err
		}
		for i, ws := range set.settings {
			zones[ws] = qu.parseZone(ctx, ws, zoneNames[i])
			for _, r := range allRows[i] {
				t, err := entity.TaskFromDB(r)
				if err != nil {
					return err
				}
				set.add(t)
			}
		}
	}
	if len(set.ids) == 0 {
		return nil
	}
	wants := false
	for _, id := range set.ids {
		if mayFire(set.tasks[id]) {
			wants = true
			break
		}
	}
	if !wants {
		// No changed task can want a row. Skip tasks the engine knows had no
		// prior rows (created, or updated from a task that could not fire).
		var deleteIDs []pgtype.UUID
		for _, id := range set.ids {
			if !set.noPrior[id] {
				deleteIDs = append(deleteIDs, pgUUID(id))
			}
		}
		if len(deleteIDs) == 0 {
			return nil
		}
		if err := qs.DeleteRemindersOfTasks(ctx, deleteIDs); err != nil {
			return fmt.Errorf("delete reminders of tasks: %w", err)
		}
		return nil
	}

	// Preload any workspace zones needed for firing all-day tasks.
	var needZones []uuid.UUID
	seenZone := map[uuid.UUID]bool{}
	for _, id := range set.ids {
		t := set.tasks[id]
		if mayFire(t) && t.ScheduleKind == task.ScheduleAllDay {
			if _, ok := zones[t.WorkspaceID]; !ok && !seenZone[t.WorkspaceID] {
				seenZone[t.WorkspaceID] = true
				needZones = append(needZones, t.WorkspaceID)
			}
		}
	}
	if len(needZones) == 1 {
		ws := needZones[0]
		if _, err := qu.zone(ctx, qs, zones, ws); err != nil {
			return err
		}
	} else if len(needZones) > 1 {
		names := make([]string, len(needZones))
		fns := make([]func(*q.Queries) error, len(needZones))
		for i, ws := range needZones {
			wsID := pgUUID(ws)
			fns[i] = func(bqs *q.Queries) error {
				name, err := bqs.OwnerTimezone(ctx, wsID)
				if err != nil && !errors.Is(err, pgx.ErrNoRows) {
					return fmt.Errorf("owner timezone: %w", err)
				}
				names[i] = name
				return nil
			}
		}
		if err := db.RunBatch(ctx, tx, fns...); err != nil {
			return err
		}
		for i, ws := range needZones {
			zones[ws] = qu.parseZone(ctx, ws, names[i])
		}
	}

	now := qu.Now().UTC()
	needExisting := false
	for _, id := range set.ids {
		t := set.tasks[id]
		if !mayFire(t) {
			continue
		}
		var zone *time.Location
		if t.ScheduleKind == task.ScheduleAllDay {
			zone = zones[t.WorkspaceID]
		}
		if series.MayKeepDue(t, zone, now) {
			needExisting = true
			break
		}
	}

	if !needExisting {
		// Fast path: Desired is independent of existing rows for every task in
		// the set. A single task skips the multi-task join/sort CTE, and skips
		// DELETE altogether when every prior reminder code is still desired.
		if len(set.ids) == 1 {
			id := set.ids[0]
			t := set.tasks[id]
			var zone *time.Location
			if mayFire(t) && t.ScheduleKind == task.ScheduleAllDay {
				zone = zones[t.WorkspaceID]
			}
			desired := series.Desired(t, zone, now, nil)
			if len(desired) == 0 {
				if set.noPrior[id] {
					return nil
				}
				if err := qs.DeleteRemindersOfTasks(ctx, []pgtype.UUID{pgUUID(id)}); err != nil {
					return fmt.Errorf("delete reminders of tasks: %w", err)
				}
				return nil
			}
			rems := make([]string, len(desired))
			occs := make([]pgtype.Date, len(desired))
			fires := make([]pgtype.Timestamptz, len(desired))
			for i, w := range desired {
				rems[i] = w.Code
				occs[i] = pgDate(w.Occurrence)
				fires[i] = pgTS(w.FireAt)
			}
			if set.noDroppedCodes(id, desired) {
				if err := qs.UpsertTaskReminders(ctx, q.UpsertTaskRemindersParams{
					TaskID: pgUUID(id), WorkspaceID: pgUUID(t.WorkspaceID),
					Reminders: rems, Occurrences: occs, FireAts: fires,
				}); err != nil {
					return fmt.Errorf("upsert task reminders: %w", err)
				}
				return nil
			}
			if err := qs.SyncTaskReminders(ctx, q.SyncTaskRemindersParams{
				TaskID: pgUUID(id), WorkspaceID: pgUUID(t.WorkspaceID),
				Reminders: rems, Occurrences: occs, FireAts: fires,
			}); err != nil {
				return fmt.Errorf("sync task reminders: %w", err)
			}
			return nil
		}
		params := q.SyncReminderQueueParams{
			DTaskIds:      make([]pgtype.UUID, 0, len(set.ids)*2),
			DReminders:    make([]string, 0, len(set.ids)*2),
			DWorkspaceIds: make([]pgtype.UUID, 0, len(set.ids)*2),
			DOccurrences:  make([]pgtype.Date, 0, len(set.ids)*2),
			DFireAts:      make([]pgtype.Timestamptz, 0, len(set.ids)*2),
			TaskIds:       make([]pgtype.UUID, 0, len(set.ids)),
		}
		anyPrior := false
		for _, id := range set.ids {
			t := set.tasks[id]
			var zone *time.Location
			if mayFire(t) && t.ScheduleKind == task.ScheduleAllDay {
				zone = zones[t.WorkspaceID]
			}
			desired := series.Desired(t, zone, now, nil)
			if len(desired) == 0 && set.noPrior[id] {
				continue
			}
			if !set.noPrior[id] {
				anyPrior = true
			}
			tid := pgUUID(id)
			wsID := pgUUID(t.WorkspaceID)
			params.TaskIds = append(params.TaskIds, tid)
			for _, w := range desired {
				params.DTaskIds = append(params.DTaskIds, tid)
				params.DReminders = append(params.DReminders, w.Code)
				params.DWorkspaceIds = append(params.DWorkspaceIds, wsID)
				params.DOccurrences = append(params.DOccurrences, pgDate(w.Occurrence))
				params.DFireAts = append(params.DFireAts, pgTS(w.FireAt))
			}
		}
		if len(params.TaskIds) == 0 || (len(params.DTaskIds) == 0 && !anyPrior) {
			return nil
		}
		if err := qs.SyncReminderQueue(ctx, params); err != nil {
			return fmt.Errorf("sync reminder queue: %w", err)
		}
		return nil
	}

	ids := make([]pgtype.UUID, len(set.ids))
	for i, id := range set.ids {
		ids[i] = pgUUID(id)
	}
	locked, err := qs.LockReminderRows(ctx, ids)
	if err != nil {
		return fmt.Errorf("lock reminder rows: %w", err)
	}
	existing := make(map[uuid.UUID]map[string]series.Entry, len(set.ids))
	for _, r := range locked {
		id := uuid.UUID(r.TaskID.Bytes)
		if existing[id] == nil {
			existing[id] = make(map[string]series.Entry, 1)
		}
		existing[id][r.Reminder] = series.Entry{Code: r.Reminder, Occurrence: dayOf(r.Occurrence), FireAt: r.FireAt.Time}
	}
	var d diff
	for _, id := range set.ids {
		t := set.tasks[id]
		var zone *time.Location
		if mayFire(t) && t.ScheduleKind == task.ScheduleAllDay {
			zone = zones[t.WorkspaceID]
		}
		d.task(t, existing[id], series.Desired(t, zone, now, existing[id]))
	}
	return d.write(ctx, tx, qs)
}

// mayFire reports whether t can want a row at all; false means it surely
// wants none (series.Desired is empty for it).
func mayFire(t task.Task) bool {
	return len(t.Reminders) > 0 && t.DeletedAt == nil && t.Status == task.StatusTodo
}

// zone is the owner's zone of ws (A31), memoised per call; nil when it is ""
// or one the server cannot load (logged once per name), which only stops
// all-day rows (A5).
func (qu *Queue) zone(ctx context.Context, qs *q.Queries, memo map[uuid.UUID]*time.Location, ws uuid.UUID) (*time.Location, error) {
	if loc, ok := memo[ws]; ok {
		return loc, nil
	}
	name, err := qs.OwnerTimezone(ctx, pgUUID(ws))
	if err != nil && !errors.Is(err, pgx.ErrNoRows) {
		return nil, fmt.Errorf("owner timezone: %w", err)
	}
	loc := qu.parseZone(ctx, ws, name)
	memo[ws] = loc
	return loc, nil
}

func (qu *Queue) parseZone(ctx context.Context, ws uuid.UUID, name string) *time.Location {
	if name == "" {
		return nil
	}
	loc, ok := planner.LoadZone(name)
	if !ok {
		if _, logged := unloadable.LoadOrStore(name, true); !logged {
			qu.logger().WarnContext(ctx, "reminder zone cannot be loaded; all-day reminders not queued", "workspace", ws, "zone", name)
		}
	}
	return loc
}

// unloadable holds the zone names already logged as unloadable, so a stored
// zone the server cannot load is logged once per process, not on every apply.
var unloadable sync.Map // name → true

func (qu *Queue) logger() *slog.Logger {
	if qu.Log == nil {
		return slog.Default()
	}
	return qu.Log
}

// taskSet is the last post-image of every task a push changed, in order of
// first appearance, and the workspaces whose settings changed.
type taskSet struct {
	ids       []uuid.UUID
	tasks     map[uuid.UUID]task.Task
	noPrior   map[uuid.UUID]bool
	prevTasks map[uuid.UUID]task.Task
	settings  []uuid.UUID
}

// noDroppedCodes reports whether reminder_queue cannot hold any reminder code
// for id outside desired (either id had no prior rows, or every reminder of its
// pre-push state is present in desired).
func (s *taskSet) noDroppedCodes(id uuid.UUID, desired []series.Entry) bool {
	if s.noPrior[id] {
		return true
	}
	prev, ok := s.prevTasks[id]
	if !ok {
		return false
	}
	for _, r := range prev.Reminders {
		code := r.Code()
		found := false
		for _, w := range desired {
			if w.Code == code {
				found = true
				break
			}
		}
		if !found {
			return false
		}
	}
	return true
}

func (s *taskSet) add(t task.Task) {
	if _, ok := s.tasks[t.ID]; !ok {
		s.ids = append(s.ids, t.ID)
		s.tasks[t.ID] = t
	}
}

// changed walks the push's changes: the last post-image per task (CREATE,
// UPDATE, DELETE and RESTORE carry the row; a PURGE carries none and its rows
// went with the task by cascade, so the task leaves the set) and every
// workspace with a settings change.
func changed(changes []engine.Change) (*taskSet, error) {
	s := &taskSet{
		tasks:   make(map[uuid.UUID]task.Task, len(changes)),
		noPrior: make(map[uuid.UUID]bool, len(changes)),
	}
	var purged map[uuid.UUID]bool
	var seenWS map[uuid.UUID]bool
	for _, c := range changes {
		switch c.Msg.GetEntity() {
		case pb.EntityKind_ENTITY_KIND_TASK:
			var (
				id uuid.UUID
				t  task.Task
			)
			if tr, ok := c.Row.(entity.TaskRow); ok {
				id, t = tr.Task.ID, tr.Task
			} else {
				var err error
				id, err = uuid.Parse(c.Msg.GetEntityId())
				if err != nil {
					return nil, fmt.Errorf("task change id: %w", err)
				}
				row := c.Msg.GetTask()
				if row == nil {
					if purged == nil {
						purged = map[uuid.UUID]bool{}
					}
					purged[id] = true
					continue
				}
				t, err = entity.FromPBTask(row)
				if err != nil {
					return nil, fmt.Errorf("task change %s: %w", id, err)
				}
			}
			if purged != nil {
				delete(purged, id)
			}
			if _, ok := s.tasks[id]; !ok {
				s.ids = append(s.ids, id)
				if c.Created {
					s.noPrior[id] = true
				} else if pr, ok := c.Prev.(entity.TaskRow); ok {
					if !mayFire(pr.Task) {
						s.noPrior[id] = true
					} else {
						if s.prevTasks == nil {
							s.prevTasks = make(map[uuid.UUID]task.Task, 1)
						}
						s.prevTasks[id] = pr.Task
					}
				}
			}
			s.tasks[id] = t
		case pb.EntityKind_ENTITY_KIND_USER_SETTINGS:
			if seenWS == nil {
				seenWS = map[uuid.UUID]bool{}
			}
			if !seenWS[c.WorkspaceID] {
				seenWS[c.WorkspaceID] = true
				s.settings = append(s.settings, c.WorkspaceID)
			}
		}
	}
	if len(purged) > 0 {
		kept := s.ids[:0]
		for _, id := range s.ids {
			if purged[id] {
				delete(s.tasks, id)
				delete(s.noPrior, id)
				delete(s.prevTasks, id)
				continue
			}
			kept = append(kept, id)
		}
		s.ids = kept
	}
	return s, nil
}

// diff is the statements a recomputation needs, as parallel arrays.
type diff struct {
	del    q.DeleteReminderRowsParams
	ins    q.InsertReminderRowsParams
	upd    q.UpdateReminderRowsParams
	notify bool
}

// task adds what turns t's existing rows into its desired ones: a desired row
// that exists unchanged is left alone (its lease too, A12); a changed one is
// updated (and loses its lease); a new one inserted; an undesired one deleted.
func (d *diff) task(t task.Task, existing map[string]series.Entry, desired []series.Entry) {
	id := pgUUID(t.ID)
	kept := make(map[string]bool, len(desired))
	for _, w := range desired {
		kept[w.Code] = true
		e, ok := existing[w.Code]
		switch {
		case !ok:
			d.ins.TaskIds = append(d.ins.TaskIds, id)
			d.ins.Reminders = append(d.ins.Reminders, w.Code)
			d.ins.WorkspaceIds = append(d.ins.WorkspaceIds, pgUUID(t.WorkspaceID))
			d.ins.Occurrences = append(d.ins.Occurrences, pgDate(w.Occurrence))
			d.ins.FireAts = append(d.ins.FireAts, pgTS(w.FireAt))
			d.notify = true
		case e.Occurrence != w.Occurrence || !e.FireAt.Equal(w.FireAt):
			d.upd.TaskIds = append(d.upd.TaskIds, id)
			d.upd.Reminders = append(d.upd.Reminders, w.Code)
			d.upd.Occurrences = append(d.upd.Occurrences, pgDate(w.Occurrence))
			d.upd.FireAts = append(d.upd.FireAts, pgTS(w.FireAt))
			d.notify = d.notify || !e.FireAt.Equal(w.FireAt)
		}
	}
	for code := range existing {
		if !kept[code] {
			d.del.TaskIds = append(d.del.TaskIds, id)
			d.del.Reminders = append(d.del.Reminders, code)
		}
	}
}

// write runs the statements that have rows, then wakes the loop when a row
// was inserted or its instant moved (delivered on commit). Multiple statements
// are pipelined in one pgx.Batch round-trip.
func (d *diff) write(ctx context.Context, tx pgx.Tx, qs *q.Queries) error {
	ops := 0
	if len(d.del.TaskIds) > 0 {
		ops++
	}
	if len(d.upd.TaskIds) > 0 {
		ops++
	}
	if len(d.ins.TaskIds) > 0 {
		ops++
	}
	if d.notify {
		ops++
	}
	if ops == 0 {
		return nil
	}
	if ops == 1 {
		switch {
		case len(d.del.TaskIds) > 0:
			if err := qs.DeleteReminderRows(ctx, d.del); err != nil {
				return fmt.Errorf("delete reminder rows: %w", err)
			}
		case len(d.upd.TaskIds) > 0:
			if err := qs.UpdateReminderRows(ctx, d.upd); err != nil {
				return fmt.Errorf("update reminder rows: %w", err)
			}
		case len(d.ins.TaskIds) > 0:
			if err := qs.InsertReminderRows(ctx, d.ins); err != nil {
				return fmt.Errorf("insert reminder rows: %w", err)
			}
		default:
			if err := qs.NotifyReminders(ctx); err != nil {
				return fmt.Errorf("notify reminders: %w", err)
			}
		}
		return nil
	}
	var b db.ExecBatch
	bqs := b.Queries()
	if len(d.del.TaskIds) > 0 {
		if err := bqs.DeleteReminderRows(ctx, d.del); err != nil {
			return fmt.Errorf("delete reminder rows: %w", err)
		}
	}
	if len(d.upd.TaskIds) > 0 {
		if err := bqs.UpdateReminderRows(ctx, d.upd); err != nil {
			return fmt.Errorf("update reminder rows: %w", err)
		}
	}
	if len(d.ins.TaskIds) > 0 {
		if err := bqs.InsertReminderRows(ctx, d.ins); err != nil {
			return fmt.Errorf("insert reminder rows: %w", err)
		}
	}
	if d.notify {
		if err := bqs.NotifyReminders(ctx); err != nil {
			return fmt.Errorf("notify reminders: %w", err)
		}
	}
	if _, err := b.Send(ctx, tx); err != nil {
		return fmt.Errorf("write reminder diff: %w", err)
	}
	return nil
}

func pgUUID(u uuid.UUID) pgtype.UUID { return pgtype.UUID{Bytes: u, Valid: true} }

func pgTS(t time.Time) pgtype.Timestamptz { return pgtype.Timestamptz{Time: t, Valid: true} }

func pgDate(d recurrence.Day) pgtype.Date {
	y, m, dd := d.Civil()
	return pgtype.Date{Time: time.Date(y, time.Month(m), dd, 0, 0, 0, 0, time.UTC), Valid: true}
}

func dayOf(d pgtype.Date) recurrence.Day {
	return recurrence.DayOf(d.Time.Year(), int(d.Time.Month()), d.Time.Day())
}
