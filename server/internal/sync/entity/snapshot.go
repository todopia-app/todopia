package entity

import (
	"fmt"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgtype"
	"google.golang.org/protobuf/types/known/timestamppb"

	"todopia/server/internal/planner/task"
	"todopia/server/internal/platform/db/q"
	pb "todopia/server/internal/platform/pb/todopia/sync/v1"
)

// ListToPB converts a stored list row to its protocol message (bootstrap).
func ListToPB(r q.List) (*pb.List, error) {
	cover, err := coverFromJSON(r.Cover)
	if err != nil {
		return nil, fmt.Errorf("list %s: %w", goUUID(r.ID), err)
	}
	return &pb.List{
		Id: uuid.UUID(r.ID.Bytes).String(), WorkspaceId: uuid.UUID(r.WorkspaceID.Bytes).String(),
		ParentId: pbUUIDpg(r.ParentID), Name: r.Name, Color: r.Color, Emoji: r.Emoji, SortKey: r.SortKey,
		Kind: listKindToPB(r.Kind), CreatedAt: timestamppb.New(r.CreatedAt.Time.UTC()),
		UpdatedAt: timestamppb.New(r.UpdatedAt.Time.UTC()), DeletedAt: pbTSpg(r.DeletedAt),
		TrashBatchId: pbUUIDpg(r.TrashBatchID), Cover: coverToPB(cover), GoalId: pbUUIDpg(r.GoalID),
	}, nil
}

// TaskToPB converts a stored task row directly to its protocol message (bootstrap,
// archive), avoiding intermediate heap pointer allocations on every row.
func TaskToPB(r q.Task) (*pb.Task, error) {
	if r.Priority < 0 || r.Priority > 3 {
		return nil, fmt.Errorf("task %s: priority %d outside 0..3", goUUID(r.ID), r.Priority)
	}
	rs, err := remindersFromJSON(r.Reminders)
	if err != nil {
		return nil, fmt.Errorf("task %s: %w", goUUID(r.ID), err)
	}
	cover, err := coverFromJSON(r.Cover)
	if err != nil {
		return nil, fmt.Errorf("task %s: %w", goUUID(r.ID), err)
	}
	var exdates []string
	if len(r.Exdates) > 0 {
		exdates = make([]string, 0, len(r.Exdates))
		for _, d := range r.Exdates {
			if d.Valid {
				exdates = append(exdates, d.Time.Format(time.DateOnly))
			}
		}
	}
	return &pb.Task{
		Id: uuid.UUID(r.ID.Bytes).String(), WorkspaceId: uuid.UUID(r.WorkspaceID.Bytes).String(),
		ListId: uuid.UUID(r.ListID.Bytes).String(), ParentTaskId: pbUUIDpg(r.ParentTaskID),
		Title: r.Title, DescriptionMd: r.DescriptionMd, Status: taskStatusToPB(task.Status(r.Status)),
		Priority: uint32(r.Priority), SortKey: r.SortKey, CompletedAt: pbTSpg(r.CompletedAt),
		ScheduleKind: scheduleKindToPB(task.ScheduleKind(r.ScheduleKind)),
		StartDate:    pbDatepg(r.StartDate), EndDate: pbDatepg(r.EndDate),
		StartAt: pbTSpg(r.StartAt), EndAt: pbTSpg(r.EndAt), Tz: r.Tz.String,
		CreatedAt: timestamppb.New(r.CreatedAt.Time.UTC()), UpdatedAt: timestamppb.New(r.UpdatedAt.Time.UTC()),
		DeletedAt: pbTSpg(r.DeletedAt), TrashBatchId: pbUUIDpg(r.TrashBatchID),
		Rrule: r.Rrule, RepeatMode: repeatModeToPB(task.RepeatMode(r.RepeatMode)),
		Exdates: exdates, HeaderSortKey: r.HeaderSortKey,
		Reminders: remindersToPB(rs), Cover: coverToPB(cover), GoalId: pbUUIDpg(r.GoalID), GoalSortKey: r.GoalSortKey, Pinned: r.Pinned,
	}, nil
}

// TagToPB converts a stored tag row to its protocol message (bootstrap).
func TagToPB(r q.Tag) *pb.Tag {
	return &pb.Tag{
		Id: uuid.UUID(r.ID.Bytes).String(), WorkspaceId: uuid.UUID(r.WorkspaceID.Bytes).String(),
		Name: r.Name, Color: r.Color, SortKey: r.SortKey,
		CreatedAt: timestamppb.New(r.CreatedAt.Time.UTC()), UpdatedAt: timestamppb.New(r.UpdatedAt.Time.UTC()),
		DeletedAt: pbTSpg(r.DeletedAt), TrashBatchId: pbUUIDpg(r.TrashBatchID),
	}
}

// GoalToPB converts a stored goal row to its protocol message (bootstrap). Through the domain value: a workspace has
// few goals, and one path keeps the bootstrap equal to the change log.
func GoalToPB(r q.Goal) *pb.Goal { return ToPBGoal(goalFromDB(r)) }

// GoalCheckinToPB converts a stored check-in row to its protocol message (bootstrap), through the domain value as
// GoalToPB.
func GoalCheckinToPB(r q.GoalCheckin) *pb.GoalCheckin { return ToPBGoalCheckin(goalCheckinFromDB(r)) }

// LifeRecordToPB converts a stored life record to its protocol message (bootstrap).
func LifeRecordToPB(r q.LifeRecord) *pb.LifeRecord { return ToPBLifeRecord(lifeRecordFromDB(r)) }

// TaskTagToPB converts a stored link row to its protocol message (bootstrap, archive).
func TaskTagToPB(r q.TaskTag) *pb.TaskTag {
	return &pb.TaskTag{
		Id: uuid.UUID(r.ID.Bytes).String(), WorkspaceId: uuid.UUID(r.WorkspaceID.Bytes).String(),
		TaskId: uuid.UUID(r.TaskID.Bytes).String(), TagId: uuid.UUID(r.TagID.Bytes).String(),
		CreatedAt: timestamppb.New(r.CreatedAt.Time.UTC()), UpdatedAt: timestamppb.New(r.UpdatedAt.Time.UTC()),
	}
}

// UserSettingsToPB converts a stored settings row to its protocol message (bootstrap).
func UserSettingsToPB(r q.UserSetting) (*pb.UserSettings, error) {
	s, err := userSettingsFromDB(r)
	if err != nil {
		return nil, err
	}
	return ToPBUserSettings(s), nil
}

// AttachmentToPB converts a stored attachment row to its protocol message (bootstrap).
func AttachmentToPB(r q.Attachment) (*pb.Attachment, error) {
	a, err := AttachmentFromDB(r)
	if err != nil {
		return nil, err
	}
	return ToPBAttachment(a), nil
}

func pbUUIDpg(u pgtype.UUID) string {
	if !u.Valid {
		return ""
	}
	return uuid.UUID(u.Bytes).String()
}

func pbTSpg(t pgtype.Timestamptz) *timestamppb.Timestamp {
	if !t.Valid {
		return nil
	}
	return timestamppb.New(t.Time.UTC())
}

func pbDatepg(d pgtype.Date) string {
	if !d.Valid {
		return ""
	}
	return d.Time.Format(time.DateOnly)
}
