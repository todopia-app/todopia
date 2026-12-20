package entity

import (
	"context"
	"time"

	"todopia/server/internal/planner"
	"todopia/server/internal/planner/calendar"
	pb "todopia/server/internal/platform/pb/todopia/sync/v1"
)

// Shared pieces of the external calendar codecs (spec 2026-11-27 §6.1, ADR 0045): the three kinds
// are written by the server (WithSystem); a client may only UPDATE an external calendar's hidden and
// color. They are never trashed.

// enumMap maps a pb enum to the database's string and back; the zero (UNSPECIFIED) value maps to "".
type enumMap[E ~int32] struct {
	toDB   map[E]string
	fromDB map[string]E
}

func newEnumMap[E ~int32](pairs map[E]string) enumMap[E] {
	m := enumMap[E]{toDB: pairs, fromDB: make(map[string]E, len(pairs))}
	for k, v := range pairs {
		m.fromDB[v] = k
	}
	return m
}

// db is the stored string of v; an unknown value gives "" (the domain refuses it).
func (m enumMap[E]) db(v E) string { return m.toDB[v] }

// pb is the wire value of a stored string; an unknown string gives the zero value.
func (m enumMap[E]) pb(s string) E { return m.fromDB[s] }

var (
	calendarProviders = newEnumMap(map[pb.CalendarProvider]string{
		pb.CalendarProvider_CALENDAR_PROVIDER_GOOGLE: calendar.ProviderGoogle,
		pb.CalendarProvider_CALENDAR_PROVIDER_LINK:   calendar.ProviderLink,
		pb.CalendarProvider_CALENDAR_PROVIDER_ICLOUD: calendar.ProviderICloud,
	})
	calendarAccountStates = newEnumMap(map[pb.CalendarAccountState]string{
		pb.CalendarAccountState_CALENDAR_ACCOUNT_STATE_OK:          calendar.StateOK,
		pb.CalendarAccountState_CALENDAR_ACCOUNT_STATE_RECONNECT:   calendar.StateReconnect,
		pb.CalendarAccountState_CALENDAR_ACCOUNT_STATE_UNREACHABLE: calendar.StateUnreachable,
	})
	calendarAccesses = newEnumMap(map[pb.CalendarAccess]string{
		pb.CalendarAccess_CALENDAR_ACCESS_OWNER:     calendar.AccessOwner,
		pb.CalendarAccess_CALENDAR_ACCESS_WRITER:    calendar.AccessWriter,
		pb.CalendarAccess_CALENDAR_ACCESS_READER:    calendar.AccessReader,
		pb.CalendarAccess_CALENDAR_ACCESS_FREE_BUSY: calendar.AccessFreeBusy,
	})
	calendarLoadStates = newEnumMap(map[pb.CalendarLoadState]string{
		pb.CalendarLoadState_CALENDAR_LOAD_STATE_OFF:       calendar.LoadOff,
		pb.CalendarLoadState_CALENDAR_LOAD_STATE_LOADING:   calendar.LoadLoading,
		pb.CalendarLoadState_CALENDAR_LOAD_STATE_LOADED:    calendar.LoadLoaded,
		pb.CalendarLoadState_CALENDAR_LOAD_STATE_TOO_LARGE: calendar.LoadTooLarge,
	})
	eventResponses = newEnumMap(map[pb.EventResponse]string{
		pb.EventResponse_EVENT_RESPONSE_NONE:         calendar.ResponseNone,
		pb.EventResponse_EVENT_RESPONSE_ACCEPTED:     calendar.ResponseAccepted,
		pb.EventResponse_EVENT_RESPONSE_TENTATIVE:    calendar.ResponseTentative,
		pb.EventResponse_EVENT_RESPONSE_NEEDS_ACTION: calendar.ResponseNeedsAction,
	})
	eventKinds = newEnumMap(map[pb.EventKind]string{
		pb.EventKind_EVENT_KIND_DEFAULT:       calendar.KindDefault,
		pb.EventKind_EVENT_KIND_OUT_OF_OFFICE: calendar.KindOutOfOffice,
		pb.EventKind_EVENT_KIND_FOCUS_TIME:    calendar.KindFocusTime,
		pb.EventKind_EVENT_KIND_BIRTHDAY:      calendar.KindBirthday,
	})
)

// serverWrites is what a client may not do to a kind only the server writes (CodeForbidden).
func serverWrites(kind string) *planner.Error {
	return planner.Reject(planner.CodeForbidden, "%s rows are written by the server", kind)
}

// neverTrashed is SetTrash and Restore of the external kinds.
func neverTrashed(kind string) *planner.Error {
	return planner.Reject(planner.CodeInvalid, "%s rows are never trashed", kind)
}

// stamp sets the timestamps of a CREATE (created_at and updated_at) or another op (updated_at).
func stamp(created, updated *time.Time, op planner.Op, now time.Time) {
	now = micro(now)
	if op == planner.OpCreate {
		*created = now
	}
	*updated = now
}

// externalOp decides who may do op to a server-written kind: the system anything but a trash op;
// a client nothing (an external calendar's own Validate allows a client UPDATE first).
func externalOp(ctx context.Context, kind string, op planner.Op) *planner.Error {
	switch {
	case op == planner.OpDelete || op == planner.OpRestore:
		return neverTrashed(kind)
	case !IsSystem(ctx):
		return serverWrites(kind)
	}
	return nil
}
