package entity

import (
	"encoding/json"
	"errors"
	"fmt"

	"todopia/server/internal/planner"
	"todopia/server/internal/planner/reminder"
	pb "todopia/server/internal/platform/pb/todopia/sync/v1"
)

// Reminders on the wire and in jsonb (M5c, spec §5.1, §5.3; ADR 0018). The
// task codec (reminders) and the settings codec (the two default lists) share
// these helpers. The codecs only convert; planner/reminder decides validity.

// remindersFromPB converts a wire list; a reminder with no arm set (or an
// empty day arm) is CodeInvalid naming field. An empty list is nil.
func remindersFromPB(field string, rs []*pb.Reminder) ([]reminder.Reminder, *planner.Error) {
	if len(rs) == 0 {
		return nil, nil
	}
	out := make([]reminder.Reminder, len(rs))
	for i, r := range rs {
		switch k := r.GetKind().(type) {
		case *pb.Reminder_BeforeMin:
			out[i] = reminder.Reminder{Kind: reminder.Timed, BeforeMin: int(k.BeforeMin)}
		case *pb.Reminder_Day:
			if k.Day == nil {
				return nil, planner.Reject(planner.CodeInvalid, "%s: a reminder needs a kind", field)
			}
			out[i] = reminder.Reminder{Kind: reminder.AllDay, DaysBefore: int(k.Day.GetDaysBefore()), Minute: int(k.Day.GetMinute())}
		default:
			return nil, planner.Reject(planner.CodeInvalid, "%s: a reminder needs a kind", field)
		}
	}
	return out, nil
}

// RemindersToPB is a list of reminders as the wire has it (assistants/tools writes the default ones).
func RemindersToPB(list []reminder.Reminder) []*pb.Reminder { return remindersToPB(list) }

// remindersToPB converts a stored list to the wire (nil when empty). Values
// are within planner/reminder's bounds for every stored row.
func remindersToPB(list []reminder.Reminder) []*pb.Reminder {
	if len(list) == 0 {
		return nil
	}
	out := make([]*pb.Reminder, len(list))
	for i, r := range list {
		if r.Kind == reminder.AllDay {
			out[i] = &pb.Reminder{Kind: &pb.Reminder_Day{Day: &pb.DayReminder{DaysBefore: uint32(r.DaysBefore), Minute: uint32(r.Minute)}}}
		} else {
			out[i] = &pb.Reminder{Kind: &pb.Reminder_BeforeMin{BeforeMin: uint32(r.BeforeMin)}}
		}
	}
	return out
}

// reminderJSON is one stored reminder: {"before_min":15} or {"days_before":1,"minute":540}.
type reminderJSON struct {
	BeforeMin  *int `json:"before_min,omitempty"`
	DaysBefore *int `json:"days_before,omitempty"`
	Minute     *int `json:"minute,omitempty"`
}

var emptyRemindersJSON = []byte("[]")

// remindersJSON encodes a list for a jsonb column; an empty list is "[]",
// never null (the columns are NOT NULL).
func remindersJSON(list []reminder.Reminder) ([]byte, error) {
	if len(list) == 0 {
		return emptyRemindersJSON, nil
	}
	out := make([]reminderJSON, len(list))
	for i, r := range list {
		switch r.Kind {
		case reminder.Timed:
			out[i] = reminderJSON{BeforeMin: &r.BeforeMin}
		case reminder.AllDay:
			out[i] = reminderJSON{DaysBefore: &r.DaysBefore, Minute: &r.Minute}
		default:
			return nil, fmt.Errorf("entity: reminder of unknown kind %d", r.Kind)
		}
	}
	return json.Marshal(out)
}

// remindersFromJSON decodes a jsonb column; "[]" (or nothing) is nil. A stored
// element that is neither shape is an infrastructure error.
func remindersFromJSON(raw []byte) ([]reminder.Reminder, error) {
	if len(raw) == 0 || (len(raw) == 2 && raw[0] == '[' && raw[1] == ']') {
		return nil, nil
	}
	var in []reminderJSON
	if err := json.Unmarshal(raw, &in); err != nil {
		return nil, fmt.Errorf("entity: decode reminders: %w", err)
	}
	if len(in) == 0 {
		return nil, nil
	}
	out := make([]reminder.Reminder, len(in))
	for i, r := range in {
		switch {
		case r.BeforeMin != nil && r.DaysBefore == nil && r.Minute == nil:
			out[i] = reminder.Reminder{Kind: reminder.Timed, BeforeMin: *r.BeforeMin}
		case r.BeforeMin == nil && r.DaysBefore != nil && r.Minute != nil:
			out[i] = reminder.Reminder{Kind: reminder.AllDay, DaysBefore: *r.DaysBefore, Minute: *r.Minute}
		default:
			return nil, errors.New("entity: decode reminders: an element is neither {before_min} nor {days_before, minute}")
		}
	}
	return out, nil
}
