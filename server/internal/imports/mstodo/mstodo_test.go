package mstodo

import (
	"encoding/json"
	"errors"
	"io"
	"strings"
	"testing"
	"testing/iotest"
	"time"
	_ "time/tzdata"

	"todopia/server/internal/imports/model"
	"todopia/server/internal/planner/task"
)

// The fields of every task here are what Microsoft documents, or what was measured of it (spec §2): no real
// account's data.

type obj = map[string]any

// todo is a task of id and title with more fields.
func todo(id, title string, more ...any) obj {
	o := obj{"id": id, "title": title, "status": "notStarted", "importance": "normal", "isReminderOn": false,
		"createdDateTime": "2026-07-22T10:39:03.7937971Z", "lastModifiedDateTime": "2026-07-22T12:02:10.8835421Z",
		"body": obj{"content": "", "contentType": "text"}}
	for i := 0; i < len(more); i += 2 {
		o[more[i].(string)] = more[i+1]
	}
	return o
}

func at(dateTime string) obj { return obj{"dateTime": dateTime + ".0000000", "timeZone": "UTC"} }

func list(id, name, wellKnown string) obj {
	return obj{"list": obj{"id": id, "displayName": name, "wellknownListName": wellKnown, "isOwner": true, "isShared": false}}
}

func text(t testing.TB, lines ...obj) string {
	t.Helper()
	var b strings.Builder
	for _, l := range lines {
		raw, err := json.Marshal(l)
		if err != nil {
			t.Fatal(err)
		}
		b.Write(raw)
		b.WriteByte('\n')
	}
	return b.String()
}

func read(t testing.TB, lines ...obj) model.Snapshot {
	t.Helper()
	s, err := Read(strings.NewReader(text(t, lines...)))
	if err != nil {
		t.Fatal(err)
	}
	if s.Rows != len(s.Tasks)+len(s.Skips) {
		t.Fatalf("%d rows, %d tasks, %d skips", s.Rows, len(s.Tasks), len(s.Skips))
	}
	return s
}

// one reads a single task of the list "Home".
func one(t testing.TB, o obj) model.Task {
	t.Helper()
	s := read(t, list("h", "Home", "none"), obj{"tasks": []obj{o}})
	if len(s.Tasks) != 1 {
		t.Fatalf("skips %+v", s.Skips)
	}
	return s.Tasks[0]
}

func changesOf(t model.Task) string {
	var out []string
	for _, c := range t.Changes {
		out = append(out, c.Code+"="+c.Detail)
	}
	return strings.Join(out, "|")
}

func TestLists(t *testing.T) {
	shared := list("s", "Family", "none")
	shared["list"].(obj)["isShared"] = true
	s := read(t, list("d", "Задачи", "defaultList"), obj{"tasks": []obj{todo("1", "a")}}, obj{"tasks": []obj{todo("2", "b"), todo("1", "a")}},
		shared, obj{"tasks": []obj{todo("3", "c")}}, list("e", "Empty", "none"), list("f", "Flagged email", "flaggedEmails"),
		list("g", "Gone", "none"), obj{"unreadable": true})
	if !s.Keyed || s.Source != model.SourceMicrosoftToDo || len(s.Tasks) != 3 {
		t.Fatalf("%+v", s)
	}
	if c := s.Containers[0]; !c.Inbox || c.Key != "l:d" || c.Name != "Задачи" {
		t.Errorf("the built-in list: %+v", c)
	}
	if c := s.Containers[1]; c.Inbox || c.Name != "Family" || s.Tasks[2].Container != c.Key || s.Tasks[2].File != "Family" || s.Tasks[2].Key != "t:3" {
		t.Errorf("a list: %+v, its task %+v", c, s.Tasks[2])
	}
	if s.Dropped[model.DroppedSharedLists] != 1 || s.Dropped[model.DroppedEmptyLists] != 1 || s.Dropped[model.DroppedFlaggedEmails] != 1 {
		t.Errorf("dropped %v", s.Dropped)
	}
	if len(s.Skips) != 1 || s.Skips[0].Code != model.CodeUnreadableList || s.Skips[0].Title != "Gone" {
		t.Errorf("skips %+v", s.Skips)
	}
}

func TestFields(t *testing.T) {
	got := one(t, todo("1", "Shop", "importance", "high", "categories", []string{"Blue category", " "}, "hasAttachments", true,
		"body", obj{"content": " milk\r\neggs ", "contentType": "text"},
		"checklistItems", []obj{{"displayName": "Create draft", "isChecked": true}, {"displayName": "Review", "isChecked": false}},
		"linkedResources", []obj{{"applicationName": "Mail", "displayName": "A [mail]", "webUrl": "https://example.com/a(1)"}, {"applicationName": "App"}, {"webUrl": "https://example.com"}, {}}))
	if got.Title != "Shop" || got.Priority != 3 || got.Status != model.StatusOpen || len(got.Tags) != 1 || got.Tags[0] != "Blue category" {
		t.Errorf("%+v", got)
	}
	if want := (time.Date(2026, 7, 22, 10, 39, 3, 793797100, time.UTC)); !got.Created.Equal(want) {
		t.Errorf("created %v", got.Created)
	}
	if len(got.Items) != 2 || got.Items[0] != (model.Item{Title: "Create draft", Done: true}) || got.Items[1].Done {
		t.Errorf("steps %+v", got.Items)
	}
	want := "milk\neggs\n\n[A \\[mail\\]](https://example.com/a%281%29)\n\nApp\n\n[https://example.com](https://example.com)\n\n📎 Files — left in Microsoft To Do"
	if got.Description != want {
		t.Errorf("description %q", got.Description)
	}
	if changesOf(got) != "attachment_left=" {
		t.Errorf("changes %s", changesOf(got))
	}
	if low, none := one(t, todo("1", "x", "importance", "low")), one(t, todo("1", "x")); low.Priority != 1 || none.Priority != 0 {
		t.Errorf("priorities %d, %d", low.Priority, none.Priority)
	}
}

func TestHTMLNote(t *testing.T) {
	const note = "<html><head><style>p{}</style></head><body><p>Hello&nbsp;<b>you</b> &amp; 1 &lt; 2</p>\r\n<p>See <a class='x' href=\"https://example.com/?a=1&amp;b=2\"><i>this</i></a><br/>end</p><ul><li>one</li><li>two</li></ul><!-- c --><script>bad()</script></body></html>"
	got := one(t, todo("1", "x", "body", obj{"content": note, "contentType": "html"}))
	if want := "Hello you & 1 < 2\nSee [this](https://example.com/?a=1&b=2)\nend\none\ntwo"; got.Description != want {
		t.Errorf("description %q, want %q", got.Description, want)
	}
}

func TestStatus(t *testing.T) {
	for status, line := range map[string]string{"notStarted": "", "inProgress": "in progress", "waitingOnOthers": "waiting on someone else", "deferred": "deferred", "new one": ""} {
		got := one(t, todo("1", "x", "status", status))
		want, changes := "", ""
		if line != "" {
			want, changes = "Status in Microsoft To Do: "+line, "status_kept="+line
		}
		if got.Status != model.StatusOpen || got.Description != want || changesOf(got) != changes {
			t.Errorf("%s: %+v", status, got)
		}
	}
}

// Microsoft keeps only the day a task was completed on, as midnight UTC.
func TestCompleted(t *testing.T) {
	for _, c := range []struct{ name, completed, modified, want string }{
		{"the last change is the moment", "2026-09-27T00:00:00", "2026-09-27T07:01:02Z", "2026-09-27T07:01:02Z"},
		{"late in the evening west of Greenwich", "2026-09-27T00:00:00", "2026-09-28T05:00:00Z", "2026-09-28T05:00:00Z"},
		{"changed long after", "2026-09-27T00:00:00", "2026-11-01T00:00:00Z", "2026-09-27T12:00:00Z"},
		{"a real moment", "2026-09-27T16:30:00", "2026-11-01T00:00:00Z", "2026-09-27T16:30:00Z"},
		{"unreadable", "soon", "2026-11-01T00:00:00Z", ""},
	} {
		got := one(t, todo("1", "x", "status", "completed", "completedDateTime", at(c.completed), "lastModifiedDateTime", c.modified,
			"recurrence", obj{"pattern": obj{"type": "daily", "interval": 1}, "range": obj{"type": "noEnd"}}, "isReminderOn", true, "reminderDateTime", at("2026-09-27T09:00:00")))
		closed := ""
		if !got.Closed.IsZero() {
			closed = got.Closed.Format(time.RFC3339)
		}
		if got.Status != model.StatusDone || closed != c.want {
			t.Errorf("%s: %v closed %q, want %q", c.name, got.Status, closed, c.want)
		}
		if got.Repeat != "" || !got.RemindAt.IsZero() {
			t.Errorf("%s: a completed occurrence repeats or reminds: %+v", c.name, got)
		}
	}
	if got := one(t, todo("1", "x", "status", "completed")); got.Status != model.StatusDone || !got.Closed.IsZero() {
		t.Errorf("without a time: %+v", got)
	}
}

// The day of midnight somewhere, sent in UTC (spec §4; the first are measured values).
func TestDueDate(t *testing.T) {
	for _, c := range []struct{ name, utc, want string }{
		{"UTC+2", "2023-04-14T22:00:00", "2023-04-15"},
		{"New York in summer", "2020-08-25T04:00:00", "2020-08-25"},
		{"London in summer", "2026-09-25T23:00:00", "2026-09-26"},
		{"a repeating task, moved on", "2026-10-01T00:00:00", "2026-10-01"},
		{"Auckland in summer", "2026-01-09T11:00:00", "2026-01-10"},
		{"Auckland in winter", "2026-06-30T12:00:00", "2026-07-01"},
		{"Chatham Islands", "2026-01-09T10:15:00", "2026-01-10"},
		{"Hawaii", "2026-01-09T10:00:00", "2026-01-09"},
		{"India", "2026-12-31T18:30:00", "2027-01-01"},
	} {
		got := one(t, todo("1", "x", "dueDateTime", at(c.utc)))
		if s := got.Schedule; s.Kind != task.ScheduleAllDay || s.StartDate == nil || dateText(*s.StartDate) != c.want || *s.EndDate != *s.StartDate {
			t.Errorf("%s: %+v, want %s", c.name, s, c.want)
		}
	}
	got := one(t, todo("1", "x", "dueDateTime", obj{"dateTime": "2026-04-15T00:00:00", "timeZone": "Pacific Standard Time"}))
	if dateText(*got.Schedule.StartDate) != "2026-04-15" {
		t.Errorf("in a zone of its own: %+v", got.Schedule)
	}
	got = one(t, todo("1", "x", "dueDateTime", obj{"dateTime": "someday", "timeZone": "UTC"}))
	if got.Schedule.Kind != task.ScheduleNone || changesOf(got) != "date_kept=someday UTC" || got.Description != "Due date in Microsoft To Do: someday UTC" {
		t.Errorf("unreadable: %+v", got)
	}
	if got = one(t, todo("1", "x", "dueDateTime", nil)); got.Schedule.Kind != task.ScheduleNone || len(got.Changes) != 0 {
		t.Errorf("none: %+v", got)
	}
}

func TestStartDate(t *testing.T) {
	got := one(t, todo("1", "x", "dueDateTime", at("2026-04-14T22:00:00"), "startDateTime", at("2026-04-15T00:00:00")))
	if len(got.Changes) != 0 || got.Description != "" {
		t.Errorf("the due day again: %+v", got)
	}
	got = one(t, todo("1", "x", "dueDateTime", at("2026-04-14T22:00:00"), "startDateTime", at("2026-04-10T22:00:00")))
	if changesOf(got) != "start_kept=2026-04-11" || got.Description != "Start date in Microsoft To Do: 2026-04-11" || dateText(*got.Schedule.StartDate) != "2026-04-15" {
		t.Errorf("%+v", got)
	}
}

func TestReminder(t *testing.T) {
	got := one(t, todo("1", "x", "isReminderOn", true, "reminderDateTime", at("2026-09-26T16:30:00")))
	if !got.RemindAt.Equal(time.Date(2026, 9, 26, 16, 30, 0, 0, time.UTC)) {
		t.Errorf("%v", got.RemindAt)
	}
	if got = one(t, todo("1", "x", "reminderDateTime", at("2026-09-26T16:30:00"))); !got.RemindAt.IsZero() {
		t.Errorf("turned off: %v", got.RemindAt)
	}
	got = one(t, todo("1", "x", "isReminderOn", true, "reminderDateTime", obj{"dateTime": "2026-09-26T16:30:00", "timeZone": "Europe/Berlin"}))
	if !got.RemindAt.Equal(time.Date(2026, 9, 26, 14, 30, 0, 0, time.UTC)) {
		t.Errorf("in Berlin: %v", got.RemindAt)
	}
	got = one(t, todo("1", "x", "isReminderOn", true, "reminderDateTime", obj{"dateTime": "2026-09-26T16:30:00", "timeZone": "Pacific Standard Time"}))
	if !got.RemindAt.IsZero() || changesOf(got) != "reminder_dropped=2026-09-26T16:30:00 Pacific Standard Time" {
		t.Errorf("a zone without a place: %+v", got)
	}
}

func TestRepeat(t *testing.T) {
	// The defaults Microsoft fills the other fields with.
	pattern := func(kind string, more ...any) obj {
		p := obj{"type": kind, "interval": 1, "month": 0, "dayOfMonth": 0, "daysOfWeek": []string{}, "firstDayOfWeek": "sunday", "index": "first"}
		for i := 0; i < len(more); i += 2 {
			p[more[i].(string)] = more[i+1]
		}
		return p
	}
	forever := obj{"type": "noEnd", "startDate": "2026-04-15", "endDate": "0001-01-01", "recurrenceTimeZone": "UTC", "numberOfOccurrences": 0}
	week := []string{"sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"}
	for _, c := range []struct {
		name          string
		pattern, rnge obj
		rule, changes string
	}{
		{"daily", pattern("daily"), forever, "FREQ=DAILY", ""},
		{"every third day until a date", pattern("daily", "interval", 3), obj{"type": "endDate", "endDate": "2027-01-31"}, "FREQ=DAILY;INTERVAL=3;UNTIL=20270131", ""},
		{"weekly", pattern("weekly", "daysOfWeek", []string{"friday", "monday"}), forever, "FREQ=WEEKLY;BYDAY=MO,FR", ""},
		{"every second week from Sunday", pattern("weekly", "interval", 2, "daysOfWeek", []string{"sunday", "monday"}), forever, "FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,SU;WKST=SU", ""},
		{"the week's default start", pattern("weekly", "interval", 2, "firstDayOfWeek", "", "daysOfWeek", []string{"sunday", "monday"}), forever, "FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,SU;WKST=SU", ""},
		{"monthly", pattern("absoluteMonthly", "dayOfMonth", 15), forever, "FREQ=MONTHLY;BYMONTHDAY=15", ""},
		{"the 31st is the last day", pattern("absoluteMonthly", "dayOfMonth", 31), forever, "FREQ=MONTHLY;BYMONTHDAY=-1", ""},
		{"the 30th skips February", pattern("absoluteMonthly", "dayOfMonth", 30), forever, "FREQ=MONTHLY;BYMONTHDAY=30", "short_month=every month on day 30"},
		{"the second Thursday", pattern("relativeMonthly", "index", "second", "daysOfWeek", []string{"thursday"}), forever, "FREQ=MONTHLY;BYDAY=2TH", ""},
		{"the last day", pattern("relativeMonthly", "index", "last", "daysOfWeek", week), forever, "FREQ=MONTHLY;BYMONTHDAY=-1", ""},
		{"yearly", pattern("absoluteYearly", "month", 4, "dayOfMonth", 15), forever, "FREQ=YEARLY;BYMONTHDAY=15;BYMONTH=4", ""},
		{"29 February", pattern("absoluteYearly", "month", 2, "dayOfMonth", 29), forever, "FREQ=YEARLY;BYMONTHDAY=29;BYMONTH=2", "short_month=every year on 29 February"},
		{"the third Monday of April", pattern("relativeYearly", "index", "third", "month", 4, "daysOfWeek", []string{"monday"}), forever, "FREQ=MONTHLY;INTERVAL=12;BYDAY=3MO", ""},
		{"of a month that is not the due date's", pattern("relativeYearly", "month", 5, "index", "", "daysOfWeek", []string{"monday"}), forever, "", "repeat_as_text=every year on the first of Monday in May"},
		{"the first weekday", pattern("relativeMonthly", "interval", 2, "daysOfWeek", []string{"monday", "tuesday"}), forever, "", "repeat_as_text=every 2 months on the first of Monday, Tuesday"},
		{"a number of times", pattern("daily"), obj{"type": "numbered", "startDate": "2026-04-15", "numberOfOccurrences": 5}, "", "repeat_as_text=every day, 5 times from 2026-04-15"},
		{"too long", pattern("daily", "interval", 100), obj{"type": "endDate", "endDate": "2027-01-31"}, "", "repeat_as_text=every 100 days until 2027-01-31"},
		{"no weekday", pattern("weekly", "daysOfWeek", []string{"someday"}), forever, "", "repeat_as_text=every week on someday"},
		{"unknown", pattern("hourly"), forever, "", "repeat_as_text=of an unknown kind"},
	} {
		got := one(t, todo("1", "x", "dueDateTime", at("2026-04-14T22:00:00"), "recurrence", obj{"pattern": c.pattern, "range": c.rnge}))
		if got.Repeat != c.rule || changesOf(got) != c.changes || got.Schedule.StartDate == nil {
			t.Errorf("%s: %q, %q", c.name, got.Repeat, changesOf(got))
		}
		if said := strings.Contains(got.Description, "Repeat in Microsoft To Do: "); said != (c.rule == "") {
			t.Errorf("%s: description %q", c.name, got.Description)
		}
	}
}

// Microsoft can break off in the middle of a task: what came is read, and said.
func TestPartial(t *testing.T) {
	whole := todo("1", "Half", "linkedResources", obj{"error": "x"})
	s := read(t, list("h", "Home", "none"), obj{"partial": whole}, obj{"partial": obj{"title": "No id"}},
		obj{"tasks": []any{obj{"id": "2", "status": 5}, "x", obj{"id": "3", "title": "bad time", "status": "notStarted", "createdDateTime": "soon"}}})
	if len(s.Tasks) != 1 || s.Tasks[0].Title != "Half" || changesOf(s.Tasks[0]) != "details_lost=" {
		t.Errorf("tasks %+v", s.Tasks)
	}
	if len(s.Skips) != 4 || s.Skips[0].Title != "No id" || s.Skips[0].Code != model.CodeMalformedRow || s.Skips[0].File != "Home" {
		t.Errorf("skips %+v", s.Skips)
	}
}

func TestReadFails(t *testing.T) {
	for name, text := range map[string]string{"no JSON": "{", "no list": `{"tasks":[{}]}`, "a bad list": `{"list":5}`} {
		if _, err := Read(strings.NewReader(text)); err == nil {
			t.Errorf("%s: no error", name)
		}
	}
	if _, err := Read(iotest.ErrReader(io.ErrClosedPipe)); !errors.Is(err, io.ErrClosedPipe) {
		t.Errorf("a failing reader: %v", err)
	}
	defer func(n int) { maxTasks = n }(maxTasks)
	maxTasks = 1
	if _, err := Read(strings.NewReader(text(t, list("h", "Home", "none"), obj{"tasks": []obj{todo("1", "a"), todo("2", "b")}}))); !errors.Is(err, ErrTooManyTasks) {
		t.Errorf("too many: %v", err)
	}
}

func FuzzRead(f *testing.F) {
	f.Add(text(f, list("h", "Home", "none"), obj{"tasks": []obj{todo("1", "a", "dueDateTime", at("2026-04-14T22:00:00"),
		"recurrence", obj{"pattern": obj{"type": "relativeYearly", "interval": 1, "month": 4, "daysOfWeek": []string{"monday"}}, "range": obj{"type": "noEnd"}},
		"body", obj{"content": "<p>a<a href='x'>b</a>", "contentType": "html"})}}, obj{"partial": obj{"id": "2"}}, obj{"unreadable": true}))
	f.Fuzz(func(t *testing.T, in string) {
		s, err := Read(strings.NewReader(in))
		if err != nil {
			return
		}
		if s.Rows != len(s.Tasks)+len(s.Skips) {
			t.Fatalf("%d rows, %d tasks and %d skips", s.Rows, len(s.Tasks), len(s.Skips))
		}
		for _, x := range s.Tasks {
			if x.Repeat != "" {
				if _, err := model.CanonicalRule(x.Repeat); err != nil {
					t.Fatalf("rule %q: %v", x.Repeat, err)
				}
			}
		}
	})
}
