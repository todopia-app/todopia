// Package calendar holds the pure domain rules of the external calendar rows (spec 2026-11-27 §6.1,
// ADR 0045): a connected account, its calendars and their events' occurrences. The server writes
// them; a client may only change a calendar's hidden and color (CheckClientUpdate).
package calendar

import (
	"strings"
	"time"
	"unicode/utf8"

	"github.com/google/uuid"

	"todopia/server/internal/planner"
	"todopia/server/internal/planner/task"
)

// Hues are the colours a calendar or an event takes: the list hues (web model/list.ts HUES).
var Hues = []string{"blue", "green", "red", "orange", "purple", "pink", "amber", "neutral"}

// Bounds, mirrored by migration 00033's CHECKs.
const (
	// MaxSpanDays is the longest event: an all-day event's dates inclusive, a timed event's length.
	MaxSpanDays = 400
	// MaxDescriptionBytes is the longest description (plain text, UTF-8 bytes).
	MaxDescriptionBytes = 8192
	maxTitleRunes       = 500
	maxNameRunes        = 500
	maxLocationRunes    = 1000
	maxURLRunes         = 2048
	maxEmailRunes       = 320
	maxDisplayNameRunes = 200
)

// Account providers and states.
const (
	ProviderGoogle   = "google"
	ProviderLink     = "link"
	ProviderICloud   = "icloud"
	StateOK          = "ok"
	StateReconnect   = "reconnect"
	StateUnreachable = "unreachable"
)

// Calendar access and load states.
const (
	AccessOwner    = "owner"
	AccessWriter   = "writer"
	AccessReader   = "reader"
	AccessFreeBusy = "free_busy"

	LoadOff      = "off"
	LoadLoading  = "loading"
	LoadLoaded   = "loaded"
	LoadTooLarge = "too_large"
)

// Event responses and kinds.
const (
	ResponseNone        = "none"
	ResponseAccepted    = "accepted"
	ResponseTentative   = "tentative"
	ResponseNeedsAction = "needs_action"

	KindDefault     = "default"
	KindOutOfOffice = "out_of_office"
	KindFocusTime   = "focus_time"
	KindBirthday    = "birthday"
)

// Account is a connected provider account.
type Account struct {
	ID, WorkspaceID, UserID      uuid.UUID
	Provider, Email, DisplayName string
	State                        string
	LastSyncedAt                 *time.Time
}

// Calendar is one calendar of an account.
type Calendar struct {
	ID, WorkspaceID, AccountID uuid.UUID
	Name, Color                string
	Hidden, Primary            bool
	Access, LoadState, SortKey string
}

// Event is one occurrence of an external event. The schedule follows a task's: all-day floating
// dates (end inclusive) or timed instants with an IANA zone.
type Event struct {
	ID, WorkspaceID, CalendarID uuid.UUID
	Title                       string
	ScheduleKind                task.ScheduleKind
	StartDate, EndDate          *task.Date
	StartAt, EndAt              *time.Time
	TZ                          string
	Location, Description       string
	ConferenceURL, HTMLLink     string
	Response, Kind, Color       string
	BusyOnly, Recurring         bool
}

func invalid(format string, args ...any) *planner.Error {
	return planner.Reject(planner.CodeInvalid, format, args...)
}

func oneOf(v string, set ...string) bool {
	for _, s := range set {
		if v == s {
			return true
		}
	}
	return false
}

// text rejects invalid UTF-8 and more than max runes.
func text(field, v string, max int) *planner.Error {
	if !utf8.ValidString(v) {
		return invalid("%s is not valid UTF-8", field)
	}
	if n := utf8.RuneCountInString(v); n > max {
		return invalid("%s has %d characters, at most %d", field, n, max)
	}
	return nil
}

// link accepts "" or an https URL of at most maxURLRunes.
func link(field, v string) *planner.Error {
	if v == "" {
		return nil
	}
	if !strings.HasPrefix(v, "https://") {
		return invalid("%s must be an https URL", field)
	}
	return text(field, v, maxURLRunes)
}

func first(es ...*planner.Error) *planner.Error {
	for _, e := range es {
		if e != nil {
			return e
		}
	}
	return nil
}

// ValidateAccount checks an account row.
func ValidateAccount(a Account) *planner.Error {
	if !oneOf(a.Provider, ProviderGoogle, ProviderLink, ProviderICloud) {
		return invalid("calendar provider %q is not google, link or icloud", a.Provider)
	}
	if !oneOf(a.State, StateOK, StateReconnect, StateUnreachable) {
		return invalid("calendar account state %q is not ok, reconnect or unreachable", a.State)
	}
	return first(text("email", a.Email, maxEmailRunes), text("display name", a.DisplayName, maxDisplayNameRunes))
}

// ValidateCalendar checks a calendar row.
func ValidateCalendar(c Calendar) *planner.Error {
	if !oneOf(c.Color, Hues...) {
		return invalid("calendar color %q is not a hue", c.Color)
	}
	if !oneOf(c.Access, AccessOwner, AccessWriter, AccessReader, AccessFreeBusy) {
		return invalid("calendar access %q is not owner, writer, reader or free_busy", c.Access)
	}
	if !oneOf(c.LoadState, LoadOff, LoadLoading, LoadLoaded, LoadTooLarge) {
		return invalid("calendar load state %q is not off, loading, loaded or too_large", c.LoadState)
	}
	if !planner.IsValidSortKey(c.SortKey) {
		return invalid("calendar sort key %q is not a fractional key", c.SortKey)
	}
	return text("calendar name", c.Name, maxNameRunes)
}

func dayOf(d task.Date) time.Time { return time.Date(d.Year, d.Month, d.Day, 0, 0, 0, 0, time.UTC) }

// ValidateEvent checks an event occurrence row.
func ValidateEvent(e Event) *planner.Error {
	switch e.ScheduleKind {
	case task.ScheduleAllDay:
		if e.StartDate == nil || e.EndDate == nil || e.StartAt != nil || e.EndAt != nil {
			return invalid("an all-day event has a start and an end date and no instants")
		}
		days := int(dayOf(*e.EndDate).Sub(dayOf(*e.StartDate)).Hours()/24) + 1
		if days < 1 || days > MaxSpanDays {
			return invalid("an all-day event spans %d days, 1 to %d", days, MaxSpanDays)
		}
	case task.ScheduleTimed:
		if e.StartAt == nil || e.EndAt == nil || e.StartDate != nil || e.EndDate != nil {
			return invalid("a timed event has a start and an end instant and no dates")
		}
		if d := e.EndAt.Sub(*e.StartAt); d < 0 || d > MaxSpanDays*24*time.Hour {
			return invalid("a timed event lasts %v, 0 to %d days", d, MaxSpanDays)
		}
		if _, ok := planner.LoadZone(e.TZ); !ok || e.TZ == "" {
			return invalid("event zone %q is not an IANA zone", e.TZ)
		}
	default:
		return invalid("an event is all-day or timed, not %q", e.ScheduleKind)
	}
	if !oneOf(e.Response, ResponseNone, ResponseAccepted, ResponseTentative, ResponseNeedsAction) {
		return invalid("event response %q is not none, accepted, tentative or needs_action", e.Response)
	}
	if !oneOf(e.Kind, KindDefault, KindOutOfOffice, KindFocusTime, KindBirthday) {
		return invalid("event kind %q is not default, out_of_office, focus_time or birthday", e.Kind)
	}
	if e.Color != "" && !oneOf(e.Color, Hues...) {
		return invalid("event color %q is not a hue", e.Color)
	}
	if !utf8.ValidString(e.Description) || len(e.Description) > MaxDescriptionBytes {
		return invalid("event description is not UTF-8 of at most %d bytes", MaxDescriptionBytes)
	}
	return first(text("event title", e.Title, maxTitleRunes), text("event location", e.Location, maxLocationRunes),
		link("conference url", e.ConferenceURL), link("html link", e.HTMLLink))
}

// CheckClientUpdate allows a client's UPDATE of a calendar only when it changes nothing but hidden
// and color (spec §5.2), and the name of a link's calendar (provider is the account's; ADR 0084): the other
// services name their calendars themselves. Anything else is CodeForbidden.
func CheckClientUpdate(prev, next Calendar, provider string) *planner.Error {
	prev.Hidden, prev.Color = next.Hidden, next.Color
	if provider == ProviderLink && strings.TrimSpace(next.Name) != "" {
		prev.Name = next.Name
	}
	if prev != next {
		return planner.Reject(planner.CodeForbidden, "a client may change only an external calendar's hidden and color, and a link's name")
	}
	return nil
}
