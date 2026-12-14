package repeat_test

import (
	"reflect"
	"testing"

	"github.com/google/uuid"

	"todopia/server/internal/planner/recurrence"
	"todopia/server/internal/planner/repeat"
	"todopia/server/internal/planner/task"
)

// What the web's types rule out and Go's do not (the corpus cannot say it): a status that is not
// a Closed and a mode that is neither due nor completion are refused; an empty mode is due.
func TestRefusesValuesTheWebCannotPass(t *testing.T) {
	day := task.Date{Year: 2026, Month: 11, Day: 16}
	s := task.Task{
		ID: uuid.New(), ListID: uuid.New(), Status: task.StatusTodo, SortKey: "a",
		ScheduleKind: task.ScheduleAllDay, StartDate: &day, EndDate: &day, RRule: "FREQ=DAILY", RepeatMode: task.RepeatDue,
	}
	today := recurrence.DayOf(2026, 11, 16)
	none := fakeRepo{series: s.ID, pool: []task.Task{s}}
	for _, c := range []repeat.Closed{0, repeat.WontDo + 1} {
		if edits, next, ok := repeat.CloseOccurrence(none, s, "", uuid.New(), today, c); ok || edits != nil || next != nil {
			t.Errorf("CloseOccurrence with status %d: ok %v, %d edits", c, ok, len(edits))
		}
	}
	if _, _, ok := repeat.CloseOccurrence(none, s, "", uuid.New(), today, repeat.Done); !ok {
		t.Fatal("CloseOccurrence refused a Done")
	}

	plain := s
	plain.RRule = ""
	if _, ok := repeat.SetRepeat(plain, "FREQ=WEEKLY;BYDAY=MO", "weekly", "2026-11-16", repeat.Defaults{}); ok {
		t.Error(`SetRepeat with mode "weekly" was accepted`)
	}
	empty, ok1 := repeat.SetRepeat(plain, "FREQ=WEEKLY;BYDAY=MO", "", "2026-11-16", repeat.Defaults{})
	due, ok2 := repeat.SetRepeat(plain, "FREQ=WEEKLY;BYDAY=MO", task.RepeatDue, "2026-11-16", repeat.Defaults{})
	if !ok1 || !ok2 || !reflect.DeepEqual(empty, due) {
		t.Errorf("an empty mode is not due: %+v, want %+v", empty, due)
	}
}
