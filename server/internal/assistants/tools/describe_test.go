package tools_test

import (
	"testing"

	"todopia/server/internal/assistants/tools"
	"todopia/server/internal/planner/recurrence"
	"todopia/server/internal/planner/reminder"
	pb "todopia/server/internal/platform/pb/todopia/sync/v1"
)

// A repeat rule in words, as the web's repeat-rules describe says it (lower case, the end included): the BY parts a
// rule carries, " after completion" in completion mode, an unspecified mode as due.
func TestDescribe(t *testing.T) {
	due, completion := pb.RepeatMode_REPEAT_MODE_DUE, pb.RepeatMode_REPEAT_MODE_COMPLETION
	cases := []struct {
		rule string
		mode pb.RepeatMode
		want string
	}{
		{"FREQ=DAILY", due, "every day"},
		{"FREQ=DAILY", pb.RepeatMode_REPEAT_MODE_UNSPECIFIED, "every day"},
		{"FREQ=DAILY;INTERVAL=3", due, "every 3 days"},
		{"FREQ=DAILY;INTERVAL=3", completion, "every 3 days after completion"},
		{"FREQ=WEEKLY", due, "every week"},
		{"FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,WE", due, "every 2 weeks on Mon, Wed"},
		{"FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR", due, "every weekday"},
		{"FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,TU,WE,TH,FR", due, "every 2 weeks on Mon, Tue, Wed, Thu, Fri"},
		{"FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,SU;WKST=SU", due, "every 2 weeks on Mon, Sun"},
		{"FREQ=MONTHLY;BYMONTHDAY=3", due, "every month on day 3"},
		{"FREQ=MONTHLY;BYMONTHDAY=-1", due, "every month on the last day"},
		{"FREQ=MONTHLY;INTERVAL=2;BYDAY=2TU", due, "every 2 months on the second Tuesday"},
		{"FREQ=MONTHLY;BYDAY=-1FR", due, "every month on the last Friday"},
		{"FREQ=MONTHLY;COUNT=2", completion, "every month after completion, 2 times"},
		{"FREQ=YEARLY", due, "every year"},
		{"FREQ=YEARLY;INTERVAL=4;BYMONTHDAY=29;BYMONTH=2", due, "every 4 years on 29 Feb"},
		{"FREQ=DAILY;COUNT=1", due, "every day, 1 time"},
		{"FREQ=DAILY;COUNT=3", due, "every day, 3 times"},
		{"FREQ=WEEKLY;BYDAY=FR;UNTIL=20270301", due, "every week on Fri, until 2027-03-01"},
	}
	for _, c := range cases {
		rule, err := recurrence.Parse(c.rule)
		if err != nil {
			t.Fatalf("%s: %v", c.rule, err)
		}
		if got := tools.Describe(rule, c.mode); got != c.want {
			t.Errorf("Describe(%s, %v) = %q, want %q", c.rule, c.mode, got, c.want)
		}
	}
	// A rule outside the subset (no frequency) has no words: the result still carries the rule itself.
	if got := tools.Describe(recurrence.Rule{}, due); got != "" {
		t.Errorf("Describe(zero rule) = %q, want \"\"", got)
	}
}

// A reminder in words, its numbers those the write tools take (minutes before; days before and a 24-hour time).
func TestDescribeReminder(t *testing.T) {
	timed := func(m int) reminder.Reminder { return reminder.Reminder{Kind: reminder.Timed, BeforeMin: m} }
	allDay := func(d, m int) reminder.Reminder {
		return reminder.Reminder{Kind: reminder.AllDay, DaysBefore: d, Minute: m}
	}
	cases := []struct {
		r    reminder.Reminder
		want string
	}{
		{timed(0), "at the start"},
		{timed(1), "1 minute before"},
		{timed(15), "15 minutes before"},
		{timed(60), "1 hour before"},
		{timed(90), "1 hour 30 minutes before"},
		{timed(1440), "1 day before"},
		{timed(2*1440 + 180), "2 days 3 hours before"},
		{timed(40320), "28 days before"},
		{allDay(0, 540), "on the day at 09:00"},
		{allDay(1, 1050), "1 day before at 17:30"},
		{allDay(7, 0), "7 days before at 00:00"},
		{reminder.Reminder{}, ""},
	}
	for _, c := range cases {
		if got := tools.DescribeReminder(c.r); got != c.want {
			t.Errorf("DescribeReminder(%+v) = %q, want %q", c.r, got, c.want)
		}
	}
}
