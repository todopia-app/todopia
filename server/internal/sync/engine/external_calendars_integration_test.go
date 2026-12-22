//go:build integration

package engine_test

import (
	"context"
	"errors"
	"testing"
	"time"

	"github.com/google/uuid"
	"google.golang.org/protobuf/types/known/timestamppb"

	"todopia/server/internal/planner"
	"todopia/server/internal/platform/db/q"
	pb "todopia/server/internal/platform/pb/todopia/sync/v1"
	"todopia/server/internal/sync/engine"
)

// External calendars (spec 2026-11-27 §6.1, ADR 0045): the server writes the three kinds; a client
// may only UPDATE an external calendar's hidden and color.

const (
	kindAcc = pb.EntityKind_ENTITY_KIND_CALENDAR_ACCOUNT
	kindCal = pb.EntityKind_ENTITY_KIND_EXTERNAL_CALENDAR
	kindEv  = pb.EntityKind_ENTITY_KIND_EXTERNAL_EVENT
)

func accCreate(id, user uuid.UUID) *pb.Mutation {
	return &pb.Mutation{ClientMutId: uuid.NewString(), Entity: kindAcc, Id: id.String(), Op: pb.Op_OP_CREATE,
		Mask: mask("user_id", "provider", "email", "display_name", "state"),
		Patch: &pb.Mutation_CalendarAccount{CalendarAccount: &pb.CalendarAccount{UserId: user.String(),
			Provider: pb.CalendarProvider_CALENDAR_PROVIDER_GOOGLE, Email: "work@example.com", DisplayName: "Work",
			State: pb.CalendarAccountState_CALENDAR_ACCOUNT_STATE_OK}}}
}

func calCreate(id, acc uuid.UUID, hidden bool) *pb.Mutation {
	return &pb.Mutation{ClientMutId: uuid.NewString(), Entity: kindCal, Id: id.String(), Op: pb.Op_OP_CREATE,
		Mask: mask("account_id", "name", "color", "hidden", "primary", "access", "load_state", "sort_key"),
		Patch: &pb.Mutation_ExternalCalendar{ExternalCalendar: &pb.ExternalCalendar{AccountId: acc.String(), Name: "Meetings",
			Color: "blue", Hidden: hidden, Primary: true, Access: pb.CalendarAccess_CALENDAR_ACCESS_OWNER,
			LoadState: pb.CalendarLoadState_CALENDAR_LOAD_STATE_LOADED, SortKey: "a"}}}
}

func evCreate(id, cal uuid.UUID, start time.Time) *pb.Mutation {
	return &pb.Mutation{ClientMutId: uuid.NewString(), Entity: kindEv, Id: id.String(), Op: pb.Op_OP_CREATE,
		Mask: mask("calendar_id", "title", "schedule_kind", "start_at", "end_at", "tz", "response", "kind", "conference_url"),
		Patch: &pb.Mutation_ExternalEvent{ExternalEvent: &pb.ExternalEvent{CalendarId: cal.String(), Title: "Weekly sync",
			ScheduleKind: pb.ScheduleKind_SCHEDULE_KIND_TIMED, StartAt: timestamppb.New(start),
			EndAt: timestamppb.New(start.Add(30 * time.Minute)), Tz: "Europe/Berlin",
			Response: pb.EventResponse_EVENT_RESPONSE_TENTATIVE, Kind: pb.EventKind_EVENT_KIND_DEFAULT,
			ConferenceUrl: "https://meet.google.com/abc-defg-hij"}}}
}

func calUpdate(id uuid.UUID, cal *pb.ExternalCalendar, paths ...string) *pb.Mutation {
	return &pb.Mutation{ClientMutId: uuid.NewString(), Entity: kindCal, Id: id.String(), Op: pb.Op_OP_UPDATE,
		Mask: mask(paths...), Patch: &pb.Mutation_ExternalCalendar{ExternalCalendar: cal}}
}

// system applies muts as the server, in one transaction.
func (e *env) system(muts ...*pb.Mutation) error {
	return e.eng.ApplySystemFn(e.ctx, e.ws, func(ctx context.Context, tx *engine.SystemTx) error {
		return tx.Apply(ctx, muts)
	})
}

// seedExternal creates an account, a calendar and an event as the server; it returns their ids.
func (e *env) seedExternal(hidden bool) (acc, cal, ev uuid.UUID) {
	e.t.Helper()
	acc, cal, ev = uuid.New(), uuid.New(), uuid.New()
	start := e.clk.now().Add(24 * time.Hour)
	if err := e.system(accCreate(acc, e.user), calCreate(cal, acc, hidden), evCreate(ev, cal, start)); err != nil {
		e.t.Fatal(err)
	}
	return acc, cal, ev
}

func (e *env) calendarRow(id uuid.UUID) q.ExternalCalendar {
	e.t.Helper()
	r, err := e.qs.GetExternalCalendar(e.ctx, pgu(id))
	if err != nil {
		e.t.Fatal(err)
	}
	return r
}

func wantCode(t *testing.T, err error, code planner.Code) {
	t.Helper()
	var pe *planner.Error
	if !errors.As(err, &pe) || pe.Code != code {
		t.Fatalf("got %v, want planner code %d", err, code)
	}
}

func TestClientCannotCreateExternalRows(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	acc, cal := uuid.New(), uuid.New()
	res := e.apply(accCreate(acc, e.user), calCreate(cal, acc, false), evCreate(uuid.New(), cal, e.clk.now()))
	for _, r := range res {
		wantReject(t, r, pb.RejectCode_REJECT_CODE_FORBIDDEN)
	}
}

func TestSystemWritesAndPurges(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	acc, cal, ev := e.seedExternal(false)
	chs := e.changes(provisioned)
	if len(chs) != 3 || chs[0].GetCalendarAccount() == nil || chs[1].GetExternalCalendar() == nil || chs[2].GetExternalEvent() == nil {
		t.Fatalf("changes = %v, want the account, the calendar and the event", chs)
	}
	got := chs[2].GetExternalEvent()
	if got.Title != "Weekly sync" || got.Tz != "Europe/Berlin" || got.Response != pb.EventResponse_EVENT_RESPONSE_TENTATIVE ||
		got.ConferenceUrl != "https://meet.google.com/abc-defg-hij" || got.CreatedAt == nil || got.WorkspaceId != e.ws.String() {
		t.Fatalf("event change row = %v", got)
	}
	if err := e.system(purgeMut(kindCal, cal)); err == nil {
		t.Fatal("a calendar with events was purged")
	} else {
		wantCode(t, err, planner.CodeHasChildren)
	}
	if err := e.system(purgeMut(kindAcc, acc)); err == nil {
		t.Fatal("an account with calendars was purged")
	} else {
		wantCode(t, err, planner.CodeHasChildren)
	}
	if err := e.system(purgeMut(kindEv, ev), purgeMut(kindCal, cal), purgeMut(kindAcc, acc)); err != nil {
		t.Fatal(err)
	}
	chs = e.changes(provisioned + 3)
	if len(chs) != 3 {
		t.Fatalf("purge changes = %d, want 3", len(chs))
	}
	for _, c := range chs {
		if c.Op != pb.Op_OP_PURGE || c.Row != nil {
			t.Fatalf("change %v is not a purge", c)
		}
	}
}

func TestClientTogglesHidden(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	_, cal, _ := e.seedExternal(false)
	if r := e.calendarRow(cal); r.Hidden || r.HiddenSince.Valid {
		t.Fatalf("new shown calendar: hidden %v since %v", r.Hidden, r.HiddenSince)
	}
	e.clk.set(e.clk.now().Add(time.Hour))
	ackID(t, e.apply(calUpdate(cal, &pb.ExternalCalendar{Hidden: true}, "hidden"))[0])
	r := e.calendarRow(cal)
	if !r.Hidden || !r.HiddenSince.Valid || !r.HiddenSince.Time.Equal(e.clk.now()) {
		t.Fatalf("hidden %v since %v, want since %v", r.Hidden, r.HiddenSince, e.clk.now())
	}
	chs := e.changes(provisioned + 3)
	if len(chs) != 1 || !chs[0].GetExternalCalendar().Hidden {
		t.Fatalf("delta = %v, want the hidden calendar", chs)
	}
	ackID(t, e.apply(calUpdate(cal, &pb.ExternalCalendar{Hidden: false}, "hidden"))[0])
	if r := e.calendarRow(cal); r.Hidden || r.HiddenSince.Valid {
		t.Fatalf("shown again: hidden %v since %v", r.Hidden, r.HiddenSince)
	}
}

func TestSystemCreateHiddenCalendarSetsHiddenSince(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	_, cal, _ := e.seedExternal(true)
	if r := e.calendarRow(cal); !r.Hidden || !r.HiddenSince.Valid || !r.HiddenSince.Time.Equal(e.clk.now()) {
		t.Fatalf("hidden %v since %v", r.Hidden, r.HiddenSince)
	}
}

func TestHiddenSinceFollowsLastWriter(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	_, cal, _ := e.seedExternal(false)
	for i, hidden := range []bool{true, false, true} {
		e.clk.set(e.clk.now().Add(time.Minute))
		ackID(t, e.apply(calUpdate(cal, &pb.ExternalCalendar{Hidden: hidden}, "hidden"))[0])
		if i == 1 { // a second device writes the same value: hidden_since does not move
			ackID(t, e.apply(calUpdate(cal, &pb.ExternalCalendar{Hidden: false}, "hidden"))[0])
		}
	}
	if r := e.calendarRow(cal); !r.Hidden || !r.HiddenSince.Time.Equal(e.clk.now()) {
		t.Fatalf("hidden %v since %v, want since %v", r.Hidden, r.HiddenSince, e.clk.now())
	}
	e.clk.set(e.clk.now().Add(time.Minute))
	before := e.calendarRow(cal).HiddenSince.Time
	ackID(t, e.apply(calUpdate(cal, &pb.ExternalCalendar{Hidden: true}, "hidden"))[0])
	if r := e.calendarRow(cal); !r.HiddenSince.Time.Equal(before) {
		t.Fatalf("hidden twice: since moved from %v to %v", before, r.HiddenSince.Time)
	}
}

func TestClientSetsColor(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	_, cal, _ := e.seedExternal(false)
	if e.calendarRow(cal).ColorSetByUser {
		t.Fatal("a new calendar's colour is the provider's")
	}
	ackID(t, e.apply(calUpdate(cal, &pb.ExternalCalendar{Color: "green"}, "color"))[0])
	if r := e.calendarRow(cal); r.Color != "green" || !r.ColorSetByUser {
		t.Fatalf("color %q set by user %v", r.Color, r.ColorSetByUser)
	}
	wantReject(t, e.apply(calUpdate(cal, &pb.ExternalCalendar{Color: "teal"}, "color"))[0], pb.RejectCode_REJECT_CODE_INVALID)
}

func TestClientCannotUpdateName(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	acc, cal, ev := e.seedExternal(false)
	res := e.apply(
		calUpdate(cal, &pb.ExternalCalendar{Name: "Other"}, "name"),
		calUpdate(cal, &pb.ExternalCalendar{LoadState: pb.CalendarLoadState_CALENDAR_LOAD_STATE_OFF}, "load_state"),
		&pb.Mutation{ClientMutId: uuid.NewString(), Entity: kindEv, Id: ev.String(), Op: pb.Op_OP_UPDATE, Mask: mask("title"),
			Patch: &pb.Mutation_ExternalEvent{ExternalEvent: &pb.ExternalEvent{Title: "x"}}},
		&pb.Mutation{ClientMutId: uuid.NewString(), Entity: kindAcc, Id: acc.String(), Op: pb.Op_OP_UPDATE, Mask: mask("email"),
			Patch: &pb.Mutation_CalendarAccount{CalendarAccount: &pb.CalendarAccount{Email: "x@example.com"}}},
		purgeMut(kindEv, ev),
	)
	for _, r := range res {
		wantReject(t, r, pb.RejectCode_REJECT_CODE_FORBIDDEN)
	}
}

func TestExternalRowsNeverTrashed(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	_, cal, ev := e.seedExternal(false)
	for _, m := range []*pb.Mutation{delMut(kindCal, cal, uuid.New()), delMut(kindEv, ev, uuid.New())} {
		wantReject(t, e.apply(m)[0], pb.RejectCode_REJECT_CODE_INVALID)
		if err := e.system(m); err == nil {
			t.Fatalf("the server trashed %v", m.Entity)
		}
	}
}

func TestEventWithoutCalendarRefused(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	err := e.system(evCreate(uuid.New(), uuid.New(), e.clk.now()))
	wantCode(t, err, planner.CodeNotFound)
	acc := uuid.New()
	wantCode(t, e.system(calCreate(uuid.New(), acc, false)), planner.CodeNotFound)
}

func TestBootstrapCarriesExternalRows(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	acc, cal, ev := e.seedExternal(false)
	snap, err := e.eng.Bootstrap(e.ctx, e.ws)
	if err != nil {
		t.Fatal(err)
	}
	if len(snap.CalendarAccounts) != 1 || snap.CalendarAccounts[0].Id != acc.String() || snap.CalendarAccounts[0].Email != "work@example.com" {
		t.Fatalf("accounts = %v", snap.CalendarAccounts)
	}
	if len(snap.ExternalCalendars) != 1 || snap.ExternalCalendars[0].Id != cal.String() || !snap.ExternalCalendars[0].Primary {
		t.Fatalf("calendars = %v", snap.ExternalCalendars)
	}
	if len(snap.ExternalEvents) != 1 || snap.ExternalEvents[0].Id != ev.String() || snap.ExternalEvents[0].StartAt == nil {
		t.Fatalf("events = %v", snap.ExternalEvents)
	}
}

func TestApplySystemFnPublishes(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	e.seedExternal(false)
	if len(e.pub.resets) != 0 {
		t.Fatalf("resets = %v, want none", e.pub.resets)
	}
	last := e.pub.got[len(e.pub.got)-1]
	if len(last) != 3 {
		t.Fatalf("published %d changes, want 3", len(last))
	}
}

func TestApplySystemFnSideRows(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	acc, cal := uuid.New(), uuid.New()
	err := e.eng.ApplySystemFn(e.ctx, e.ws, func(ctx context.Context, tx *engine.SystemTx) error {
		if err := tx.Apply(ctx, []*pb.Mutation{accCreate(acc, e.user), calCreate(cal, acc, false)}); err != nil {
			return err
		}
		return tx.Queries().InsertExternalCalendarSource(ctx, q.InsertExternalCalendarSourceParams{
			CalendarID: pgu(cal), AccountID: pgu(acc), ProviderID: "primary", Tz: "Europe/Berlin"})
	})
	if err != nil {
		t.Fatal(err)
	}
	if n := len(e.changes(provisioned)); n != 2 {
		t.Fatalf("changes = %d, want 2", n)
	}
	// An error from fn rolls back the mutations it applied.
	boom := errors.New("boom")
	acc2 := uuid.New()
	err = e.eng.ApplySystemFn(e.ctx, e.ws, func(ctx context.Context, tx *engine.SystemTx) error {
		if err := tx.Apply(ctx, []*pb.Mutation{accCreate(acc2, e.user)}); err != nil {
			return err
		}
		return boom
	})
	if !errors.Is(err, boom) {
		t.Fatalf("err = %v, want boom", err)
	}
	if _, err := e.qs.GetCalendarAccount(e.ctx, pgu(acc2)); err == nil {
		t.Fatal("the account of a failed call was kept")
	}
}
