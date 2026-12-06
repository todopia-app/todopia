package reminder

import (
	"fmt"

	"todopia/server/internal/planner"
)

// Kind is the schedule kind a reminder fits.
type Kind uint8

// Reminder kinds.
const (
	Timed Kind = iota + 1
	AllDay
)

// Bounds (spec M5c §4.1, A1).
const (
	Max           = 5     // reminders per list
	MaxBeforeMin  = 40320 // 28 days
	MaxDaysBefore = 28
	MaxMinute     = 1439
)

// Reminder is one reminder relative to a task's start. A Timed reminder uses
// only BeforeMin; an AllDay one only DaysBefore and Minute.
type Reminder struct {
	Kind                          Kind
	BeforeMin, DaysBefore, Minute int
}

// Code is the reminder's stable key: "b<before_min>" or "d<days_before>m<minute>"
// ("" for an unknown kind).
func (r Reminder) Code() string {
	switch r.Kind {
	case Timed:
		return fmt.Sprintf("b%d", r.BeforeMin)
	case AllDay:
		return fmt.Sprintf("d%dm%d", r.DaysBefore, r.Minute)
	}
	return ""
}

// Less is the canonical order, the earliest fire first: timed by BeforeMin
// descending; all-day by DaysBefore descending, then Minute ascending; across
// kinds Timed first.
func Less(a, b Reminder) bool {
	switch {
	case a.Kind != b.Kind:
		return a.Kind < b.Kind
	case a.Kind == Timed:
		return a.BeforeMin > b.BeforeMin
	case a.DaysBefore != b.DaysBefore:
		return a.DaysBefore > b.DaysBefore
	}
	return a.Minute < b.Minute
}

// Validate checks a list: at most Max, one kind, every reminder in bounds, and
// strictly increasing by Less (so unique and canonical). Rejects are
// CodeInvalid with a message starting "reminders: ".
func Validate(list []Reminder) *planner.Error {
	if len(list) > Max {
		return planner.Reject(planner.CodeInvalid, "reminders: at most %d", Max)
	}
	for i, r := range list {
		if e := validateOne(r); e != nil {
			return e
		}
		if i == 0 {
			continue
		}
		p := list[i-1]
		switch {
		case p.Kind != r.Kind:
			return planner.Reject(planner.CodeInvalid, "reminders: all of one kind")
		case p == r:
			return planner.Reject(planner.CodeInvalid, "reminders: %s appears twice", r.Code())
		case !Less(p, r):
			return planner.Reject(planner.CodeInvalid, "reminders: not in canonical order (earliest fire first)")
		}
	}
	return nil
}

func validateOne(r Reminder) *planner.Error {
	switch r.Kind {
	case Timed:
		if r.DaysBefore != 0 || r.Minute != 0 {
			return planner.Reject(planner.CodeInvalid, "reminders: a timed reminder has only before_min")
		}
		if r.BeforeMin < 0 || r.BeforeMin > MaxBeforeMin {
			return planner.Reject(planner.CodeInvalid, "reminders: before_min must be 0-%d", MaxBeforeMin)
		}
	case AllDay:
		if r.BeforeMin != 0 {
			return planner.Reject(planner.CodeInvalid, "reminders: an all-day reminder has no before_min")
		}
		if r.DaysBefore < 0 || r.DaysBefore > MaxDaysBefore {
			return planner.Reject(planner.CodeInvalid, "reminders: days_before must be 0-%d", MaxDaysBefore)
		}
		if r.Minute < 0 || r.Minute > MaxMinute {
			return planner.Reject(planner.CodeInvalid, "reminders: minute must be 0-%d", MaxMinute)
		}
	default:
		return planner.Reject(planner.CodeInvalid, "reminders: a reminder needs a kind")
	}
	return nil
}

// ForKind keeps the reminders of kind k, in order (spec M5c A2); nil when none
// is left. The input is not modified.
func ForKind(list []Reminder, k Kind) []Reminder {
	var out []Reminder
	for _, r := range list {
		if r.Kind == k {
			out = append(out, r)
		}
	}
	return out
}
