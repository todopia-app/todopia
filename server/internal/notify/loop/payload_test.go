package loop_test

import (
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"strings"
	"testing"
	"time"
	"unicode/utf8"

	"github.com/google/uuid"

	"todopia/server/internal/notify/loop"
	"todopia/server/internal/planner/recurrence"
	"todopia/server/internal/planner/reminder"
	"todopia/server/internal/planner/task"
	"todopia/server/internal/platform/push"
)

var taskID = uuid.MustParse("0193a5b0-7c1e-7000-8000-000000000001")

func ptr[T any](v T) *T { return &v }

func day(s string) recurrence.Day {
	d, err := recurrence.ParseDay(s)
	if err != nil {
		panic(err)
	}
	return d
}

// timedTask is a to-do task from start for an hour in zone, repeating by rule (none when "").
func timedTask(start time.Time, zone, rule string, mode task.RepeatMode) task.Task {
	return task.Task{
		ID: taskID, Title: "Stand-up", Status: task.StatusTodo, ScheduleKind: task.ScheduleTimed,
		StartAt: ptr(start), EndAt: ptr(start.Add(time.Hour)), TZ: zone, RRule: rule, RepeatMode: mode,
		Reminders: []reminder.Reminder{{Kind: reminder.Timed, BeforeMin: 15}},
	}
}

func allDayTask(date string, rule string, mode task.RepeatMode) task.Task {
	d, err := task.ParseDate(date)
	if err != nil {
		panic(err)
	}
	return task.Task{
		ID: taskID, Title: "Rent", Status: task.StatusTodo, ScheduleKind: task.ScheduleAllDay,
		StartDate: ptr(d), EndDate: ptr(d), RRule: rule, RepeatMode: mode,
		Reminders: []reminder.Reminder{{Kind: reminder.AllDay, DaysBefore: 1, Minute: 540}},
	}
}

// The spec §5.7 example: a due-mode series' occurrence, 24-hour clock.
func TestPayloadSpecExampleRoundTrips(t *testing.T) {
	start := time.Date(2026, 11, 23, 9, 0, 0, 0, time.UTC)
	tk := timedTask(start, "Europe/London", "FREQ=DAILY", task.RepeatDue)
	p, ok := loop.NewPayload(tk, day("2026-11-23"), start.Add(-15*time.Minute), "Work", 1)
	if !ok {
		t.Fatal("no payload")
	}
	b, err := p.Encode()
	if err != nil {
		t.Fatal(err)
	}
	want := `{"v":1,"task":"0193a5b0-7c1e-7000-8000-000000000001","occ":"2026-11-23","title":"Stand-up","list":"Work","kind":"timed",` +
		`"start":"2026-11-23T09:00:00Z","clock":"24h","fireAt":"2026-11-23T08:45:00Z"}`
	if string(b) != want {
		t.Fatalf("payload\n got %s\nwant %s", b, want)
	}
	var back loop.Payload
	if err := json.Unmarshal(b, &back); err != nil || back != p {
		t.Fatalf("round trip = %+v, %v; want %+v", back, err, p)
	}
}

func TestPayloadOccurrenceAndStart(t *testing.T) {
	berlin := time.Date(2026, 11, 23, 8, 0, 0, 0, time.UTC) // 09:00 in Berlin
	for _, c := range []struct {
		name             string
		t                task.Task
		occ              string
		wantOcc, wantKnd string
		wantStart        string
	}{
		{"plain timed", timedTask(berlin, "Europe/Berlin", "", task.RepeatDue), "2026-11-23", "", "timed", "2026-11-23T08:00:00Z"},
		// A later occurrence starts at the anchor's wall minute on its own day (here across the
		// DST change of 29 March: 09:00 Berlin is 07:00 UTC in summer).
		{"later occurrence of a due series", timedTask(berlin, "Europe/Berlin", "FREQ=WEEKLY", task.RepeatDue), "2027-04-05", "2027-04-05", "timed", "2027-04-05T07:00:00Z"},
		{"completion series", timedTask(berlin, "Europe/Berlin", "FREQ=DAILY", task.RepeatCompletion), "2026-11-23", "", "timed", "2026-11-23T08:00:00Z"},
		{"plain all-day", allDayTask("2026-11-23", "", task.RepeatDue), "2026-11-23", "", "allDay", "2026-11-23"},
		{"later all-day occurrence", allDayTask("2026-11-23", "FREQ=MONTHLY", task.RepeatDue), "2027-01-23", "2027-01-23", "allDay", "2027-01-23"},
	} {
		t.Run(c.name, func(t *testing.T) {
			p, ok := loop.NewPayload(c.t, day(c.occ), berlin, "Inbox", 0)
			if !ok {
				t.Fatal("no payload")
			}
			if p.Occ != c.wantOcc || p.Kind != c.wantKnd || p.Start != c.wantStart {
				t.Fatalf("occ %q kind %q start %q; want %q %q %q", p.Occ, p.Kind, p.Start, c.wantOcc, c.wantKnd, c.wantStart)
			}
		})
	}
	if _, ok := loop.NewPayload(task.Task{ID: taskID, Status: task.StatusTodo, ScheduleKind: task.ScheduleNone}, day("2026-11-23"), berlin, "", 0); ok {
		t.Fatal("a task without a schedule has a payload")
	}
}

func TestPayloadClock(t *testing.T) {
	for format, want := range map[int16]string{0: "locale", 1: "24h", 2: "12h", 7: "locale"} {
		if got := loop.Clock(format); got != want {
			t.Errorf("Clock(%d) = %q, want %q", format, got, want)
		}
	}
	start := time.Date(2026, 11, 23, 9, 0, 0, 0, time.UTC)
	p, _ := loop.NewPayload(timedTask(start, "UTC", "", task.RepeatDue), day("2026-11-23"), start, "", 2)
	if p.Clock != "12h" {
		t.Fatalf("clock = %q", p.Clock)
	}
}

// Review Focus 5: titles and list names at the edges stay cut at runes, valid UTF-8 and inside the
// push service's payload limit (push.MaxPayload, below 4 KB after webpush-go's padding).
func TestPayloadEdges(t *testing.T) {
	start := time.Date(2026, 11, 23, 9, 0, 0, 0, time.UTC)
	unit := "👩‍👩‍👧é̈🏳️‍🌈" // ZWJ sequences, combining marks, a variation selector
	var long strings.Builder
	for long.Len() < 10000 || utf8.RuneCountInString(long.String()) < 10000 {
		long.WriteString(unit)
	}
	title := string([]rune(long.String())[:10000])
	list := strings.Repeat("é", 300)
	for _, c := range []struct{ name, title, list string }{
		{"emoji and combining marks", title, list},
		// Escaped characters take 6 bytes each in JSON: the worst case for the size.
		{"escaped characters", strings.Repeat("< ", 5000), strings.Repeat("&\x01", 150)},
		{"invalid UTF-8", "ab\xffc", "\xfe"},
	} {
		t.Run(c.name, func(t *testing.T) {
			tk := timedTask(start, "UTC", "", task.RepeatDue)
			tk.Title = c.title
			p, ok := loop.NewPayload(tk, day("2026-11-23"), start, c.list, 0)
			if !ok {
				t.Fatal("no payload")
			}
			if n := utf8.RuneCountInString(p.Title); n > 200 {
				t.Fatalf("title of %d runes", n)
			}
			if n := utf8.RuneCountInString(p.List); n > 100 {
				t.Fatalf("list of %d runes", n)
			}
			if !utf8.ValidString(p.Title) || !utf8.ValidString(p.List) {
				t.Fatal("invalid UTF-8")
			}
			if !strings.HasPrefix(c.title, p.Title) && utf8.ValidString(c.title) {
				t.Fatal("the title is not a prefix of the original")
			}
			b, err := p.Encode()
			if err != nil {
				t.Fatal(err)
			}
			if len(b) > push.MaxPayload || len(b) > 4096 || !utf8.Valid(b) {
				t.Fatalf("payload of %d bytes (limit %d), valid UTF-8 %v", len(b), push.MaxPayload, utf8.Valid(b))
			}
		})
	}
	tk := timedTask(start, "UTC", "", task.RepeatDue)
	if p, _ := loop.NewPayload(tk, day("2026-11-23"), start, "", 0); p.Title != "Stand-up" {
		t.Fatalf("a short title changed: %q", p.Title)
	}
	p, _ := loop.NewPayload(func() task.Task { x := tk; x.Title = strings.Repeat("a", 200); return x }(), day("2026-11-23"), start, "", 0)
	if len(p.Title) != 200 {
		t.Fatalf("a 200-rune title was cut to %d", len(p.Title))
	}
	tk.Title = ""
	p, _ = loop.NewPayload(tk, day("2026-11-23"), start, "", 0)
	if b, _ := p.Encode(); p.Title != "" || !strings.Contains(string(b), `"title":""`) {
		t.Fatalf("an empty title = %q in %s", p.Title, b)
	}
}

func TestTopic(t *testing.T) {
	a := loop.Topic(taskID, "b15")
	if len(a) != 32 {
		t.Fatalf("topic %q of %d characters", a, len(a))
	}
	if _, err := base64.RawURLEncoding.DecodeString(a); err != nil {
		t.Fatalf("topic %q is not base64url: %v", a, err)
	}
	if loop.Topic(taskID, "b15") != a {
		t.Fatal("topic not stable")
	}
	if loop.Topic(taskID, "b30") == a || loop.Topic(uuid.New(), "b15") == a {
		t.Fatal("topic does not depend on the task and the code")
	}
	// The spec's definition, written out: base64url(SHA-256(task id + code)), unpadded, first 32.
	sum := sha256.Sum256([]byte(taskID.String() + "b15"))
	if want := base64.RawURLEncoding.EncodeToString(sum[:])[:32]; a != want {
		t.Fatalf("topic = %s, want %s", a, want)
	}
}

func TestTTL(t *testing.T) {
	fire := time.Date(2026, 11, 23, 8, 45, 0, 0, time.UTC)
	for _, c := range []struct {
		now  time.Time
		want time.Duration
	}{
		{fire, time.Hour},
		{fire.Add(-time.Minute), time.Hour + time.Minute}, // a send ahead of its time (never in the loop)
		{fire.Add(30 * time.Minute), 30 * time.Minute},
		{fire.Add(59 * time.Minute), time.Minute},
		{fire.Add(59*time.Minute + 30*time.Second), time.Minute},
		{fire.Add(time.Hour), time.Minute},
	} {
		if got := loop.TTL(fire, c.now); got != c.want {
			t.Errorf("TTL at fire%+v = %v, want %v", c.now.Sub(fire), got, c.want)
		}
	}
}
