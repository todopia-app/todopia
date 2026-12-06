package diff

import (
	"fmt"
	"slices"
	"testing"
	"time"

	"github.com/google/uuid"

	"todopia/server/internal/calendars/model"
	"todopia/server/internal/planner/calendar"
	"todopia/server/internal/planner/task"
	pb "todopia/server/internal/platform/pb/todopia/sync/v1"
	"todopia/server/internal/sync/entity"
)

var (
	ws  = uuid.MustParse("11111111-1111-4111-8111-111111111111")
	acc = uuid.MustParse("22222222-2222-4222-8222-222222222222")
	cal = model.CalendarID(acc, "primary")
)

func occ(i int, start time.Time) model.Occurrence {
	s, e := start.UTC(), start.Add(30*time.Minute).UTC()
	return model.Occurrence{Event: calendar.Event{
		ID: model.OccurrenceID(cal, fmt.Sprintf("e%d", i), ""), CalendarID: cal, Title: fmt.Sprintf("Meeting %d", i),
		ScheduleKind: task.ScheduleTimed, StartAt: &s, EndAt: &e, TZ: "Europe/Berlin",
		Response: calendar.ResponseAccepted, Kind: calendar.KindDefault, ConferenceURL: "https://meet.google.com/x",
	}}
}

// stored is what the database holds for these occurrences: the codec's form, with timestamps.
func stored(os ...model.Occurrence) []*pb.ExternalEvent {
	out := make([]*pb.ExternalEvent, len(os))
	for i, o := range os {
		ev := o.Event
		ev.WorkspaceID = ws
		out[i] = entity.ToPBExternalEvent(entity.ExternalEventRow{Event: ev,
			CreatedAt: time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC), UpdatedAt: time.Date(2026, 1, 2, 0, 0, 0, 0, time.UTC)})
	}
	return out
}

func paths(m *pb.Mutation) []string { return m.GetMask().GetPaths() }

func TestDiffNothingEqual(t *testing.T) {
	base := time.Date(2026, 11, 2, 9, 0, 0, 0, time.UTC)
	next := make([]model.Occurrence, 2000)
	for i := range next {
		next[i] = occ(i, base.Add(time.Duration(i)*time.Hour))
	}
	have := stored(next...)
	began := time.Now()
	muts := Events(ws, have, next)
	if took := time.Since(began); took > 20*time.Millisecond {
		t.Logf("diff of 2 000 took %v (budget 20 ms; noisy under -race or load)", took)
	}
	if len(muts) != 0 {
		t.Fatalf("%d mutations for equal rows, first %v", len(muts), muts[0])
	}
}

func TestDiffMaskOnlyChanged(t *testing.T) {
	base := time.Date(2026, 11, 2, 9, 0, 0, 0, time.UTC)
	before := occ(1, base)
	after := occ(1, base.Add(2*time.Hour))
	muts := Events(ws, stored(before), []model.Occurrence{after})
	if len(muts) != 1 {
		t.Fatalf("mutations = %v", muts)
	}
	m := muts[0]
	if m.Op != pb.Op_OP_UPDATE || m.Entity != pb.EntityKind_ENTITY_KIND_EXTERNAL_EVENT || m.Id != after.ID.String() ||
		!slices.Equal(paths(m), []string{"start_at", "end_at"}) {
		t.Fatalf("update = %v mask %v", m, paths(m))
	}
	if !m.GetExternalEvent().GetStartAt().AsTime().Equal(*after.StartAt) {
		t.Fatalf("patch start = %v", m.GetExternalEvent().GetStartAt())
	}
	// A field cleared (the meeting link removed) is in the mask too.
	cleared := occ(1, base)
	cleared.ConferenceURL = ""
	muts = Events(ws, stored(before), []model.Occurrence{cleared})
	if len(muts) != 1 || !slices.Equal(paths(muts[0]), []string{"conference_url"}) {
		t.Fatalf("cleared = %v", muts)
	}
}

func TestDiffCreatesAndPurges(t *testing.T) {
	base := time.Date(2026, 11, 2, 9, 0, 0, 0, time.UTC)
	a, b, c := occ(1, base), occ(2, base), occ(3, base)
	moved := occ(2, base.Add(time.Hour))
	muts := Events(ws, stored(a, b), []model.Occurrence{moved, c})
	if len(muts) != 3 {
		t.Fatalf("mutations = %v", muts)
	}
	if muts[0].Op != pb.Op_OP_PURGE || muts[0].Id != a.ID.String() {
		t.Fatalf("first = %v, want the purge of a", muts[0])
	}
	if muts[1].Op != pb.Op_OP_UPDATE || muts[1].Id != b.ID.String() {
		t.Fatalf("second = %v, want the update of b", muts[1])
	}
	cr := muts[2]
	if cr.Op != pb.Op_OP_CREATE || cr.Id != c.ID.String() || cr.GetExternalEvent().GetCalendarId() != cal.String() ||
		!slices.Contains(paths(cr), "calendar_id") || !slices.Contains(paths(cr), "title") || cr.ClientMutId != "" {
		t.Fatalf("create = %v mask %v", cr, paths(cr))
	}
}

func TestDiffDeterministicOrder(t *testing.T) {
	base := time.Date(2026, 11, 2, 9, 0, 0, 0, time.UTC)
	var next []model.Occurrence
	for i := range 20 {
		next = append(next, occ(i, base))
	}
	a := Events(ws, nil, next)
	slices.Reverse(next)
	b := Events(ws, nil, next)
	for i := range a {
		if a[i].Id != b[i].Id {
			t.Fatal("order depends on the input's order")
		}
	}
	if !slices.IsSortedFunc(a, func(x, y *pb.Mutation) int {
		if x.Id < y.Id {
			return -1
		}
		return 1
	}) {
		t.Fatal("creates are not by id")
	}
}

func TestDiffDeclinedThenAccepted(t *testing.T) {
	// Round 1: the invitation is declined, so the expansion yields nothing and nothing is stored.
	if muts := Events(ws, nil, nil); len(muts) != 0 {
		t.Fatalf("round 1 = %v", muts)
	}
	// Round 2: accepted later: the occurrence is created.
	o := occ(7, time.Date(2026, 11, 5, 9, 0, 0, 0, time.UTC))
	if muts := Events(ws, nil, []model.Occurrence{o}); len(muts) != 1 || muts[0].Op != pb.Op_OP_CREATE {
		t.Fatalf("round 2 = %v", muts)
	}
}

func TestDiffAllDay(t *testing.T) {
	d1, d2 := task.Date{Year: 2026, Month: 12, Day: 1}, task.Date{Year: 2026, Month: 12, Day: 3}
	o := model.Occurrence{Event: calendar.Event{ID: model.OccurrenceID(cal, "a", ""), CalendarID: cal, Title: "Offsite",
		ScheduleKind: task.ScheduleAllDay, StartDate: &d1, EndDate: &d2, Response: calendar.ResponseNone, Kind: calendar.KindDefault}}
	if muts := Events(ws, stored(o), []model.Occurrence{o}); len(muts) != 0 {
		t.Fatalf("equal all-day = %v", muts)
	}
	longer := o
	d3 := task.Date{Year: 2026, Month: 12, Day: 4}
	longer.EndDate = &d3
	if muts := Events(ws, stored(o), []model.Occurrence{longer}); len(muts) != 1 || !slices.Equal(paths(muts[0]), []string{"end_date"}) {
		t.Fatalf("longer = %v", muts)
	}
}

func cals(next ...model.Calendar) []model.Calendar { return next }

func TestDiffCalendarsNewHiddenUnlessSelected(t *testing.T) {
	muts, gone := Calendars(ws, acc, nil, cals(
		model.Calendar{ProviderID: "primary", Name: "Meetings", Color: "blue", Primary: true, Selected: true, Access: calendar.AccessOwner},
		model.Calendar{ProviderID: "team", Name: "Team OOO", Color: "", Selected: false, Access: calendar.AccessReader},
	), nil)
	if len(gone) != 0 || len(muts) != 2 {
		t.Fatalf("muts %v gone %v", muts, gone)
	}
	byID := map[string]*pb.ExternalCalendar{}
	for _, m := range muts {
		if m.Op != pb.Op_OP_CREATE || m.Entity != pb.EntityKind_ENTITY_KIND_EXTERNAL_CALENDAR {
			t.Fatalf("mutation = %v", m)
		}
		byID[m.Id] = m.GetExternalCalendar()
	}
	p := byID[model.CalendarID(acc, "primary").String()]
	if p.Hidden || p.LoadState != pb.CalendarLoadState_CALENDAR_LOAD_STATE_LOADING || !p.Primary || p.AccountId != acc.String() || p.Color != "blue" {
		t.Fatalf("primary = %v", p)
	}
	team := byID[model.CalendarID(acc, "team").String()]
	if !team.Hidden || team.LoadState != pb.CalendarLoadState_CALENDAR_LOAD_STATE_OFF || team.Color != "neutral" {
		t.Fatalf("team = %v", team)
	}
}

func storedCal(c model.Calendar, key string) *pb.ExternalCalendar {
	return &pb.ExternalCalendar{Id: model.CalendarID(acc, c.ProviderID).String(), WorkspaceId: ws.String(), AccountId: acc.String(),
		Name: c.Name, Color: c.Color, Primary: c.Primary, Access: accessPB(c.Access), SortKey: key, Hidden: true,
		LoadState: pb.CalendarLoadState_CALENDAR_LOAD_STATE_LOADED}
}

func TestDiffCalendarColorUserSet(t *testing.T) {
	c := model.Calendar{ProviderID: "primary", Name: "Meetings", Color: "blue", Primary: true, Access: calendar.AccessOwner}
	have := []*pb.ExternalCalendar{storedCal(c, sortKeys(1)[0])}
	recoloured := c
	recoloured.Color = "red"
	muts, _ := Calendars(ws, acc, have, cals(recoloured), nil)
	if len(muts) != 1 || !slices.Equal(paths(muts[0]), []string{"color"}) || muts[0].GetExternalCalendar().Color != "red" {
		t.Fatalf("provider recolour = %v", muts)
	}
	id := model.CalendarID(acc, "primary")
	if muts, _ := Calendars(ws, acc, have, cals(recoloured), map[uuid.UUID]bool{id: true}); len(muts) != 0 {
		t.Fatalf("a colour the person chose was overridden: %v", muts)
	}
	// Hidden and load state are never the diff's.
	if muts, _ := Calendars(ws, acc, have, cals(c), nil); len(muts) != 0 {
		t.Fatalf("unchanged = %v", muts)
	}
}

func TestDiffCalendarsRenamedAndGone(t *testing.T) {
	a := model.Calendar{ProviderID: "a", Name: "A", Color: "blue", Access: calendar.AccessReader}
	b := model.Calendar{ProviderID: "b", Name: "B", Color: "green", Access: calendar.AccessReader}
	keys := sortKeys(2)
	have := []*pb.ExternalCalendar{storedCal(a, keys[0]), storedCal(b, keys[1])}
	renamed := a
	renamed.Name, renamed.Access = "A2", calendar.AccessFreeBusy
	muts, gone := Calendars(ws, acc, have, cals(renamed), nil)
	if len(gone) != 1 || gone[0] != model.CalendarID(acc, "b") {
		t.Fatalf("gone = %v", gone)
	}
	if len(muts) != 1 || !slices.Equal(paths(muts[0]), []string{"name", "access"}) {
		t.Fatalf("renamed = %v", muts)
	}
}

func TestDiffSortKeys(t *testing.T) {
	in := cals(
		model.Calendar{ProviderID: "z", Name: "zeta", Access: calendar.AccessReader},
		model.Calendar{ProviderID: "o2", Name: "Beta", Access: calendar.AccessOwner},
		model.Calendar{ProviderID: "p", Name: "Zed", Primary: true, Access: calendar.AccessOwner},
		model.Calendar{ProviderID: "o1", Name: "alpha", Access: calendar.AccessOwner},
		model.Calendar{ProviderID: "r", Name: "Alpha", Access: calendar.AccessWriter},
	)
	muts, _ := Calendars(ws, acc, nil, in, nil)
	order := make([]*pb.ExternalCalendar, len(muts))
	for i, m := range muts {
		order[i] = m.GetExternalCalendar()
	}
	slices.SortFunc(order, func(x, y *pb.ExternalCalendar) int {
		if x.SortKey < y.SortKey {
			return -1
		}
		return 1
	})
	var names []string
	for _, c := range order {
		names = append(names, c.Name)
	}
	// Primary, then the ones the person owns, then the others, each by name.
	if want := []string{"Zed", "alpha", "Beta", "Alpha", "zeta"}; !slices.Equal(names, want) {
		t.Fatalf("order = %v, want %v", names, want)
	}
}

func TestChunks(t *testing.T) {
	muts := make([]*pb.Mutation, 1201)
	got := Chunks(muts, 500)
	if len(got) != 3 || len(got[0]) != 500 || len(got[1]) != 500 || len(got[2]) != 201 {
		t.Fatalf("chunks = %d", len(got))
	}
	if len(Chunks(nil, 500)) != 0 {
		t.Fatal("chunks of nothing")
	}
}

func TestDiffCalendarsRekeyAndTies(t *testing.T) {
	a := model.Calendar{ProviderID: "a", Name: "Same", Color: "blue", Access: calendar.AccessReader}
	b := model.Calendar{ProviderID: "b", Name: "same", Color: "blue", Access: calendar.AccessReader}
	c := model.Calendar{ProviderID: "c", Name: "Gone 1", Color: "blue", Access: calendar.AccessReader}
	d := model.Calendar{ProviderID: "d", Name: "Gone 2", Color: "blue", Access: calendar.AccessReader}
	keys := sortKeys(4)
	have := []*pb.ExternalCalendar{storedCal(a, keys[0]), storedCal(b, keys[1]), storedCal(c, keys[2]), storedCal(d, keys[3])}
	// a becomes the primary calendar: the order changes, so the keys are spread anew.
	primary := a
	primary.Primary = true
	n := model.Calendar{ProviderID: "n", Name: "New", Color: "green", Access: calendar.AccessReader, Selected: true}
	muts, gone := Calendars(ws, acc, have, cals(b, primary, n), nil)
	if len(gone) != 2 || gone[0].String() > gone[1].String() {
		t.Fatalf("gone = %v", gone)
	}
	var sawPrimary, sawKey bool
	for _, m := range muts {
		if m.Op == pb.Op_OP_UPDATE {
			sawPrimary = sawPrimary || slices.Contains(paths(m), "primary")
			sawKey = sawKey || slices.Contains(paths(m), "sort_key")
		}
	}
	if !sawPrimary || !sawKey {
		t.Fatalf("updates = %v", muts)
	}
	// Same names: the provider id breaks the tie.
	m2, _ := Calendars(ws, acc, nil, cals(b, a), nil)
	if m2[0].GetExternalCalendar().SortKey >= m2[1].GetExternalCalendar().SortKey || m2[0].Id != model.CalendarID(acc, "a").String() {
		t.Fatalf("tie order = %v", m2)
	}
}
