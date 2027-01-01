package main

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"os"
	"strings"
	"time"

	"github.com/google/uuid"
	"google.golang.org/protobuf/types/known/fieldmaskpb"
	"google.golang.org/protobuf/types/known/timestamppb"

	"todopia/server/internal/billing"
	"todopia/server/internal/identity/account"
	"todopia/server/internal/identity/session"
	"todopia/server/internal/planner"
	"todopia/server/internal/platform/config"
	pb "todopia/server/internal/platform/pb/todopia/sync/v1"
	"todopia/server/internal/sync/engine"
	"todopia/server/internal/sync/entity"
)

// ensureDevAccount makes sure this stand's database holds the dev account (ADR 0087) with its shared session and full
// access; an account it creates gets the example plan, once, and no welcome tour. A start that fails between the two
// leaves the account without the plan. The log names no secret.
func ensureDevAccount(ctx context.Context, acc config.DevAccount, accounts *account.Service, sessions *session.Store, bill *billing.Service, eng *engine.Engine, logger *slog.Logger) error {
	me, created, err := accounts.EnsureDev(ctx, acc.Email, acc.Password)
	if err != nil {
		return fmt.Errorf("dev account: %w", err)
	}
	if bill.Enabled() { // off, every account is unlimited
		if err := bill.GrantLifetime(ctx, acc.Email); err != nil {
			return fmt.Errorf("dev account: access: %w", err)
		}
	}
	snap, err := eng.Bootstrap(ctx, me.WorkspaceID)
	if err != nil {
		return fmt.Errorf("dev account: read the workspace: %w", err)
	}
	if muts := devLifePages(snap); len(muts) > 0 {
		if err := eng.ApplySystem(entity.WithActor(ctx, me.UserID), me.WorkspaceID, muts); err != nil {
			return fmt.Errorf("dev account: life pages: %w", err)
		}
	}
	if created {
		muts, err := devSeed(snap, time.Now(), localZone())
		if err != nil {
			return fmt.Errorf("dev account: example plan: %w", err)
		}
		if err := eng.ApplySystem(entity.WithActor(ctx, me.UserID), me.WorkspaceID, muts); err != nil {
			return fmt.Errorf("dev account: example plan: %w", err)
		}
	}
	if err := sessions.Share(ctx, me.UserID, acc.Token); err != nil {
		return fmt.Errorf("dev account: %w", err)
	}
	logger.Info("dev account ready: one session for every stand", "created", created)
	return nil
}

// devLifePages switches the life pages on for the dev account unless somebody has switched them, either way: on
// todopia's site an account that never chose has them off (ADR 0111), and the dev account is where they are worked on.
func devLifePages(snap *pb.Snapshot) []*pb.Mutation {
	var muts []*pb.Mutation
	for _, us := range snap.GetUserSettings() {
		if us.GetLifePages() != pb.LifePages_LIFE_PAGES_UNSPECIFIED {
			continue
		}
		muts = append(muts, &pb.Mutation{Entity: pb.EntityKind_ENTITY_KIND_USER_SETTINGS, Id: us.GetId(), Op: pb.Op_OP_UPDATE,
			Patch: &pb.Mutation_UserSettings{UserSettings: &pb.UserSettings{LifePages: pb.LifePages_LIFE_PAGES_ON}},
			Mask:  &fieldmaskpb.FieldMask{Paths: []string{"life_pages"}}})
	}
	return muts
}

// localZone is this machine's zone by its IANA name, which a timed task stores (time.Local has no name); UTC when
// unknown.
func localZone() *time.Location {
	target, _ := os.Readlink("/etc/localtime")
	if _, name, ok := strings.Cut(target, "zoneinfo/"); ok {
		if loc, err := time.LoadLocation(name); err == nil {
			return loc
		}
	}
	return time.UTC
}

// devPhoto is an Unsplash photo of the live demo's (web/src/app/demo/seed.ts).
func devPhoto(id, path, ixid, color, name, user string) *pb.TaskCover {
	return &pb.TaskCover{Source: pb.CoverSource_COVER_SOURCE_UNSPLASH, Ref: "https://images.unsplash.com/" + path + "?ixid=" + ixid + "&ixlib=rb-4.1.0",
		Color: color, FocusX: 50, FocusY: 50, PhotoId: id, AuthorName: name, AuthorUsername: user}
}

var (
	devForest = devPhoto("EWzWAuS1WYs", "photo-1609625743823-f4960243e496", "M3wxMTM3NDMwfDB8MXxzZWFyY2h8Mnx8Zm9yZXN0JTIwd2Fsa3xlbnwxfDB8fHwxNzk1NTE1MzgzfDA", "#40400c", "Jan Huber", "jan_huber")
	devDinner = devPhoto("fb0_wj2MZk4", "photo-1536392706976-e486e2ba97af", "M3wxMTM3NDMwfDB8MXxzZWFyY2h8Mnx8ZGlubmVyJTIwZnJpZW5kcyUyMHRhYmxlfGVufDF8MHx8fDE3OTU1MTUzODZ8MA", "#260c0c", "M F", "mfe1")
	devLisbon = devPhoto("ljhCEaHYWJ8", "photo-1585208798174-6cedd86e019a", "M3wxMTM3NDMwfDB8MXxzZWFyY2h8MXx8bGlzYm9ufGVufDF8MHx8fDE3OTU1MTUzODd8MA", "#d9d9d9", "Aayush Gupta", "aayush_gupta")
)

// devLists are the example lists, beside the Inbox.
var devLists = []struct {
	name, color, parent string
	cover               *pb.TaskCover
}{
	{name: "Work", color: "blue"},
	{name: "Website launch", color: "purple", parent: "Work"},
	{name: "Home", color: "orange"},
	{name: "Health", color: "green", cover: devForest},
}

// devTask is an example task: timed from..to ("15:04") on a day counted from today, all day without them, or with no
// date (loose).
type devTask struct {
	list, title, notes string
	day                int
	from, to           string
	loose              bool
	priority           uint32
	cover              *pb.TaskCover
	subtasks           []string
}

var devTasks = []devTask{
	{list: "Work", title: "Weekly planning", day: -1, from: "09:00", to: "09:45", notes: "Three outcomes for the week, not thirty tasks."},
	{list: "Health", title: "Gym", day: -1, from: "18:00", to: "19:00"},
	{list: "Work", title: "Team meeting", day: 0, from: "09:00", to: "10:00", notes: "Wins, blockers, one decision. *Keep it to an hour.*"},
	{list: "Work", title: "Prepare the presentation", day: 0, from: "10:30", to: "12:00", priority: 3, notes: "Start with the **one number** that matters.",
		subtasks: []string{"Outline", "Slides", "Rehearse once"}},
	{list: "Home", title: "Lunch with Anna", day: 0, from: "12:30", to: "13:45", cover: devDinner},
	{list: "Home", title: "Groceries", day: 0, from: "17:30", to: "18:15", subtasks: []string{"Milk", "Bread", "Coffee"}},
	{list: "Website launch", title: "Focus time: the landing page", day: 1, from: "10:00", to: "12:30", priority: 2},
	{list: "Health", title: "Long walk", day: 1, from: "15:00", to: "16:30", notes: "The forest trail, no headphones."},
	{list: "Website launch", title: "Project review", day: 2, from: "09:30", to: "11:00", priority: 2},
	{list: "Health", title: "Run 5 km", day: 3, from: "18:00", to: "19:00"},
	{list: "Home", title: "Pay the rent", day: 1, priority: 3},
	{title: "Renew the passport", loose: true, notes: "Photos first."},
	{title: "Book flights to Lisbon", loose: true, cover: devLisbon},
	{list: "Website launch", title: "Write the release notes", loose: true},
	{list: "Home", title: "Order a new lamp", loose: true},
}

// devSeed is the example plan of a new dev account as system mutations on snap, its workspace: the welcome tour
// skipped, the lists and the tasks around now's day in loc. A timed task that has ended is done.
func devSeed(snap *pb.Snapshot, now time.Time, loc *time.Location) ([]*pb.Mutation, error) {
	if len(snap.GetLists()) == 0 {
		return nil, errors.New("the workspace has no Inbox")
	}
	var muts []*pb.Mutation
	for _, us := range snap.GetUserSettings() {
		muts = append(muts, &pb.Mutation{Entity: pb.EntityKind_ENTITY_KIND_USER_SETTINGS, Id: us.GetId(), Op: pb.Op_OP_UPDATE,
			Patch: &pb.Mutation_UserSettings{UserSettings: &pb.UserSettings{}}, Mask: &fieldmaskpb.FieldMask{Paths: []string{"onboarding_pending"}}})
	}
	inbox := snap.GetLists()[0]
	lists := map[string]string{"": inbox.GetId()}
	for i, key := range planner.KeysAfter(inbox.GetSortKey(), len(devLists)) {
		l := devLists[i]
		id, err := uuid.NewV7()
		if err != nil {
			return nil, err
		}
		lists[l.name] = id.String()
		p := &pb.List{Name: l.name, Color: l.color, SortKey: key, Kind: pb.ListKind_LIST_KIND_CUSTOM, Cover: l.cover}
		if l.parent != "" {
			p.ParentId = lists[l.parent]
		}
		muts = append(muts, &pb.Mutation{Entity: pb.EntityKind_ENTITY_KIND_LIST, Id: id.String(), Op: pb.Op_OP_CREATE, Patch: &pb.Mutation_List{List: p},
			Mask: &fieldmaskpb.FieldMask{Paths: []string{"name", "parent_id", "color", "sort_key", "kind", "cover"}}})
	}

	create := func(t *pb.Task) (string, error) {
		id, err := uuid.NewV7()
		if err != nil {
			return "", err
		}
		muts = append(muts, &pb.Mutation{Entity: pb.EntityKind_ENTITY_KIND_TASK, Id: id.String(), Op: pb.Op_OP_CREATE, Patch: &pb.Mutation_Task{Task: t},
			Mask: &fieldmaskpb.FieldMask{Paths: []string{"list_id", "parent_task_id", "title", "description_md", "status", "priority", "sort_key",
				"completed_at", "schedule_kind", "start_date", "end_date", "start_at", "end_at", "tz", "cover"}}})
		return id.String(), nil
	}
	today := now.In(loc)
	for i, key := range planner.KeysAfter("", len(devTasks)) {
		s := devTasks[i]
		t := &pb.Task{ListId: lists[s.list], Title: s.title, DescriptionMd: s.notes, Priority: s.priority, SortKey: key, Cover: s.cover,
			Status: pb.TaskStatus_TASK_STATUS_TODO, ScheduleKind: pb.ScheduleKind_SCHEDULE_KIND_NONE}
		switch day := time.Date(today.Year(), today.Month(), today.Day()+s.day, 0, 0, 0, 0, loc); {
		case s.loose:
		case s.from == "":
			t.ScheduleKind = pb.ScheduleKind_SCHEDULE_KIND_ALL_DAY
			t.StartDate, t.EndDate = day.Format(time.DateOnly), day.Format(time.DateOnly)
		default:
			var at [2]time.Time
			for j, clock := range []string{s.from, s.to} {
				c, err := time.Parse("15:04", clock)
				if err != nil {
					return nil, err
				}
				at[j] = time.Date(day.Year(), day.Month(), day.Day(), c.Hour(), c.Minute(), 0, 0, loc)
			}
			t.ScheduleKind, t.Tz = pb.ScheduleKind_SCHEDULE_KIND_TIMED, loc.String()
			t.StartAt, t.EndAt = timestamppb.New(at[0]), timestamppb.New(at[1])
			if !at[1].After(now) {
				t.Status, t.CompletedAt = pb.TaskStatus_TASK_STATUS_DONE, t.EndAt
			}
		}
		id, err := create(t)
		if err != nil {
			return nil, err
		}
		for j, key := range planner.KeysAfter("", len(s.subtasks)) {
			if _, err := create(&pb.Task{ListId: t.ListId, ParentTaskId: id, Title: s.subtasks[j], SortKey: key, Status: t.Status, CompletedAt: t.CompletedAt,
				ScheduleKind: pb.ScheduleKind_SCHEDULE_KIND_NONE}); err != nil {
				return nil, err
			}
		}
	}
	return muts, nil
}
