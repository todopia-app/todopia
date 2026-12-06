package main

import (
	"context"
	"encoding/json"
	"flag"
	"fmt"
	"io"
	"strings"
	"time"

	"github.com/google/uuid"
	"google.golang.org/protobuf/types/known/fieldmaskpb"
	"google.golang.org/protobuf/types/known/timestamppb"

	"todopia/server/internal/calendars/diff"
	"todopia/server/internal/calendars/model"
	"todopia/server/internal/planner/calendar"
	"todopia/server/internal/planner/task"
	"todopia/server/internal/platform/config"
	"todopia/server/internal/platform/db"
	"todopia/server/internal/platform/db/q"
	pb "todopia/server/internal/platform/pb/todopia/sync/v1"
	"todopia/server/internal/sync/engine"
	"todopia/server/internal/sync/entity"
)

// devCalendarEmail is the seeded Google account's address.
const devCalendarEmail = "work@example.com"

// devCalendarOut is dev-calendar-seed's one line of output.
type devCalendarOut struct {
	Account   string `json:"account_id"`
	Calendars int    `json:"calendars"`
	Events    int    `json:"events"`
}

// runDevCalendarSeed writes a connected Google account (work@example.com) with two shown calendars,
// "Meetings" and "Team OOO", and five days of meetings from today (in the user's zone)
// into the dev user's personal workspace, through the sync engine as the calendars loop writes them
// (change rows: a client's next catch-up gets them). Nothing is fetched: the account has no token
// and no jobs, so the loop never touches it. A user who already has a calendar account is refused.
// Refused when TP_ENV=prod.
func runDevCalendarSeed(ctx context.Context, cfg config.Config, args []string, stdout, stderr io.Writer) int {
	if cfg.Env == "prod" {
		_, _ = fmt.Fprintln(stderr, "dev-calendar-seed is disabled when TP_ENV=prod")
		return 1
	}
	fail := func(err error) int {
		_, _ = fmt.Fprintln(stderr, err)
		return 1
	}
	pool, err := db.Open(ctx, cfg.DatabaseURL)
	if err != nil {
		return fail(err)
	}
	defer pool.Close()
	qs := q.New(pool)
	u, err := qs.GetUserByEmail(ctx, args[0])
	if err != nil {
		return fail(fmt.Errorf("dev-calendar-seed: no user %s: %w", args[0], err))
	}
	if n, err := qs.CountUserCalendarAccounts(ctx, u.ID); err != nil {
		return fail(err)
	} else if n > 0 {
		return fail(fmt.Errorf("dev-calendar-seed: %s already has a calendar account", args[0]))
	}
	w, err := qs.GetPersonalWorkspaceForUser(ctx, u.ID)
	if err != nil {
		return fail(fmt.Errorf("dev-calendar-seed: no personal workspace: %w", err))
	}
	ws := uuid.UUID(w.ID.Bytes)
	loc := time.UTC
	if zone, err := qs.OwnerTimezone(ctx, w.ID); err == nil && zone != "" {
		if l, err := time.LoadLocation(zone); err == nil {
			loc = l
		}
	}
	account, err := uuid.NewV7()
	if err != nil {
		return fail(err)
	}
	accountMut, calMuts, eventMuts := devCalendarMutations(ws, uuid.UUID(u.ID.Bytes), account, time.Now(), loc)
	muts := append(append([]*pb.Mutation{accountMut}, calMuts...), eventMuts...)
	eng := engine.New(pool, entity.Default(entity.Options{StorageQuotaDefault: cfg.StorageQuotaBytes, StorageQuotaPaid: cfg.StorageQuotaPaidBytes}), noopPub{}, time.Now)
	if err := eng.ApplySystemFn(ctx, ws, func(ctx context.Context, tx *engine.SystemTx) error {
		return tx.Apply(ctx, muts)
	}); err != nil {
		return fail(fmt.Errorf("dev-calendar-seed: write: %w", err))
	}
	line, err := json.Marshal(devCalendarOut{Account: account.String(), Calendars: len(calMuts), Events: len(eventMuts)})
	if err != nil {
		return fail(err)
	}
	_, _ = fmt.Fprintf(stdout, "%s\n", line)
	return 0
}

// devCalendarMutations are the seed's system mutations: the account, its two calendars (loaded and
// shown) and five days of meetings from today in loc (a standup each day, so today always has one).
func devCalendarMutations(ws, user, account uuid.UUID, now time.Time, loc *time.Location) (*pb.Mutation, []*pb.Mutation, []*pb.Mutation) {
	accountMut := &pb.Mutation{Entity: pb.EntityKind_ENTITY_KIND_CALENDAR_ACCOUNT, Id: account.String(), Op: pb.Op_OP_CREATE,
		Mask: &fieldmaskpb.FieldMask{Paths: []string{"user_id", "provider", "email", "display_name", "state", "last_synced_at"}},
		Patch: &pb.Mutation_CalendarAccount{CalendarAccount: &pb.CalendarAccount{UserId: user.String(),
			Provider: pb.CalendarProvider_CALENDAR_PROVIDER_GOOGLE, Email: devCalendarEmail, DisplayName: "Work",
			State: pb.CalendarAccountState_CALENDAR_ACCOUNT_STATE_OK, LastSyncedAt: timestamppb.New(now)}}}
	calMuts, _ := diff.Calendars(ws, account, nil, []model.Calendar{
		{ProviderID: "meetings", Name: "Meetings", Color: "blue", Primary: true, Selected: true, Access: calendar.AccessOwner},
		{ProviderID: "team-ooo", Name: "Team OOO", Color: "amber", Selected: true, Access: calendar.AccessReader},
	}, nil)
	for _, m := range calMuts {
		m.GetExternalCalendar().LoadState = pb.CalendarLoadState_CALENDAR_LOAD_STATE_LOADED
	}
	meetings, ooo := model.CalendarID(account, "meetings"), model.CalendarID(account, "team-ooo")

	local := now.In(loc)
	today := time.Date(local.Year(), local.Month(), local.Day(), 0, 0, 0, 0, loc)
	timed := func(cal uuid.UUID, id string, day, hour, minute, minutes int, title string) calendar.Event {
		start := time.Date(today.Year(), today.Month(), today.Day()+day, hour, minute, 0, 0, loc)
		end := start.Add(time.Duration(minutes) * time.Minute)
		return calendar.Event{ID: model.OccurrenceID(cal, id, start.UTC().Format(time.RFC3339)), CalendarID: cal, Title: title,
			ScheduleKind: task.ScheduleTimed, StartAt: &start, EndAt: &end, TZ: loc.String(),
			Response: calendar.ResponseAccepted, Kind: calendar.KindDefault}
	}
	allDay := func(cal uuid.UUID, id string, day, days int, title, kind string) calendar.Event {
		from := today.AddDate(0, 0, day)
		to := from.AddDate(0, 0, days-1)
		start := task.Date{Year: from.Year(), Month: from.Month(), Day: from.Day()}
		end := task.Date{Year: to.Year(), Month: to.Month(), Day: to.Day()}
		return calendar.Event{ID: model.OccurrenceID(cal, id, start.String()), CalendarID: cal, Title: title,
			ScheduleKind: task.ScheduleAllDay, StartDate: &start, EndDate: &end, Response: calendar.ResponseNone, Kind: kind}
	}
	var events []calendar.Event
	for day := range 5 {
		standup := timed(meetings, "standup", day, 9, 30, 15, "Daily standup")
		standup.Recurring = true
		events = append(events, standup)
	}
	sync := timed(meetings, "weekly-sync", 2, 14, 0, 60, "Weekly sync")
	sync.Recurring, sync.ConferenceURL = true, "https://meet.google.com/abc-defg-hij"
	review := timed(meetings, "design-review", 1, 16, 0, 60, "Design review")
	review.Response, review.Location = calendar.ResponseTentative, "Room 4"
	oneOnOne := timed(meetings, "one-on-one", 3, 11, 0, 30, "1:1 with Sam")
	oneOnOne.Response, oneOnOne.Description = calendar.ResponseNeedsAction, "Agenda: https://example.com/agenda"
	events = append(events, sync, review, oneOnOne,
		allDay(ooo, "alex-out", 0, 2, "Alex out", calendar.KindOutOfOffice),
		allDay(ooo, "offsite", 4, 1, "Company offsite", calendar.KindDefault))
	occs := make([]model.Occurrence, len(events))
	for i, e := range events {
		e.WorkspaceID = ws
		occs[i] = model.Occurrence{Event: e}
	}
	return accountMut, calMuts, diff.Events(ws, nil, occs)
}

// parseEmailFlag returns the --email of dev-calendar-seed.
func parseEmailFlag(args []string) (string, bool) {
	fs := flag.NewFlagSet("dev-calendar-seed", flag.ContinueOnError)
	fs.SetOutput(io.Discard)
	email := fs.String("email", "", "")
	if err := fs.Parse(args); err != nil || fs.NArg() != 0 || strings.TrimSpace(*email) == "" {
		return "", false
	}
	return strings.ToLower(strings.TrimSpace(*email)), true
}
