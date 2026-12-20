package google

import (
	"encoding/json"
	"fmt"
	"time"

	"todopia/server/internal/calendars/model"
	"todopia/server/internal/calendars/text"
	"todopia/server/internal/planner"
	"todopia/server/internal/planner/calendar"
)

// Reading Google Calendar's JSON (spec 2026-11-27 §5.3, §5.4, §5.10, §6.3 step 3). Pure: bytes in,
// the source-neutral model out. The reader keeps what it produces inside planner/calendar's bounds
// (cut titles, plain-text descriptions, https links only), so a write never fails on Google's data.

// CalendarListPage is one page of calendarList.list.
type CalendarListPage struct {
	Items []model.Calendar
	// Removed are the provider ids of calendars gone from the list (deleted or unsubscribed).
	Removed                      []string
	NextPageToken, NextSyncToken string
}

// EventsPage is one page of events.list.
type EventsPage struct {
	Items []model.SourceEvent
	// Dropped counts the items not read: Google's working-location chips and malformed items.
	Dropped                      int
	NextPageToken, NextSyncToken string
	// TimeZone is the calendar's zone as the response gives it.
	TimeZone string
}

// eventColors is Google's event palette (colorId → hex).
var eventColors = map[string]string{
	"1": "#a4bdfc", "2": "#7ae7bf", "3": "#dbadff", "4": "#ff887c", "5": "#fbd75b", "6": "#ffb878",
	"7": "#46d6db", "8": "#e1e1e1", "9": "#5484ed", "10": "#51b749", "11": "#dc2127",
}

type wireCalendarList struct {
	Items []struct {
		ID              string `json:"id"`
		Summary         string `json:"summary"`
		SummaryOverride string `json:"summaryOverride"`
		BackgroundColor string `json:"backgroundColor"`
		TimeZone        string `json:"timeZone"`
		Primary         bool   `json:"primary"`
		Selected        bool   `json:"selected"`
		Hidden          bool   `json:"hidden"`
		Deleted         bool   `json:"deleted"`
		AccessRole      string `json:"accessRole"`
	} `json:"items"`
	NextPageToken string `json:"nextPageToken"`
	NextSyncToken string `json:"nextSyncToken"`
}

// ParseCalendarList reads one page of calendarList.list. A calendar is Selected when Google's own
// list ticks it and does not hide it; a deleted entry goes to Removed.
func ParseCalendarList(body []byte) (CalendarListPage, error) {
	var w wireCalendarList
	if err := json.Unmarshal(body, &w); err != nil {
		return CalendarListPage{}, fmt.Errorf("google calendar list: %w", err)
	}
	p := CalendarListPage{NextPageToken: w.NextPageToken, NextSyncToken: w.NextSyncToken}
	for _, it := range w.Items {
		if it.ID == "" {
			continue
		}
		if it.Deleted {
			p.Removed = append(p.Removed, it.ID)
			continue
		}
		name := it.SummaryOverride
		if name == "" {
			name = it.Summary
		}
		zone := ""
		if _, ok := planner.LoadZone(it.TimeZone); ok {
			zone = it.TimeZone
		}
		p.Items = append(p.Items, model.Calendar{
			ProviderID: it.ID, Name: text.Name(name), Color: HueOf(it.BackgroundColor), Zone: zone,
			Primary: it.Primary, Selected: it.Selected && !it.Hidden, Access: accessOf(it.AccessRole),
		})
	}
	return p, nil
}

func accessOf(role string) string {
	switch role {
	case "owner":
		return calendar.AccessOwner
	case "writer":
		return calendar.AccessWriter
	case "freeBusyReader":
		return calendar.AccessFreeBusy
	default:
		return calendar.AccessReader
	}
}

type wireTime struct {
	Date     string `json:"date"`
	DateTime string `json:"dateTime"`
	TimeZone string `json:"timeZone"`
}

type wireEvent struct {
	ID                string    `json:"id"`
	Status            string    `json:"status"`
	Summary           string    `json:"summary"`
	Description       string    `json:"description"`
	Location          string    `json:"location"`
	HTMLLink          string    `json:"htmlLink"`
	ColorID           string    `json:"colorId"`
	EventType         string    `json:"eventType"`
	Start             *wireTime `json:"start"`
	End               *wireTime `json:"end"`
	Recurrence        []string  `json:"recurrence"`
	RecurringEventID  string    `json:"recurringEventId"`
	OriginalStartTime *wireTime `json:"originalStartTime"`
	HangoutLink       string    `json:"hangoutLink"`
	Organizer         struct {
		Self bool `json:"self"`
	} `json:"organizer"`
	Attendees []struct {
		Self           bool   `json:"self"`
		Organizer      bool   `json:"organizer"`
		ResponseStatus string `json:"responseStatus"`
	} `json:"attendees"`
	ConferenceData struct {
		EntryPoints []struct {
			EntryPointType string `json:"entryPointType"`
			URI            string `json:"uri"`
		} `json:"entryPoints"`
	} `json:"conferenceData"`
}

type wireEvents struct {
	Items         []json.RawMessage `json:"items"`
	NextPageToken string            `json:"nextPageToken"`
	NextSyncToken string            `json:"nextSyncToken"`
	TimeZone      string            `json:"timeZone"`
}

// ParseEvents reads one page of events.list (singleEvents=false: masters, exceptions and
// cancellations). zone is the calendar's zone when the response gives none; busyOnly marks a
// free/busy calendar's events (no titles). An item that cannot be read is Dropped, never an error.
func ParseEvents(body []byte, zone string, busyOnly bool) (EventsPage, error) {
	var w wireEvents
	if err := json.Unmarshal(body, &w); err != nil {
		return EventsPage{}, fmt.Errorf("google events: %w", err)
	}
	p := EventsPage{NextPageToken: w.NextPageToken, NextSyncToken: w.NextSyncToken, TimeZone: w.TimeZone}
	calZone := "UTC"
	for _, z := range []string{w.TimeZone, zone} {
		if _, ok := planner.LoadZone(z); ok && z != "" {
			calZone = z
			break
		}
	}
	for _, raw := range w.Items {
		var we wireEvent
		if json.Unmarshal(raw, &we) != nil {
			p.Dropped++
			continue
		}
		e, ok := readEvent(we, calZone, busyOnly)
		if !ok {
			p.Dropped++
			continue
		}
		p.Items = append(p.Items, e)
	}
	return p, nil
}

func readEvent(we wireEvent, calZone string, busyOnly bool) (model.SourceEvent, bool) {
	if we.ID == "" || we.EventType == "workingLocation" {
		return model.SourceEvent{}, false
	}
	e := model.SourceEvent{ProviderID: we.ID, RecurringID: we.RecurringEventID, Status: statusOf(we.Status)}
	if we.OriginalStartTime != nil {
		os, ok := originalStart(*we.OriginalStartTime)
		if !ok {
			return model.SourceEvent{}, false
		}
		e.OriginalStart = os
	}
	if e.Status == model.StatusCancelled {
		return e, true
	}
	if we.Start == nil || we.End == nil || !readSchedule(&e, *we.Start, *we.End, calZone) {
		return model.SourceEvent{}, false
	}
	e.Recurrence = we.Recurrence
	e.BusyOnly = busyOnly
	if !busyOnly {
		e.Title = text.Title(we.Summary)
		e.Location = text.Location(we.Location)
		e.Description = text.PlainText(we.Description)
	}
	e.HTMLLink = text.HTTPS(we.HTMLLink)
	e.ConferenceURL = conference(we)
	e.Kind = kindOf(we.EventType)
	if hex, ok := eventColors[we.ColorID]; ok {
		e.Color = HueOf(hex)
	}
	e.Response, e.Declined = responseOf(we)
	return e, true
}

func statusOf(s string) string {
	switch s {
	case "cancelled":
		return model.StatusCancelled
	case "tentative":
		return model.StatusTentative
	default:
		return model.StatusConfirmed
	}
}

func kindOf(t string) string {
	switch t {
	case "outOfOffice":
		return calendar.KindOutOfOffice
	case "focusTime":
		return calendar.KindFocusTime
	case "birthday":
		return calendar.KindBirthday
	default:
		return calendar.KindDefault
	}
}

// responseOf is the person's answer: none for their own event or when they are not invited.
func responseOf(we wireEvent) (response string, declined bool) {
	if we.Organizer.Self {
		return calendar.ResponseNone, false
	}
	for _, a := range we.Attendees {
		if !a.Self {
			continue
		}
		if a.Organizer {
			return calendar.ResponseNone, false
		}
		switch a.ResponseStatus {
		case "accepted":
			return calendar.ResponseAccepted, false
		case "tentative":
			return calendar.ResponseTentative, false
		case "declined":
			return calendar.ResponseNone, true
		default:
			return calendar.ResponseNeedsAction, false
		}
	}
	return calendar.ResponseNone, false
}

// originalStart is an instance's original start as the expansion names instances: a date, or the
// instant in UTC RFC 3339.
func originalStart(t wireTime) (string, bool) {
	if t.Date != "" {
		if _, err := time.Parse(time.DateOnly, t.Date); err != nil {
			return "", false
		}
		return t.Date, true
	}
	at, err := time.Parse(time.RFC3339, t.DateTime)
	if err != nil {
		return "", false
	}
	return at.UTC().Format(time.RFC3339), true
}

// readSchedule fills e's dates (all-day, Google's end exclusive → inclusive) or instants and zone,
// keeping the end at or after the start and the span within planner/calendar.MaxSpanDays.
func readSchedule(e *model.SourceEvent, start, end wireTime, calZone string) bool {
	if start.Date != "" {
		s, err1 := time.Parse(time.DateOnly, start.Date)
		x, err2 := time.Parse(time.DateOnly, end.Date)
		if err1 != nil || err2 != nil {
			return false
		}
		e.SetAllDay(s, x)
		return true
	}
	s, err1 := time.Parse(time.RFC3339, start.DateTime)
	x, err2 := time.Parse(time.RFC3339, end.DateTime)
	if err1 != nil || err2 != nil {
		return false
	}
	e.SetTimed(s, x, calZone)
	if _, ok := planner.LoadZone(start.TimeZone); ok && start.TimeZone != "" {
		e.Zone = start.TimeZone
	}
	return true
}

// conference is the event's meeting link: its video entry point, else Meet's hangout link, else the
// first link in the location on a known meeting host; https only.
func conference(we wireEvent) string {
	for _, ep := range we.ConferenceData.EntryPoints {
		if ep.EntryPointType == "video" {
			if u := text.HTTPS(ep.URI); u != "" {
				return u
			}
		}
	}
	if u := text.HTTPS(we.HangoutLink); u != "" {
		return u
	}
	return text.MeetingLink(we.Location)
}
