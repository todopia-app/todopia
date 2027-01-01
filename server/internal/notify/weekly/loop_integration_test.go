//go:build integration

package weekly_test

import (
	"bytes"
	"context"
	"errors"
	"log/slog"
	"net/url"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"

	"todopia/server/internal/notify/weekly"
	"todopia/server/internal/platform/mail"
	"todopia/server/internal/platform/mailtoken"
)

var loopKey = []byte("weekly test key, 32 bytes long..")

type clock struct {
	mu sync.Mutex
	t  time.Time
}

func (c *clock) now() time.Time { c.mu.Lock(); defer c.mu.Unlock(); return c.t }
func (c *clock) set(t time.Time) {
	c.mu.Lock()
	c.t = t
	c.mu.Unlock()
}

// fakeSender records what it sends; fail makes the next sends fail; onSend runs before each send is recorded.
type fakeSender struct {
	mu     sync.Mutex
	sent   []mail.Message
	fail   int
	onSend func(mail.Message)
}

func (s *fakeSender) Send(_ context.Context, m mail.Message) error {
	s.mu.Lock()
	hook := s.onSend
	if s.fail > 0 {
		s.fail--
		s.mu.Unlock()
		return errors.New("fake: unavailable")
	}
	s.sent = append(s.sent, m)
	s.mu.Unlock()
	if hook != nil {
		hook(m)
	}
	return nil
}

func (s *fakeSender) to(addr string) []mail.Message {
	s.mu.Lock()
	defer s.mu.Unlock()
	var out []mail.Message
	for _, m := range s.sent {
		if m.To == addr {
			out = append(out, m)
		}
	}
	return out
}

func (s *fakeSender) count() int { s.mu.Lock(); defer s.mu.Unlock(); return len(s.sent) }

func (e *env) loop(clk *clock, s *fakeSender, voice weekly.Voice) *weekly.Loop {
	return &weekly.Loop{Pool: e.pool, Mail: s, Voice: voice, PublicOrigin: "https://todopia.app", Key: loopKey,
		DailyCap: 30, Pace: time.Millisecond, Now: clk.now}
}

func (e *env) tick(l *weekly.Loop) int {
	e.t.Helper()
	n, err := l.Tick(e.ctx)
	if err != nil {
		e.t.Fatalf("tick: %v", err)
	}
	return n
}

// row is a user's weekly_report row for a week: its status, attempts and quiet ("" when there is none).
func (e *env) row(a acct, week string) (status string, attempts int, quiet bool) {
	e.t.Helper()
	err := e.pool.QueryRow(e.ctx, `SELECT status, attempts, quiet FROM weekly_report WHERE user_id = $1 AND week_start = $2::date`,
		a.user, week).Scan(&status, &attempts, &quiet)
	if err != nil && !errors.Is(err, pgx.ErrNoRows) {
		e.t.Fatal(err)
	}
	return status, attempts, quiet
}

func at(s string) time.Time {
	t, err := time.Parse(time.RFC3339, s)
	if err != nil {
		panic(err)
	}
	return t
}

func ptr[T any](v T) *T { return &v }

func TestWeeklySendsOncePerWeek(t *testing.T) {
	e := newEnv(t)
	a := e.account("berlin@example.com", now.Add(-30*24*time.Hour), "Europe/Berlin", false)
	e.task(a, taskOpt{status: "done", completedAt: ptr(at("2026-12-09T10:00:00Z"))})
	clk := &clock{t: at("2026-12-14T08:00:00Z")} // Monday 09:00 in Berlin
	s := &fakeSender{}
	l1 := e.loop(clk, s, weekly.Voice{Personal: true, From: "Dima from todopia <dima@todopia.example>", ReplyTo: "hello@todopia.app"})
	l2 := e.loop(clk, s, weekly.Voice{})

	if n := e.tick(l1); n != 1 {
		t.Fatalf("first tick sent %d, want 1", n)
	}
	if n := e.tick(l1); n != 0 {
		t.Errorf("second tick sent %d, want 0", n)
	}
	if n := e.tick(l2); n != 0 {
		t.Errorf("another loop sent %d, want 0", n)
	}
	clk.set(at("2026-12-14T10:55:00Z"))
	if n := e.tick(l2); n != 0 {
		t.Errorf("a later tick in the window sent %d, want 0", n)
	}
	got := s.to("berlin@example.com")
	if len(got) != 1 {
		t.Fatalf("mails = %d, want 1", len(got))
	}
	m := got[0]
	if m.IdempotencyKey != "weekly/"+a.user.String()+"/2026-12-07" {
		t.Errorf("idempotency key = %q", m.IdempotencyKey)
	}
	if m.From != "Dima from todopia <dima@todopia.example>" || m.ReplyTo != "hello@todopia.app" {
		t.Errorf("envelope = %q / %q", m.From, m.ReplyTo)
	}
	if m.Subject != "Your week in todopia · Dec 7 – 13" || !strings.Contains(m.Text, "You closed 1 task.") {
		t.Errorf("subject %q, text:\n%s", m.Subject, m.Text)
	}
	if !strings.Contains(m.Text, "https://todopia.app/app"+weekly.UTM) {
		t.Errorf("the app link is missing:\n%s", m.Text)
	}
	unsub := strings.Trim(m.Headers["List-Unsubscribe"], "<>")
	u, err := url.Parse(unsub)
	if err != nil || u.Scheme+"://"+u.Host != "https://todopia.app" || u.Path != weekly.UnsubscribePath {
		t.Fatalf("unsubscribe link = %q", unsub)
	}
	if user, err := mailtoken.Parse(loopKey, weekly.UnsubscribeDomain, u.Query().Get("t")); err != nil || user != a.user {
		t.Errorf("token names %v, %v; want %v", user, err, a.user)
	}
	if status, attempts, quiet := e.row(a, "2026-12-07"); status != "sent" || attempts != 1 || quiet {
		t.Errorf("row = %s/%d quiet=%v", status, attempts, quiet)
	}

	// The next Monday is the next week's report.
	clk.set(at("2026-12-21T08:30:00Z"))
	if n := e.tick(l1); n != 1 {
		t.Errorf("next Monday sent %d, want 1", n)
	}
	if status, _, quiet := e.row(a, "2026-12-14"); status != "sent" || !quiet {
		t.Errorf("next week's row = %s quiet=%v; want a sent quiet report", status, quiet)
	}
}

func TestWeeklyLocalNine(t *testing.T) {
	e := newEnv(t)
	old := now.Add(-30 * 24 * time.Hour)
	users := map[string]acct{
		"chisinau@example.com":   e.account("chisinau@example.com", old, "Europe/Chisinau", false),
		"honolulu@example.com":   e.account("honolulu@example.com", old, "Pacific/Honolulu", false),
		"kiritimati@example.com": e.account("kiritimati@example.com", old, "Pacific/Kiritimati", false),
	}
	clk := &clock{}
	s := &fakeSender{}
	l := e.loop(clk, s, weekly.Voice{})
	first := map[string]time.Time{}
	for ts := at("2026-12-13T12:00:00Z"); ts.Before(at("2026-12-15T12:00:00Z")); ts = ts.Add(5 * time.Minute) {
		clk.set(ts)
		e.tick(l)
		for addr := range users {
			if _, seen := first[addr]; !seen && len(s.to(addr)) > 0 {
				first[addr] = ts
			}
		}
	}
	want := map[string]time.Time{
		"chisinau@example.com":   at("2026-12-14T07:00:00Z"),
		"honolulu@example.com":   at("2026-12-14T19:00:00Z"),
		"kiritimati@example.com": at("2026-12-13T19:00:00Z"),
	}
	for addr, w := range want {
		if !first[addr].Equal(w) {
			t.Errorf("%s first sent at %v, want %v", addr, first[addr], w)
		}
		if n := len(s.to(addr)); n != 1 {
			t.Errorf("%s got %d mails, want 1", addr, n)
		}
		if status, _, _ := e.row(users[addr], "2026-12-07"); status != "sent" {
			t.Errorf("%s row = %q", addr, status)
		}
	}
}

func TestWeeklySkippedAfterNoon(t *testing.T) {
	e := newEnv(t)
	a := e.account("late@example.com", now.Add(-30*24*time.Hour), "Europe/Berlin", false)
	clk := &clock{t: at("2026-12-14T11:00:00Z")} // Monday 12:00 in Berlin: the window has closed
	s := &fakeSender{}
	l := e.loop(clk, s, weekly.Voice{})
	for ts := clk.now(); ts.Before(at("2026-12-15T23:00:00Z")); ts = ts.Add(time.Hour) {
		clk.set(ts)
		e.tick(l)
	}
	if n := s.count(); n != 0 {
		t.Errorf("sent %d after noon, want 0", n)
	}
	if status, _, _ := e.row(a, "2026-12-07"); status != "" {
		t.Errorf("row = %q, want none", status)
	}
	// 11:55 is still inside the window.
	clk.set(at("2026-12-21T10:55:00Z"))
	if n := e.tick(l); n != 1 {
		t.Errorf("11:55 local sent %d, want 1", n)
	}
}

// Review Focus 1: a week holding a DST change (Europe/Chisinau, last Sunday of March and of October) still has seven
// local days, counts by local date, and its Monday 09:00 report goes out once.
func TestWeeklyDSTWeek(t *testing.T) {
	for _, tc := range []struct {
		name, week, subject string
		in                  []string // completions inside the local week
		out                 []string // just outside it
		from, send          string   // the clock's start, the Monday 09:00 local send in UTC
	}{
		{
			name: "spring forward", week: "2027-03-22", subject: "Mar 22 – 28",
			in:   []string{"2027-03-21T22:30:00Z" /* Mon 00:30 EET */, "2027-03-28T20:30:00Z" /* Sun 23:30 EEST */},
			out:  []string{"2027-03-21T21:30:00Z" /* Sun 23:30 EET */, "2027-03-28T21:30:00Z" /* Mon 00:30 EEST */},
			from: "2027-03-28T18:00:00Z", send: "2027-03-29T06:00:00Z",
		},
		{
			name: "fall back", week: "2027-10-25", subject: "Oct 25 – 31",
			in:   []string{"2027-10-24T21:30:00Z" /* Mon 00:30 EEST */, "2027-10-31T21:30:00Z" /* Sun 23:30 EET */},
			out:  []string{"2027-10-24T20:30:00Z" /* Sun 23:30 EEST */, "2027-10-31T22:30:00Z" /* Mon 00:30 EET */},
			from: "2027-10-31T18:00:00Z", send: "2027-11-01T07:00:00Z",
		},
	} {
		t.Run(tc.name, func(t *testing.T) {
			e := newEnv(t)
			from := at(tc.from)
			a := e.account("dst@example.com", from.Add(-60*24*time.Hour), "Europe/Chisinau", false)
			for _, c := range tc.in {
				e.task(a, taskOpt{status: "done", completedAt: ptr(at(c)), title: "Inside"})
			}
			for _, c := range tc.out {
				e.task(a, taskOpt{status: "done", completedAt: ptr(at(c)), title: "Outside"})
			}
			clk := &clock{}
			s := &fakeSender{}
			l := e.loop(clk, s, weekly.Voice{})
			var sentAt time.Time
			for ts := from; ts.Before(from.Add(24 * time.Hour)); ts = ts.Add(5 * time.Minute) {
				clk.set(ts)
				if e.tick(l) > 0 && sentAt.IsZero() {
					sentAt = ts
				}
			}
			if !sentAt.Equal(at(tc.send)) {
				t.Errorf("sent at %v, want %v", sentAt, at(tc.send))
			}
			got := s.to("dst@example.com")
			if len(got) != 1 {
				t.Fatalf("mails = %d, want 1", len(got))
			}
			if !strings.HasSuffix(got[0].Subject, tc.subject) || !strings.Contains(got[0].Text, "You closed 2 tasks.") {
				t.Errorf("subject %q, text:\n%s", got[0].Subject, got[0].Text)
			}
			// The titles reach the calendar on their local days: the week's Monday and Sunday.
			mon, _ := time.Parse(time.DateOnly, tc.week)
			for _, line := range []string{mon.Format("Mon 2") + " — Inside\n", mon.AddDate(0, 0, 6).Format("Mon 2") + " — Inside\n"} {
				if !strings.Contains(got[0].Text, line) {
					t.Errorf("text lacks %q:\n%s", line, got[0].Text)
				}
			}
			if strings.Contains(got[0].Text, "Outside") || !strings.Contains(got[0].HTML, `<span class="wk-t">Inside</span>`) {
				t.Errorf("the calendar's titles are off:\n%s", got[0].Text)
			}
			if !strings.Contains(got[0].IdempotencyKey, "/"+tc.week) {
				t.Errorf("idempotency key = %q, want week %s", got[0].IdempotencyKey, tc.week)
			}
		})
	}
}

func TestWeeklyPausedAfterThreeQuiet(t *testing.T) {
	e := newEnv(t)
	a := e.account("quiet@example.com", now.Add(-60*24*time.Hour), "", false)
	e.task(a, taskOpt{status: "done", completedAt: ptr(at("2026-11-10T10:00:00Z"))})
	e.report(a, "2026-11-16", true, at("2026-11-23T09:00:00Z"))
	e.report(a, "2026-11-23", true, at("2026-11-30T09:00:00Z"))
	e.report(a, "2026-11-30", true, at("2026-12-07T09:00:00Z"))
	clk := &clock{t: now} // Monday 09:00 UTC
	s := &fakeSender{}
	l := e.loop(clk, s, weekly.Voice{})

	if n := e.tick(l); n != 0 {
		t.Fatalf("paused user sent %d, want 0", n)
	}
	if status, _, _ := e.row(a, "2026-12-07"); status != "" {
		t.Fatalf("a paused week writes no row, got %q", status)
	}
	// A completion after the newest quiet report's week (Dec 6) resumes it, in the same window.
	e.task(a, taskOpt{status: "done", completedAt: ptr(at("2026-12-14T09:20:00Z"))})
	clk.set(at("2026-12-14T09:25:00Z"))
	if n := e.tick(l); n != 1 {
		t.Fatalf("resumed user sent %d, want 1", n)
	}
	if status, _, quiet := e.row(a, "2026-12-07"); status != "sent" || !quiet {
		t.Errorf("row = %s quiet=%v; want a sent quiet report (the completion is in the running week)", status, quiet)
	}
}

// A Monday-morning completion before the send resumes that Monday's report (still quiet: it covers the week before),
// and the next Monday the user is not paused: that report covers the completion's week and counts it.
func TestWeeklyPausedResumedBeforeTheSend(t *testing.T) {
	e := newEnv(t)
	a := e.account("monday@example.com", now.Add(-60*24*time.Hour), "Europe/Berlin", false)
	e.task(a, taskOpt{status: "done", completedAt: ptr(at("2026-11-10T10:00:00Z"))})
	e.report(a, "2026-11-16", true, at("2026-11-23T08:00:00Z"))
	e.report(a, "2026-11-23", true, at("2026-11-30T08:00:00Z"))
	e.report(a, "2026-11-30", true, at("2026-12-07T08:00:00Z"))
	e.task(a, taskOpt{status: "done", completedAt: ptr(at("2026-12-14T07:00:00Z"))}) // Monday 08:00 in Berlin
	clk := &clock{t: at("2026-12-14T08:00:00Z")}                                     // Monday 09:00 in Berlin
	s := &fakeSender{}
	l := e.loop(clk, s, weekly.Voice{})
	if n := e.tick(l); n != 1 {
		t.Fatalf("a Monday-morning completion resumes the report: sent %d, want 1", n)
	}
	if status, _, quiet := e.row(a, "2026-12-07"); status != "sent" || !quiet {
		t.Errorf("row = %s quiet=%v; want a sent quiet report", status, quiet)
	}
	// Three quiet reports in a row again, but the completion is after the newest one's week.
	clk.set(at("2026-12-21T08:00:00Z"))
	if n := e.tick(l); n != 1 {
		t.Fatalf("the next Monday sent %d, want 1 (not paused)", n)
	}
	if status, _, quiet := e.row(a, "2026-12-14"); status != "sent" || quiet {
		t.Errorf("row = %s quiet=%v; want a sent report with the completion", status, quiet)
	}
	if !strings.Contains(s.to("monday@example.com")[1].Text, "You closed 1 task.") {
		t.Errorf("text:\n%s", s.to("monday@example.com")[1].Text)
	}
}

func TestWeeklyCap(t *testing.T) {
	e := newEnv(t)
	old := now.Add(-30 * 24 * time.Hour)
	accts := []acct{
		e.account("a@example.com", old, "", false),
		e.account("b@example.com", old, "", false),
		e.account("c@example.com", old, "", false),
	}
	clk := &clock{t: now}
	s := &fakeSender{}
	l := e.loop(clk, s, weekly.Voice{})
	l.DailyCap = 2
	if n := e.tick(l); n != 2 {
		t.Fatalf("sent %d, want 2", n)
	}
	clk.set(now.Add(5 * time.Minute))
	if n := e.tick(l); n != 0 {
		t.Errorf("a later tick sent %d, want 0", n)
	}
	statuses := map[string]int{}
	for _, a := range accts {
		st, _, _ := e.row(a, "2026-12-07")
		statuses[st]++
	}
	if statuses["sent"] != 2 || statuses["skipped"] != 1 || s.count() != 2 {
		t.Errorf("statuses = %v, mails = %d; want 2 sent, 1 skipped", statuses, s.count())
	}
	// The cap is a UTC day's: tomorrow's skipped week stays skipped (never sent late), the next Monday sends all.
	clk.set(at("2026-12-21T09:00:00Z"))
	l.DailyCap = 0
	if n := e.tick(l); n != 3 {
		t.Errorf("no cap sent %d, want 3", n)
	}
}

func TestWeeklyOptOut(t *testing.T) {
	e := newEnv(t)
	old := now.Add(-30 * 24 * time.Hour)
	e.account("off@example.com", old, "", true)
	on := e.account("on@example.com", old, "", false)
	e.exec(`UPDATE app_user SET lifecycle_mail_off = true WHERE id = $1`, on.user)
	// Made on the other site, whose words the report does not have (ADR 0111).
	chill := e.account("chill@example.com", old, "", false)
	e.exec(`UPDATE app_user SET site = 'chill' WHERE id = $1`, chill.user)
	clk := &clock{t: now}
	s := &fakeSender{}
	l := e.loop(clk, s, weekly.Voice{})
	if n := e.tick(l); n != 1 {
		t.Fatalf("sent %d, want 1", n)
	}
	if len(s.to("off@example.com")) != 0 {
		t.Error("weekly_report_off got a report")
	}
	if len(s.to("chill@example.com")) != 0 {
		t.Error("an account of another site got todopia's report")
	}
	if len(s.to("on@example.com")) != 1 {
		t.Error("lifecycle_mail_off does not turn the report off")
	}
}

// Review Focus 4: an account deleted between the candidate query and its claim gets no mail and breaks nothing.
func TestWeeklyDeletedUser(t *testing.T) {
	e := newEnv(t)
	old := now.Add(-30 * 24 * time.Hour)
	firstAddr, secondAddr := "first@example.com", "second@example.com"
	first := e.account(firstAddr, old, "", false)
	second := e.account(secondAddr, old, "", false)
	if first.user.String() > second.user.String() {
		// Candidates of one sign-up time come by user id: the first one's send deletes the second one.
		first, second = second, first
		firstAddr, secondAddr = secondAddr, firstAddr
	}
	s := &fakeSender{}
	s.onSend = func(m mail.Message) {
		if m.To == firstAddr {
			// Account deletion (identity's order): the workspace's rows, the workspace, then the user.
			for _, table := range []string{"task", "list", "user_settings"} {
				e.exec(`DELETE FROM `+table+` WHERE workspace_id = $1`, second.ws)
			}
			e.exec(`DELETE FROM workspace WHERE id = $1`, second.ws)
			e.exec(`DELETE FROM app_user WHERE id = $1`, second.user)
		}
	}
	clk := &clock{t: now}
	l := e.loop(clk, s, weekly.Voice{})
	if n := e.tick(l); n != 1 {
		t.Fatalf("sent %d, want 1", n)
	}
	if len(s.to(secondAddr)) != 0 {
		t.Error("a deleted account got a report")
	}
	if status, _, _ := e.row(second, "2026-12-07"); status != "" {
		t.Errorf("deleted account's row = %q", status)
	}
	if n := e.tick(l); n != 0 {
		t.Errorf("the next tick sent %d, want 0", n)
	}
}

func TestWeeklyFirstReportWaitsThreeDays(t *testing.T) {
	e := newEnv(t)
	sunday := e.account("sunday@example.com", at("2026-12-13T10:00:00Z"), "", false)
	e.account("edge@example.com", at("2026-12-11T09:00:00Z"), "", false) // three days before Monday 09:00 UTC
	clk := &clock{t: now}
	s := &fakeSender{}
	l := e.loop(clk, s, weekly.Voice{})
	for ts := now; ts.Before(at("2026-12-14T12:00:00Z")); ts = ts.Add(5 * time.Minute) {
		clk.set(ts)
		e.tick(l)
	}
	if len(s.to("sunday@example.com")) != 0 {
		t.Error("a Sunday sign-up got a report the next day")
	}
	if len(s.to("edge@example.com")) != 1 {
		t.Error("an account exactly three days old gets its report")
	}
	if status, _, _ := e.row(sunday, "2026-12-07"); status != "" {
		t.Errorf("a too-young account's row = %q, want none", status)
	}
	clk.set(at("2026-12-21T09:00:00Z"))
	e.tick(l)
	if len(s.to("sunday@example.com")) != 1 {
		t.Error("the Sunday sign-up gets its first report a week later")
	}
}

func TestWeeklyRetriesFailedSend(t *testing.T) {
	e := newEnv(t)
	a := e.account("retry@example.com", now.Add(-30*24*time.Hour), "", false)
	clk := &clock{t: now}
	s := &fakeSender{fail: 1}
	l := e.loop(clk, s, weekly.Voice{})
	if n := e.tick(l); n != 0 {
		t.Fatalf("a failed send counted %d", n)
	}
	if status, attempts, _ := e.row(a, "2026-12-07"); status != "pending" || attempts != 1 {
		t.Fatalf("row after a failure = %s/%d", status, attempts)
	}
	clk.set(now.Add(time.Minute))
	if n := e.tick(l); n != 0 {
		t.Errorf("a retry under the lease sent %d", n)
	}
	clk.set(now.Add(5 * time.Minute))
	if n := e.tick(l); n != 1 {
		t.Fatalf("the retry after the lease sent %d, want 1", n)
	}
	if status, attempts, _ := e.row(a, "2026-12-07"); status != "sent" || attempts != 2 {
		t.Errorf("row = %s/%d; want sent after 2 attempts", status, attempts)
	}

	// Its sends spent, a week is dropped.
	b := e.account("down@example.com", now.Add(-30*24*time.Hour), "", false)
	s.fail = weekly.MaxAttempts
	for i := range weekly.MaxAttempts + 1 {
		clk.set(now.Add(time.Duration(10+5*i) * time.Minute))
		e.tick(l)
	}
	if status, attempts, _ := e.row(b, "2026-12-07"); status != "dropped" || attempts != weekly.MaxAttempts {
		t.Errorf("row = %s/%d; want dropped after %d attempts", status, attempts, weekly.MaxAttempts)
	}
	if len(s.to("down@example.com")) != 0 {
		t.Error("a dropped week was sent")
	}
}

// Ruling 8: a timed task planned next week falls on its start's day in the user's zone, not in the task's own zone.
func TestWeeklyNextWeekInUserZone(t *testing.T) {
	e := newEnv(t)
	a := e.account("next@example.com", now.Add(-30*24*time.Hour), "Europe/Chisinau", false)
	e.task(a, taskOpt{status: "done", completedAt: ptr(at("2026-12-09T10:00:00Z"))})
	utc := "UTC"
	// Monday 23:30 UTC is Tuesday 01:30 in Chisinau.
	e.task(a, taskOpt{status: "todo", kind: "timed", startAt: ptr(at("2026-12-14T23:30:00Z")), tz: &utc, updatedAt: now.Add(-48 * time.Hour)})
	clk := &clock{t: at("2026-12-14T07:00:00Z")}
	s := &fakeSender{}
	l := e.loop(clk, s, weekly.Voice{})
	if n := e.tick(l); n != 1 {
		t.Fatalf("sent %d, want 1", n)
	}
	if m := s.to("next@example.com")[0]; !strings.Contains(m.Text, "Next week: 1 task planned so far, on Tuesday.") {
		t.Errorf("text:\n%s", m.Text)
	}
}

func TestWeeklySendOne(t *testing.T) {
	e := newEnv(t)
	a := e.account("owner@example.com", now.Add(-30*24*time.Hour), "", false)
	young := e.account("young@example.com", now.Add(-time.Hour), "", false)
	clk := &clock{t: at("2026-12-16T15:00:00Z")} // a Wednesday afternoon: not due
	s := &fakeSender{}
	l := e.loop(clk, s, weekly.Voice{})
	l.DailyCap = 1
	e.report(young, "2026-11-30", false, at("2026-12-16T01:00:00Z")) // fills today's cap
	if err := l.SendOne(e.ctx, a.user); err != nil {
		t.Fatalf("SendOne: %v", err)
	}
	if len(s.to("owner@example.com")) != 1 {
		t.Fatal("SendOne sent nothing")
	}
	if status, _, _ := e.row(a, "2026-12-07"); status != "sent" {
		t.Errorf("row = %q", status)
	}
	if err := l.SendOne(e.ctx, a.user); err == nil {
		t.Error("a second SendOne for the same week sent again")
	}
	if err := l.SendOne(e.ctx, uuid.New()); err == nil {
		t.Error("SendOne of an unknown user is an error")
	}
	if s.count() != 1 {
		t.Errorf("mails = %d, want 1", s.count())
	}
}

// A failing provider is not hammered: a failed send is paced like a sent one (Resend's rate is shared with the codes).
func TestWeeklyPacesFailedSends(t *testing.T) {
	e := newEnv(t)
	old := now.Add(-30 * 24 * time.Hour)
	for _, addr := range []string{"p1@example.com", "p2@example.com", "p3@example.com"} {
		e.account(addr, old, "", false)
	}
	clk := &clock{t: now}
	s := &fakeSender{fail: 3}
	l := e.loop(clk, s, weekly.Voice{})
	l.Pace = 40 * time.Millisecond
	started := time.Now()
	if n := e.tick(l); n != 0 {
		t.Fatalf("sent %d, want 0", n)
	}
	if took := time.Since(started); took < 2*l.Pace {
		t.Errorf("three failed sends took %v, want at least two paces (%v)", took, 2*l.Pace)
	}
}

// Review Focus 4, the other half: an account deleted after its week was claimed and before the send gets no mail.
func TestWeeklyDeletedAfterClaim(t *testing.T) {
	e := newEnv(t)
	a := e.account("claimed@example.com", now.Add(-30*24*time.Hour), "", false)
	// Account deletion (identity's order) right after the claim's insert, in its statement: the claim succeeds and
	// the row is gone by the time the numbers are read.
	e.exec(`CREATE FUNCTION test_delete_account() RETURNS trigger LANGUAGE plpgsql AS $$
		BEGIN
			DELETE FROM task WHERE workspace_id IN (SELECT id FROM workspace WHERE owner_id = NEW.user_id);
			DELETE FROM list WHERE workspace_id IN (SELECT id FROM workspace WHERE owner_id = NEW.user_id);
			DELETE FROM user_settings WHERE user_id = NEW.user_id;
			DELETE FROM workspace WHERE owner_id = NEW.user_id;
			DELETE FROM app_user WHERE id = NEW.user_id;
			RETURN NULL;
		END $$`)
	e.exec(`CREATE TRIGGER zz_delete_account AFTER INSERT ON weekly_report FOR EACH ROW EXECUTE FUNCTION test_delete_account()`)
	clk := &clock{t: now}
	s := &fakeSender{}
	l := e.loop(clk, s, weekly.Voice{})
	if n := e.tick(l); n != 0 {
		t.Fatalf("sent %d, want 0", n)
	}
	if len(s.to("claimed@example.com")) != 0 {
		t.Error("an account deleted after its claim got a report")
	}
	if status, _, _ := e.row(a, "2026-12-07"); status != "" {
		t.Errorf("row = %q, want none", status)
	}
}

// Ruling 11: one user's numbers failing after the claim neither stops the others' reports nor retries forever.
func TestWeeklyStatsFailureIsolated(t *testing.T) {
	e := newEnv(t)
	old := now.Add(-30 * 24 * time.Hour)
	first := e.account("broken@example.com", old, "", false)
	second := e.account("fine@example.com", old, "", false)
	broken, fine := first, second
	if broken.user.String() > fine.user.String() {
		// Candidates come by user id: the broken one goes first.
		e.exec(`UPDATE app_user SET email = 'swap@example.com' WHERE id = $1`, first.user)
		e.exec(`UPDATE app_user SET email = 'broken@example.com' WHERE id = $1`, second.user)
		e.exec(`UPDATE app_user SET email = 'fine@example.com' WHERE id = $1`, first.user)
		broken, fine = second, first
	}
	clk := &clock{t: now}
	s := &fakeSender{}
	l := e.loop(clk, s, weekly.Voice{})
	weekly.FailStats(l, broken.user)
	if n := e.tick(l); n != 1 {
		t.Fatalf("sent %d, want 1 (the other user's)", n)
	}
	if len(s.to("fine@example.com")) != 1 || len(s.to("broken@example.com")) != 0 {
		t.Fatalf("mails: fine %d, broken %d", len(s.to("fine@example.com")), len(s.to("broken@example.com")))
	}
	for i := 1; i < weekly.MaxAttempts; i++ {
		clk.set(now.Add(time.Duration(5*i) * time.Minute))
		e.tick(l)
	}
	if status, attempts, _ := e.row(broken, "2026-12-07"); status != "dropped" || attempts != weekly.MaxAttempts {
		t.Errorf("broken row = %s/%d; want dropped after %d attempts", status, attempts, weekly.MaxAttempts)
	}
	if status, _, _ := e.row(fine, "2026-12-07"); status != "sent" {
		t.Errorf("fine row = %q", status)
	}
}

// No two retention mails within 24 hours: a user who got a lifecycle mail (any but the trial notices) less than
// RetentionGap ago is held for the tick — no row written — and gets the week once the day has passed inside the
// window; held past 12:00, the week is not sent at all.
func TestWeeklyWaitsAfterRetentionMail(t *testing.T) {
	e := newEnv(t)
	old := now.Add(-30 * 24 * time.Hour)
	held := e.account("held@example.com", old, "", false)
	trial := e.account("trial@example.com", old, "", false)
	late := e.account("late@example.com", old, "", false)
	sent := func(a acct, kind string, at time.Time) {
		e.exec(`INSERT INTO lifecycle_mail (user_id, kind, status, attempts, due_at, sent_at) VALUES ($1, $2, 'sent', 1, $3, $3)`, a.user, kind, at)
	}
	sent(held, "quiet_day3", at("2026-12-13T10:00:00Z"))    // 23 h before Monday 09:00 UTC
	sent(trial, "trial_ending", at("2026-12-14T08:00:00Z")) // an account notice: never holds the report
	sent(late, "personal_hello", at("2026-12-14T08:30:00Z"))
	e.exec(`INSERT INTO lifecycle_mail (user_id, kind, status, attempts, due_at) VALUES ($1, 'activation_day1', 'dropped', 0, $2)`,
		trial.user, at("2026-12-14T08:50:00Z")) // a dropped mail was never sent: it holds nothing
	clk := &clock{t: now}
	s := &fakeSender{}
	l := e.loop(clk, s, weekly.Voice{})
	var logs bytes.Buffer
	l.Log = slog.New(slog.NewTextHandler(&logs, nil))
	if n := e.tick(l); n != 1 || len(s.to("trial@example.com")) != 1 {
		t.Fatalf("09:00: sent %d (trial %d), want only the trial notice's user", n, len(s.to("trial@example.com")))
	}
	for _, a := range []acct{held, late} {
		if status, _, _ := e.row(a, "2026-12-07"); status != "" {
			t.Errorf("a held user's row = %q, want none", status)
		}
	}
	for ts := now.Add(5 * time.Minute); ts.Before(at("2026-12-14T12:00:00Z")); ts = ts.Add(5 * time.Minute) {
		clk.set(ts)
		e.tick(l)
		if len(s.to("held@example.com")) == 1 && ts.Before(at("2026-12-14T10:00:00Z")) {
			t.Fatalf("held got its report at %v, within 24 h of its nudge", ts)
		}
	}
	if len(s.to("held@example.com")) != 1 {
		t.Error("held never got its report once the day had passed")
	}
	if len(s.to("late@example.com")) != 0 {
		t.Error("late got a report within 24 h of its hello")
	}
	if status, _, _ := e.row(late, "2026-12-07"); status != "" {
		t.Errorf("late's row = %q, want none (the week simply not sent)", status)
	}
	// The window's last tick logs the week left unsent, once, by user id and never by address.
	if n := strings.Count(logs.String(), "not sent this week"); n != 1 || !strings.Contains(logs.String(), late.user.String()) ||
		strings.Contains(logs.String(), "@example.com") {
		t.Errorf("logs (%d lines naming the unsent week):\n%s", n, logs.String())
	}
}
