// Package diff turns what is stored and what a fetch (or the daily roll) computed into the system
// mutations that make them equal (spec 2026-11-27 §6.3 step 5): CREATE for new rows, UPDATE with a
// mask of the changed fields only, PURGE for rows gone. Nothing equal is written, so the change
// log carries only real differences. Pure.
package diff

import (
	"slices"
	"strings"
	"time"

	"github.com/google/uuid"
	"google.golang.org/protobuf/types/known/fieldmaskpb"
	"google.golang.org/protobuf/types/known/timestamppb"

	"todopia/server/internal/calendars/model"
	"todopia/server/internal/planner"
	"todopia/server/internal/planner/calendar"
	pb "todopia/server/internal/platform/pb/todopia/sync/v1"
	"todopia/server/internal/sync/entity"
)

const (
	kindEvent    = pb.EntityKind_ENTITY_KIND_EXTERNAL_EVENT
	kindCalendar = pb.EntityKind_ENTITY_KIND_EXTERNAL_CALENDAR
)

// eventField is one compared field of an occurrence: its mask path and whether two rows differ there.
type eventField struct {
	path string
	diff func(a, b *pb.ExternalEvent) bool
}

func tsDiff(a, b *timestamppb.Timestamp) bool {
	if a == nil || b == nil {
		return (a == nil) != (b == nil)
	}
	return !a.AsTime().Equal(b.AsTime())
}

var eventFields = []eventField{
	{"title", func(a, b *pb.ExternalEvent) bool { return a.Title != b.Title }},
	{"schedule_kind", func(a, b *pb.ExternalEvent) bool { return a.ScheduleKind != b.ScheduleKind }},
	{"start_date", func(a, b *pb.ExternalEvent) bool { return a.StartDate != b.StartDate }},
	{"end_date", func(a, b *pb.ExternalEvent) bool { return a.EndDate != b.EndDate }},
	{"start_at", func(a, b *pb.ExternalEvent) bool { return tsDiff(a.StartAt, b.StartAt) }},
	{"end_at", func(a, b *pb.ExternalEvent) bool { return tsDiff(a.EndAt, b.EndAt) }},
	{"tz", func(a, b *pb.ExternalEvent) bool { return a.Tz != b.Tz }},
	{"location", func(a, b *pb.ExternalEvent) bool { return a.Location != b.Location }},
	{"description", func(a, b *pb.ExternalEvent) bool { return a.Description != b.Description }},
	{"conference_url", func(a, b *pb.ExternalEvent) bool { return a.ConferenceUrl != b.ConferenceUrl }},
	{"html_link", func(a, b *pb.ExternalEvent) bool { return a.HtmlLink != b.HtmlLink }},
	{"response", func(a, b *pb.ExternalEvent) bool { return a.Response != b.Response }},
	{"busy_only", func(a, b *pb.ExternalEvent) bool { return a.BusyOnly != b.BusyOnly }},
	{"kind", func(a, b *pb.ExternalEvent) bool { return a.Kind != b.Kind }},
	{"color", func(a, b *pb.ExternalEvent) bool { return a.Color != b.Color }},
	{"recurring", func(a, b *pb.ExternalEvent) bool { return a.Recurring != b.Recurring }},
}

// toPB is an occurrence in the wire form, its instants cut to microseconds as stored.
func toPB(ws uuid.UUID, o model.Occurrence) *pb.ExternalEvent {
	ev := o.Event
	ev.WorkspaceID = ws
	for _, t := range []**time.Time{&ev.StartAt, &ev.EndAt} {
		if *t != nil {
			v := (**t).UTC().Truncate(time.Microsecond)
			*t = &v
		}
	}
	m := entity.ToPBExternalEvent(entity.ExternalEventRow{Event: ev})
	m.CreatedAt, m.UpdatedAt = nil, nil
	return m
}

func mutation(kind pb.EntityKind, id string, op pb.Op, paths []string) *pb.Mutation {
	m := &pb.Mutation{Entity: kind, Id: id, Op: op}
	if paths != nil {
		m.Mask = &fieldmaskpb.FieldMask{Paths: paths}
	}
	return m
}

func byID(a, b *pb.Mutation) int { return strings.Compare(a.Id, b.Id) }

// Events returns the mutations that turn a calendar's stored occurrences into next: purges, then
// updates, then creates, each by id. The client_mut_id is left empty (ApplySystemFn mints it).
func Events(ws uuid.UUID, stored []*pb.ExternalEvent, next []model.Occurrence) []*pb.Mutation {
	have := make(map[string]*pb.ExternalEvent, len(stored))
	for _, s := range stored {
		have[s.Id] = s
	}
	var purges, updates, creates []*pb.Mutation
	seen := make(map[string]bool, len(next))
	for _, o := range next {
		n := toPB(ws, o)
		seen[n.Id] = true
		s, ok := have[n.Id]
		if !ok {
			paths := []string{"calendar_id"}
			for _, f := range eventFields {
				paths = append(paths, f.path)
			}
			m := mutation(kindEvent, n.Id, pb.Op_OP_CREATE, paths)
			m.Patch = &pb.Mutation_ExternalEvent{ExternalEvent: n}
			creates = append(creates, m)
			continue
		}
		var paths []string
		for _, f := range eventFields {
			if f.diff(s, n) {
				paths = append(paths, f.path)
			}
		}
		if len(paths) > 0 {
			m := mutation(kindEvent, n.Id, pb.Op_OP_UPDATE, paths)
			m.Patch = &pb.Mutation_ExternalEvent{ExternalEvent: n}
			updates = append(updates, m)
		}
	}
	for _, s := range stored {
		if !seen[s.Id] {
			purges = append(purges, mutation(kindEvent, s.Id, pb.Op_OP_PURGE, nil))
		}
	}
	for _, l := range [][]*pb.Mutation{purges, updates, creates} {
		slices.SortFunc(l, byID)
	}
	return slices.Concat(purges, updates, creates)
}

var accesses = map[string]pb.CalendarAccess{
	calendar.AccessOwner: pb.CalendarAccess_CALENDAR_ACCESS_OWNER, calendar.AccessWriter: pb.CalendarAccess_CALENDAR_ACCESS_WRITER,
	calendar.AccessReader: pb.CalendarAccess_CALENDAR_ACCESS_READER, calendar.AccessFreeBusy: pb.CalendarAccess_CALENDAR_ACCESS_FREE_BUSY,
}

func accessPB(a string) pb.CalendarAccess { return accesses[a] }

// sortKeys are n increasing sort keys spread over the key space.
func sortKeys(n int) []string { return planner.KeysAfter("", n) }

// group is a calendar's place in the order: the primary one, then the ones the person owns, then
// the others.
func group(c model.Calendar) int {
	switch {
	case c.Primary:
		return 0
	case c.Access == calendar.AccessOwner:
		return 1
	default:
		return 2
	}
}

// Calendars returns the mutations that bring an account's stored calendars in line with the
// provider's list, and the calendars gone from it (the runner purges their events, then them). A
// new calendar starts hidden unless the provider's list ticks it (load state off when hidden, else
// loading); its colour is the provider's (neutral when none). An existing calendar follows the
// provider's name, access, primary flag and colour (the colour only while userColor does not hold
// it); hidden and the load state are never the diff's. The order is primary, owned, others, each by
// name (case-insensitive) then provider id; the sort keys are spread anew only when a calendar is
// new or the stored keys no longer follow that order, so a rename or a removal moves nothing else.
func Calendars(ws, account uuid.UUID, stored []*pb.ExternalCalendar, next []model.Calendar, userColor map[uuid.UUID]bool) ([]*pb.Mutation, []uuid.UUID) {
	have := make(map[string]*pb.ExternalCalendar, len(stored))
	for _, s := range stored {
		have[s.Id] = s
	}
	order := slices.Clone(next)
	slices.SortStableFunc(order, func(a, b model.Calendar) int {
		if g := group(a) - group(b); g != 0 {
			return g
		}
		if c := strings.Compare(strings.ToLower(a.Name), strings.ToLower(b.Name)); c != 0 {
			return c
		}
		return strings.Compare(a.ProviderID, b.ProviderID)
	})
	keys := make([]string, len(order))
	rekey, last := false, ""
	for i, c := range order {
		s, ok := have[model.CalendarID(account, c.ProviderID).String()]
		if !ok || s.SortKey <= last {
			rekey = true
			break
		}
		keys[i], last = s.SortKey, s.SortKey
	}
	if rekey {
		keys = sortKeys(len(order))
	}
	var muts []*pb.Mutation
	seen := map[string]bool{}
	for i, c := range order {
		id := model.CalendarID(account, c.ProviderID)
		color := c.Color
		if color == "" {
			color = "neutral"
		}
		n := &pb.ExternalCalendar{Id: id.String(), WorkspaceId: ws.String(), AccountId: account.String(), Name: c.Name,
			Color: color, Primary: c.Primary, Access: accessPB(c.Access), SortKey: keys[i], Hidden: !c.Selected,
			LoadState: pb.CalendarLoadState_CALENDAR_LOAD_STATE_LOADING}
		seen[n.Id] = true
		s, ok := have[n.Id]
		if !ok {
			if n.Hidden {
				n.LoadState = pb.CalendarLoadState_CALENDAR_LOAD_STATE_OFF
			}
			m := mutation(kindCalendar, n.Id, pb.Op_OP_CREATE,
				[]string{"account_id", "name", "color", "hidden", "primary", "access", "load_state", "sort_key"})
			m.Patch = &pb.Mutation_ExternalCalendar{ExternalCalendar: n}
			muts = append(muts, m)
			continue
		}
		var paths []string
		if s.Name != n.Name {
			paths = append(paths, "name")
		}
		if s.Color != n.Color && !userColor[id] {
			paths = append(paths, "color")
		}
		if s.Primary != n.Primary {
			paths = append(paths, "primary")
		}
		if s.Access != n.Access {
			paths = append(paths, "access")
		}
		if s.SortKey != n.SortKey {
			paths = append(paths, "sort_key")
		}
		if len(paths) > 0 {
			m := mutation(kindCalendar, n.Id, pb.Op_OP_UPDATE, paths)
			m.Patch = &pb.Mutation_ExternalCalendar{ExternalCalendar: n}
			muts = append(muts, m)
		}
	}
	var gone []uuid.UUID
	for _, s := range stored {
		if !seen[s.Id] {
			if id, err := uuid.Parse(s.Id); err == nil {
				gone = append(gone, id)
			}
		}
	}
	slices.SortFunc(gone, func(a, b uuid.UUID) int { return strings.Compare(a.String(), b.String()) })
	return muts, gone
}

// Chunks splits muts into runs of at most size (a write's transaction each, spec §6.3 step 6).
func Chunks(muts []*pb.Mutation, size int) [][]*pb.Mutation {
	var out [][]*pb.Mutation
	for len(muts) > 0 {
		n := min(size, len(muts))
		out = append(out, muts[:n])
		muts = muts[n:]
	}
	return out
}
