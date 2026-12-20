// Package model is the calendars block's source-neutral model (spec 2026-11-27 §6.2): what every
// provider reader produces (Calendar, SourceEvent) and what the expansion yields (Occurrence), the
// window of dates and the server-minted ids. Pure.
package model

import (
	"time"

	"github.com/google/uuid"

	"todopia/server/internal/planner/calendar"
)

// Namespace is the UUIDv5 namespace of the calendars and occurrences the server mints (ADR 0045).
var Namespace = uuid.MustParse("0c1f6e2a-5b8d-4f47-9a51-3d2e7c6b9f10")

// The window of dates the server keeps occurrences for (spec §5.9).
const (
	DaysBack  = 92
	DaysAhead = 366
)

// Window is a range of instants: From inclusive, To exclusive.
type Window struct{ From, To time.Time }

// WindowAt is the window around now in loc (UTC when nil): from the midnight DaysBack days before
// today to the midnight after the day DaysAhead days after today.
func WindowAt(now time.Time, loc *time.Location) Window {
	if loc == nil {
		loc = time.UTC
	}
	n := now.In(loc)
	day := func(offset int) time.Time { return time.Date(n.Year(), n.Month(), n.Day()+offset, 0, 0, 0, 0, loc) }
	return Window{From: day(-DaysBack), To: day(DaysAhead + 1)}
}

// Touches reports whether [start, end] overlaps the window: an event that ends exactly at From is
// out, one that starts exactly at To is out, a zero-length event inside is in.
func (w Window) Touches(start, end time.Time) bool {
	if end.Equal(start) {
		return !start.Before(w.From) && start.Before(w.To)
	}
	return end.After(w.From) && start.Before(w.To)
}

const sep = "\x1f"

// CalendarID is a calendar's id: UUIDv5 of its account and the provider's calendar id.
func CalendarID(account uuid.UUID, providerID string) uuid.UUID {
	return uuid.NewSHA1(Namespace, []byte(account.String()+sep+providerID))
}

// OccurrenceID is an occurrence's id: UUIDv5 of its calendar, the provider's event id and the
// instance's original start (RFC 3339, or a date for an all-day instance), so re-expanding the same
// instance yields the same row.
func OccurrenceID(calendarID uuid.UUID, providerEventID, originalStart string) uuid.UUID {
	return uuid.NewSHA1(Namespace, []byte(calendarID.String()+sep+providerEventID+sep+originalStart))
}

// Calendar is a provider's calendar as a reader sees it.
type Calendar struct {
	ProviderID, Name string
	// Color is the person's colour for it at the provider as a list hue (the reader maps it), Zone
	// its IANA zone.
	Color, Zone string
	// Primary: the account's own calendar; Selected: ticked in the provider's own list.
	Primary, Selected bool
	// Access is a planner/calendar Access* value.
	Access string
}

// Event statuses of a SourceEvent.
const (
	StatusConfirmed = "confirmed"
	StatusTentative = "tentative"
	StatusCancelled = "cancelled"
)

// SourceEvent is one event as a provider gives it: a one-off event, a recurring master (Recurrence
// holds its RRULE / RDATE / EXDATE lines verbatim), an exception (RecurringID and OriginalStart set)
// or a cancellation (Status cancelled). All-day events carry dates (EndDate inclusive), timed ones
// instants and their Zone.
type SourceEvent struct {
	ProviderID string `json:"id"`
	// Item is the provider's own file the event came in (CalDAV keeps a series with its exceptions in one), kept in a
	// column of its own.
	Item          string `json:"-"`
	RecurringID   string `json:"recurring_id,omitempty"`
	OriginalStart string `json:"original_start,omitempty"`
	Status        string `json:"status"`
	Title         string `json:"title,omitempty"`
	AllDay        bool   `json:"all_day,omitempty"`
	// StartDate and EndDate (YYYY-MM-DD, end inclusive) of an all-day event.
	StartDate string `json:"start_date,omitempty"`
	EndDate   string `json:"end_date,omitempty"`
	// Start and End of a timed event; Zone its IANA zone (the event's, else the calendar's, else UTC).
	Start         time.Time `json:"start,omitzero"`
	End           time.Time `json:"end,omitzero"`
	Zone          string    `json:"zone,omitempty"`
	Recurrence    []string  `json:"recurrence,omitempty"`
	Location      string    `json:"location,omitempty"`
	Description   string    `json:"description,omitempty"`
	ConferenceURL string    `json:"conference_url,omitempty"`
	HTMLLink      string    `json:"html_link,omitempty"`
	// Response is a planner/calendar Response* value; Declined marks the person's "no".
	Response string `json:"response,omitempty"`
	Declined bool   `json:"declined,omitempty"`
	// Kind is a planner/calendar Kind* value; Color the event's own colour as a list hue, "" for the
	// calendar's.
	Kind     string `json:"kind,omitempty"`
	Color    string `json:"color,omitempty"`
	BusyOnly bool   `json:"busy_only,omitempty"`
}

// SetAllDay gives e the days from start to the day before endExclusive: at least its start day, at most
// calendar.MaxSpanDays.
func (e *SourceEvent) SetAllDay(start, endExclusive time.Time) {
	last := endExclusive.AddDate(0, 0, -1)
	if last.Before(start) {
		last = start
	}
	if max := start.AddDate(0, 0, calendar.MaxSpanDays-1); last.After(max) {
		last = max
	}
	e.AllDay, e.StartDate, e.EndDate = true, start.Format(time.DateOnly), last.Format(time.DateOnly)
}

// SetTimed gives e its instants and zone: the end at or after the start, at most calendar.MaxSpanDays later.
func (e *SourceEvent) SetTimed(start, end time.Time, zone string) {
	if end.Before(start) {
		end = start
	}
	if max := start.Add(calendar.MaxSpanDays * 24 * time.Hour); end.After(max) {
		end = max
	}
	e.Start, e.End, e.Zone = start.UTC(), end.UTC(), zone
}

// Occurrence is one expanded instance, ready to be written (its Event's ID is the occurrence id).
type Occurrence struct {
	calendar.Event
}
