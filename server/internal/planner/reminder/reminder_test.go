package reminder_test

import (
	"reflect"
	"strings"
	"testing"

	"todopia/server/internal/planner"
	"todopia/server/internal/planner/reminder"
)

func b(min int) reminder.Reminder { return reminder.Reminder{Kind: reminder.Timed, BeforeMin: min} }
func dm(days, minute int) reminder.Reminder {
	return reminder.Reminder{Kind: reminder.AllDay, DaysBefore: days, Minute: minute}
}

func TestCode(t *testing.T) {
	for _, tc := range []struct {
		r    reminder.Reminder
		want string
	}{
		{b(15), "b15"}, {b(0), "b0"}, {b(40320), "b40320"},
		{dm(1, 540), "d1m540"}, {dm(0, 0), "d0m0"}, {dm(28, 1439), "d28m1439"},
	} {
		if got := tc.r.Code(); got != tc.want {
			t.Errorf("%+v: Code() = %q, want %q", tc.r, got, tc.want)
		}
	}
}

func TestLess(t *testing.T) {
	for _, tc := range []struct {
		a, b reminder.Reminder
		want bool
	}{
		{b(30), b(15), true}, // earliest fire first
		{b(15), b(30), false},
		{b(15), b(15), false},
		{dm(1, 540), dm(0, 540), true},
		{dm(0, 540), dm(0, 600), true}, // same day: the earlier minute first
		{dm(0, 600), dm(0, 540), false},
		{b(0), dm(28, 0), true}, // across kinds: timed first
		{dm(28, 0), b(0), false},
	} {
		if got := reminder.Less(tc.a, tc.b); got != tc.want {
			t.Errorf("Less(%s, %s) = %v, want %v", tc.a.Code(), tc.b.Code(), got, tc.want)
		}
	}
}

func TestValidate(t *testing.T) {
	cases := []struct {
		name string
		list []reminder.Reminder
		ok   bool
	}{
		{"empty", nil, true},
		{"five", []reminder.Reminder{b(1440), b(60), b(30), b(15), b(0)}, true},
		{"six", []reminder.Reminder{b(2880), b(1440), b(60), b(30), b(15), b(0)}, false},
		{"before_min 40320", []reminder.Reminder{b(40320)}, true},
		{"before_min 40321", []reminder.Reminder{b(40321)}, false},
		{"before_min negative", []reminder.Reminder{b(-1)}, false},
		{"days_before 28", []reminder.Reminder{dm(28, 540)}, true},
		{"days_before 29", []reminder.Reminder{dm(29, 540)}, false},
		{"days_before negative", []reminder.Reminder{dm(-1, 540)}, false},
		{"minute 1439", []reminder.Reminder{dm(0, 1439)}, true},
		{"minute 1440", []reminder.Reminder{dm(0, 1440)}, false},
		{"minute negative", []reminder.Reminder{dm(0, -1)}, false},
		{"duplicate timed", []reminder.Reminder{b(15), b(15)}, false},
		{"duplicate all-day", []reminder.Reminder{dm(1, 540), dm(1, 540)}, false},
		{"not canonical", []reminder.Reminder{b(15), b(30)}, false},
		{"canonical", []reminder.Reminder{b(30), b(15)}, true},
		{"canonical all-day", []reminder.Reminder{dm(1, 540), dm(0, 540), dm(0, 600)}, true},
		{"not canonical all-day", []reminder.Reminder{dm(0, 600), dm(0, 540)}, false},
		{"mixed", []reminder.Reminder{b(15), dm(0, 540)}, false},
		{"unknown kind", []reminder.Reminder{{BeforeMin: 15}}, false},
		{"timed with a day field", []reminder.Reminder{{Kind: reminder.Timed, BeforeMin: 15, Minute: 540}}, false},
		{"all-day with before_min", []reminder.Reminder{{Kind: reminder.AllDay, BeforeMin: 15, Minute: 540}}, false},
	}
	for _, tc := range cases {
		e := reminder.Validate(tc.list)
		switch {
		case tc.ok && e != nil:
			t.Errorf("%s: unexpected reject: %v", tc.name, e)
		case !tc.ok && (e == nil || e.Code != planner.CodeInvalid):
			t.Errorf("%s: got %v, want CodeInvalid", tc.name, e)
		case !tc.ok && !strings.HasPrefix(e.Message, "reminders: "):
			t.Errorf("%s: message %q does not name the field", tc.name, e.Message)
		}
	}
}

func TestForKind(t *testing.T) {
	mixed := []reminder.Reminder{b(30), b(15), dm(0, 540)}
	if got := reminder.ForKind(mixed, reminder.Timed); !reflect.DeepEqual(got, []reminder.Reminder{b(30), b(15)}) {
		t.Errorf("timed: %v", got)
	}
	if got := reminder.ForKind(mixed, reminder.AllDay); !reflect.DeepEqual(got, []reminder.Reminder{dm(0, 540)}) {
		t.Errorf("all-day: %v", got)
	}
	if got := reminder.ForKind([]reminder.Reminder{b(15)}, reminder.AllDay); got != nil {
		t.Errorf("nothing left must be nil: %#v", got)
	}
	if got := reminder.ForKind(nil, reminder.Timed); got != nil {
		t.Errorf("nil in, nil out: %#v", got)
	}
	in := []reminder.Reminder{b(30), dm(0, 540), b(15)}
	_ = reminder.ForKind(in, reminder.Timed)
	if !reflect.DeepEqual(in, []reminder.Reminder{b(30), dm(0, 540), b(15)}) {
		t.Errorf("ForKind mutated its input: %v", in)
	}
}
