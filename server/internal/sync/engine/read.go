package engine

import (
	"context"
	"errors"
	"fmt"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"

	"todopia/server/internal/platform/db"
	"todopia/server/internal/platform/db/q"
	pb "todopia/server/internal/platform/pb/todopia/sync/v1"
	"todopia/server/internal/sync/entity"
)

var readTx = pgx.TxOptions{IsoLevel: pgx.RepeatableRead, AccessMode: pgx.ReadOnly}

// Bootstrap returns a consistent snapshot of the workspace: every list, tag,
// goal and goal check-in, live and trashed; trashed tasks, live tasks and done tasks completed within the
// last 90 days (plus their live ancestors); the task_tag links of the included
// tasks; the workspace's user_settings rows; every attachment of the workspace
// (M5d A24); every external calendar account, calendar and event (ADR 0045: the events
// are already bounded by the window); the account's entitlement (ADR 0064); every life record (ADR 0096); and the sync_id it is consistent with. The trash rides along whole
// (ADR 0016), so a device's store always holds it. It reads in one REPEATABLE
// READ transaction.
func (e *Engine) Bootstrap(ctx context.Context, ws uuid.UUID) (*pb.Snapshot, error) {
	doneSince := e.now().UTC().Add(-bootstrapDoneD * 24 * time.Hour)
	var snap *pb.Snapshot
	err := e.inTx(ctx, readTx, func(tx pgx.Tx) error {
		wsID := pgUUID(ws)
		var (
			w     q.Workspace
			lists []q.List
			tasks []q.Task
			tags  []q.Tag
			goals []q.Goal
			ins   []q.GoalCheckin
			prefs []q.UserSetting
			atts  []q.Attachment
			accs  []q.CalendarAccount
			cals  []q.ExternalCalendar
			evs   []q.ExternalEvent
			ents  []q.Entitlement
			recs  []q.LifeRecord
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
				lists, err = qs.ListsForBootstrap(ctx, wsID)
				if err != nil {
					return fmt.Errorf("bootstrap lists: %w", err)
				}
				return nil
			},
			func(qs *q.Queries) error {
				var err error
				tasks, err = qs.TasksForBootstrap(ctx, q.TasksForBootstrapParams{
					WorkspaceID: wsID, DoneSince: pgtype.Timestamptz{Time: doneSince, Valid: true}})
				if err != nil {
					return fmt.Errorf("bootstrap tasks: %w", err)
				}
				return nil
			},
			func(qs *q.Queries) error {
				var err error
				tags, err = qs.TagsForBootstrap(ctx, wsID)
				if err != nil {
					return fmt.Errorf("bootstrap tags: %w", err)
				}
				return nil
			},
			func(qs *q.Queries) error {
				var err error
				goals, err = qs.GoalsForBootstrap(ctx, wsID)
				if err != nil {
					return fmt.Errorf("bootstrap goals: %w", err)
				}
				return nil
			},
			func(qs *q.Queries) error {
				var err error
				ins, err = qs.GoalCheckinsForBootstrap(ctx, wsID)
				if err != nil {
					return fmt.Errorf("bootstrap goal check-ins: %w", err)
				}
				return nil
			},
			func(qs *q.Queries) error {
				var err error
				prefs, err = qs.UserSettingsByWorkspace(ctx, wsID)
				if err != nil {
					return fmt.Errorf("user settings: %w", err)
				}
				return nil
			},
			func(qs *q.Queries) error {
				var err error
				atts, err = qs.AttachmentsForBootstrap(ctx, wsID)
				if err != nil {
					return fmt.Errorf("bootstrap attachments: %w", err)
				}
				return nil
			},
			func(qs *q.Queries) error {
				var err error
				accs, err = qs.CalendarAccountsForBootstrap(ctx, wsID)
				if err != nil {
					return fmt.Errorf("bootstrap calendar accounts: %w", err)
				}
				return nil
			},
			func(qs *q.Queries) error {
				var err error
				cals, err = qs.ExternalCalendarsForBootstrap(ctx, wsID)
				if err != nil {
					return fmt.Errorf("bootstrap external calendars: %w", err)
				}
				return nil
			},
			func(qs *q.Queries) error {
				var err error
				evs, err = qs.ExternalEventsForBootstrap(ctx, wsID)
				if err != nil {
					return fmt.Errorf("bootstrap external events: %w", err)
				}
				return nil
			},
			func(qs *q.Queries) error {
				var err error
				ents, err = qs.EntitlementsForBootstrap(ctx, wsID)
				if err != nil {
					return fmt.Errorf("bootstrap entitlements: %w", err)
				}
				return nil
			},
			func(qs *q.Queries) error {
				var err error
				recs, err = qs.LifeRecordsForBootstrap(ctx, wsID)
				if err != nil {
					return fmt.Errorf("bootstrap life records: %w", err)
				}
				return nil
			},
		); err != nil {
			return err
		}
		var links []q.TaskTag
		if len(tasks) > 0 {
			taskIDs := make([]pgtype.UUID, len(tasks))
			for i, t := range tasks {
				taskIDs[i] = t.ID
			}
			// The links of the included tasks, whatever their tag's state, so a
			// restored tag shows on its tasks.
			var err error
			links, err = q.New(tx).TaskTagsByTasks(ctx, taskIDs)
			if err != nil {
				return fmt.Errorf("bootstrap task tags: %w", err)
			}
		}
		snap = &pb.Snapshot{
			Workspace: &pb.Workspace{Id: ws.String(), Name: w.Name, Kind: w.Kind},
			Lists:     make([]*pb.List, len(lists)), Tasks: make([]*pb.Task, len(tasks)), SyncId: uint64(w.LastSyncID),
			Tags: make([]*pb.Tag, len(tags)), TaskTags: make([]*pb.TaskTag, len(links)),
			UserSettings: make([]*pb.UserSettings, len(prefs)), Attachments: make([]*pb.Attachment, len(atts)),
			CalendarAccounts: make([]*pb.CalendarAccount, len(accs)), ExternalCalendars: make([]*pb.ExternalCalendar, len(cals)),
			ExternalEvents: make([]*pb.ExternalEvent, len(evs)), Entitlements: make([]*pb.Entitlement, len(ents)),
			Goals: make([]*pb.Goal, len(goals)), GoalCheckins: make([]*pb.GoalCheckin, len(ins)),
			LifeRecords: make([]*pb.LifeRecord, len(recs)),
		}
		var err error
		for i, l := range lists {
			if snap.Lists[i], err = entity.ListToPB(l); err != nil {
				return fmt.Errorf("encode list: %w", err)
			}
		}
		for i, t := range tasks {
			if snap.Tasks[i], err = entity.TaskToPB(t); err != nil {
				return fmt.Errorf("encode task: %w", err)
			}
		}
		for i, g := range tags {
			snap.Tags[i] = entity.TagToPB(g)
		}
		for i, g := range goals {
			snap.Goals[i] = entity.GoalToPB(g)
		}
		for i, c := range ins {
			snap.GoalCheckins[i] = entity.GoalCheckinToPB(c)
		}
		for i, p := range prefs {
			if snap.UserSettings[i], err = entity.UserSettingsToPB(p); err != nil {
				return fmt.Errorf("encode user_settings: %w", err)
			}
		}
		for i, a := range atts {
			if snap.Attachments[i], err = entity.AttachmentToPB(a); err != nil {
				return fmt.Errorf("encode attachment: %w", err)
			}
		}
		for i, a := range accs {
			if snap.CalendarAccounts[i], err = entity.CalendarAccountToPB(a); err != nil {
				return fmt.Errorf("encode calendar account: %w", err)
			}
		}
		for i, c := range cals {
			if snap.ExternalCalendars[i], err = entity.ExternalCalendarToPB(c); err != nil {
				return fmt.Errorf("encode external calendar: %w", err)
			}
		}
		for i, ev := range evs {
			if snap.ExternalEvents[i], err = entity.ExternalEventToPB(ev); err != nil {
				return fmt.Errorf("encode external event: %w", err)
			}
		}
		for i, en := range ents {
			snap.Entitlements[i] = entity.EntitlementToPB(en)
		}
		for i, r := range recs {
			snap.LifeRecords[i] = entity.LifeRecordToPB(r)
		}
		for i, l := range links {
			// A link of another workspace on this workspace's task is a corrupt
			// row; fail as the purge and restore cascades do (ADR 0007).
			if l.WorkspaceID != wsID {
				return fmt.Errorf("task_tag %s of another workspace references a task of workspace %s", uuid.UUID(l.ID.Bytes), ws)
			}
			snap.TaskTags[i] = entity.TaskTagToPB(l)
		}
		return nil
	})
	if err != nil {
		return nil, err
	}
	return snap, nil
}

// Pull returns up to limit (at most 1000) changes after since. It returns
// ErrResetRequired when the history the client needs was pruned, the client is
// more than 10 000 changes behind, its cursor is ahead of the server, or its
// cursor is below the workspace's reset floor (a server bulk write since, ADR 0037).
func (e *Engine) Pull(ctx context.Context, ws uuid.UUID, since uint64, limit int) (*pb.PullResponse, error) {
	if limit <= 0 || limit > MaxPullPage {
		limit = MaxPullPage
	}
	var out *pb.PullResponse
	err := e.inTx(ctx, readTx, func(tx pgx.Tx) error {
		wsID := pgUUID(ws)
		var (
			w     q.Workspace
			minID int64
			rows  []q.Change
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
				minID, err = qs.MinChangeSyncID(ctx, wsID)
				if err != nil {
					return fmt.Errorf("min change sync id: %w", err)
				}
				return nil
			},
			func(qs *q.Queries) error {
				var err error
				rows, err = qs.ChangesSince(ctx, q.ChangesSinceParams{WorkspaceID: wsID, Since: int64(since), RowLimit: int32(limit + 1)})
				if err != nil {
					return fmt.Errorf("changes since: %w", err)
				}
				return nil
			},
		); err != nil {
			return err
		}
		last := uint64(w.LastSyncID)
		if since > last || last-since > MaxPullGap || since < uint64(w.ResetFloor) {
			return ErrResetRequired
		}
		if min := uint64(minID); (min == 0 && since < last) || (min > 0 && since+1 < min) {
			return ErrResetRequired
		}
		out = &pb.PullResponse{ToSyncId: since}
		if len(rows) > limit {
			rows, out.HasMore = rows[:limit], true
		}
		if len(rows) > 0 {
			out.Changes = make([]*pb.Change, len(rows))
		}
		for i, r := range rows {
			c, err := changeFromRecord(r)
			if err != nil {
				return err
			}
			out.Changes[i] = c
			out.ToSyncId = c.SyncId
		}
		return nil
	})
	if err != nil {
		return nil, err
	}
	return out, nil
}
