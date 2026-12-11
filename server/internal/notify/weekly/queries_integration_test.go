//go:build integration

package weekly_test

import (
	"context"
	"os"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/jackc/pgx/v5/pgxpool"

	"todopia/server/internal/platform/db/dbtest"
	"todopia/server/internal/platform/db/q"
)

func TestMain(m *testing.M) { os.Exit(dbtest.Main(m)) }

var now = time.Date(2026, 12, 14, 9, 0, 0, 0, time.UTC)

type env struct {
	t    *testing.T
	ctx  context.Context
	pool *pgxpool.Pool
	q    *q.Queries
}

func newEnv(t *testing.T) *env {
	t.Helper()
	pool := dbtest.Pool(t)
	return &env{t: t, ctx: context.Background(), pool: pool, q: q.New(pool)}
}

func (e *env) exec(sql string, args ...any) {
	e.t.Helper()
	if _, err := e.pool.Exec(e.ctx, sql, args...); err != nil {
		e.t.Fatal(err)
	}
}

type acct struct{ user, ws, list uuid.UUID }

// account creates a user created at `created`, its workspace, its Inbox and its settings (tz, off).
func (e *env) account(email string, created time.Time, tz string, off bool) acct {
	e.t.Helper()
	a := acct{uuid.New(), uuid.New(), uuid.New()}
	e.exec(`INSERT INTO app_user (id, email, created_at) VALUES ($1, $2, $3)`, a.user, email, created)
	e.exec(`INSERT INTO workspace (id, name, kind, owner_id) VALUES ($1, 'w', 'personal', $2)`, a.ws, a.user)
	e.exec(`INSERT INTO list (id, workspace_id, name, color, sort_key, kind) VALUES ($1, $2, 'Inbox', 'blue', 'a', 'inbox')`, a.list, a.ws)
	e.exec(`INSERT INTO user_settings (id, workspace_id, user_id, timezone, weekly_report_off) VALUES ($1, $2, $3, $4, $5)`,
		uuid.New(), a.ws, a.user, tz, off)
	return a
}

type taskOpt struct {
	title       string // "t" when empty
	status      string
	completedAt *time.Time
	trashed     bool
	kind        string
	startAt     *time.Time
	startDate   *string
	tz          *string
	updatedAt   time.Time
}

func (e *env) task(a acct, o taskOpt) {
	e.t.Helper()
	if o.kind == "" {
		o.kind = "none"
	}
	if o.title == "" {
		o.title = "t"
	}
	if o.updatedAt.IsZero() {
		o.updatedAt = now
	}
	var deleted *time.Time
	if o.trashed {
		deleted = &now
	}
	var endAt *time.Time
	var endDate *string
	if o.startAt != nil {
		x := o.startAt.Add(time.Hour)
		endAt = &x
	}
	if o.startDate != nil {
		endDate = o.startDate
	}
	e.exec(`INSERT INTO task (id, workspace_id, list_id, title, status, sort_key, completed_at, schedule_kind, start_at, end_at, start_date, end_date, tz, updated_at, deleted_at)
		VALUES ($1, $2, $3, $14, $4, 'a', $5, $6, $7, $8, $9::date, $10::date, $11, $12, $13)`,
		uuid.New(), a.ws, a.list, o.status, o.completedAt, o.kind, o.startAt, endAt, o.startDate, endDate, o.tz, o.updatedAt, deleted, o.title)
}

func (e *env) report(a acct, week string, quiet bool, sent time.Time) {
	e.t.Helper()
	e.exec(`INSERT INTO weekly_report (user_id, week_start, status, quiet, attempts, sent_at) VALUES ($1, $2::date, 'sent', $3, 1, $4)`,
		a.user, week, quiet, sent)
}

func ts(t time.Time) pgtype.Timestamptz { return pgtype.Timestamptz{Time: t, Valid: true} }
func pgUUID(u uuid.UUID) pgtype.UUID    { return pgtype.UUID{Bytes: u, Valid: true} }
func date(t *testing.T, s string) pgtype.Date {
	t.Helper()
	d, err := time.Parse("2006-01-02", s)
	if err != nil {
		t.Fatal(err)
	}
	return pgtype.Date{Time: d, Valid: true}
}

func (e *env) candidate(a acct) (q.WeeklyCandidatesRow, bool) {
	e.t.Helper()
	rows, err := e.q.WeeklyCandidates(e.ctx, ts(now))
	if err != nil {
		e.t.Fatal(err)
	}
	for _, r := range rows {
		if r.UserID.Bytes == a.user {
			return r, true
		}
	}
	return q.WeeklyCandidatesRow{}, false
}

func TestQueriesCandidatesFilters(t *testing.T) {
	e := newEnv(t)
	old := now.Add(-10 * 24 * time.Hour)
	ok := e.account("ok@example.com", old, "Europe/Berlin", false)
	off := e.account("off@example.com", old, "", true)
	young := e.account("young@example.com", now.Add(-2*24*time.Hour), "", false)
	edge := e.account("edge@example.com", now.Add(-3*24*time.Hour), "", false)

	if _, found := e.candidate(ok); !found {
		t.Error("an opted-in old account is a candidate")
	}
	if _, found := e.candidate(off); found {
		t.Error("weekly_report_off is not a candidate")
	}
	if _, found := e.candidate(young); found {
		t.Error("a 2-day-old account is not a candidate")
	}
	if _, found := e.candidate(edge); !found {
		t.Error("exactly 3 days old is a candidate")
	}
	r, _ := e.candidate(ok)
	if r.Email != "ok@example.com" || r.SettingsTz != "Europe/Berlin" || r.WorkspaceID.Bytes != ok.ws {
		t.Errorf("row = %+v", r)
	}
}

func TestQueriesCandidatesFacts(t *testing.T) {
	e := newEnv(t)
	a := e.account("a@example.com", now.Add(-60*24*time.Hour), "", false)
	r, _ := e.candidate(a)
	if r.LastTimedTz != "" || r.LastThreeQuiet || r.LastQuietWeekStart.Valid || r.LastCompletedAt.Valid {
		t.Errorf("a fresh account has no facts: %+v", r)
	}

	tokyo, paris := "Asia/Tokyo", "Europe/Paris"
	older, newer := now.Add(-5*time.Hour), now.Add(-time.Hour)
	e.task(a, taskOpt{status: "todo", kind: "timed", startAt: &older, tz: &tokyo, updatedAt: older})
	e.task(a, taskOpt{status: "todo", kind: "timed", startAt: &newer, tz: &paris, updatedAt: newer})
	trashedTz := "America/Lima"
	e.task(a, taskOpt{status: "todo", kind: "timed", startAt: &newer, tz: &trashedTz, updatedAt: now, trashed: true})
	c1, c2 := now.Add(-48*time.Hour), now.Add(-24*time.Hour)
	e.task(a, taskOpt{status: "done", completedAt: &c1})
	e.task(a, taskOpt{status: "done", completedAt: &c2})
	c3 := now.Add(-time.Hour)
	e.task(a, taskOpt{status: "done", completedAt: &c3, trashed: true})
	e.task(a, taskOpt{status: "wont_do", completedAt: &c3})
	r, _ = e.candidate(a)
	if r.LastTimedTz != paris {
		t.Errorf("last_timed_tz = %q, want the newest live timed task's", r.LastTimedTz)
	}
	if !r.LastCompletedAt.Valid || !r.LastCompletedAt.Time.Equal(c2) {
		t.Errorf("last_completed_at = %v, want %v (live done only)", r.LastCompletedAt, c2)
	}
}

func TestQueriesLastThreeQuiet(t *testing.T) {
	e := newEnv(t)
	a := e.account("a@example.com", now.Add(-90*24*time.Hour), "", false)
	d := func(n int) time.Time { return now.Add(time.Duration(-n) * 7 * 24 * time.Hour) }

	e.report(a, "2026-11-09", true, d(5))
	e.report(a, "2026-11-16", true, d(4))
	if r, _ := e.candidate(a); r.LastThreeQuiet {
		t.Error("two quiet rows are not three")
	}
	e.report(a, "2026-11-23", true, d(3))
	r, _ := e.candidate(a)
	if !r.LastThreeQuiet {
		t.Error("three quiet sent rows")
	}
	if want := date(t, "2026-11-23"); r.LastQuietWeekStart != want {
		t.Errorf("last_quiet_week_start = %v, want %v", r.LastQuietWeekStart, want)
	}
	// A pending or skipped newer row does not count; a non-quiet sent one newest breaks the run.
	e.exec(`INSERT INTO weekly_report (user_id, week_start, status, attempts) VALUES ($1, '2026-11-30', 'skipped', 0)`, a.user)
	if r, _ := e.candidate(a); !r.LastThreeQuiet {
		t.Error("a skipped row is not a sent row")
	}
	e.report(a, "2026-12-07", false, d(1))
	r, _ = e.candidate(a)
	if r.LastThreeQuiet {
		t.Error("a non-quiet newest sent row ends the run")
	}
}

func TestQueriesDoneExcludesTrashedAndTodo(t *testing.T) {
	e := newEnv(t)
	a := e.account("a@example.com", now.Add(-30*24*time.Hour), "", false)
	from, to := now.Add(-7*24*time.Hour), now
	in1, in2, out := now.Add(-3*24*time.Hour), now.Add(-24*time.Hour), now.Add(-9*24*time.Hour)
	e.task(a, taskOpt{status: "done", completedAt: &in2, title: "Later"}) // inserted first: the rows follow completed_at
	e.task(a, taskOpt{status: "done", completedAt: &in1, title: "Earlier"})
	e.task(a, taskOpt{status: "done", completedAt: &in2, trashed: true})
	e.task(a, taskOpt{status: "todo"})
	e.task(a, taskOpt{status: "done", completedAt: &out})

	rows, err := e.q.WeeklyDone(e.ctx, q.WeeklyDoneParams{WorkspaceID: pgUUID(a.ws), FromAt: ts(from), ToAt: ts(to)})
	if err != nil {
		t.Fatal(err)
	}
	if len(rows) != 2 || !rows[0].CompletedAt.Time.Equal(in1) || rows[0].Title != "Earlier" || rows[0].Color != "blue" ||
		rows[0].Name != "Inbox" || rows[1].Title != "Later" {
		t.Fatalf("rows = %+v", rows)
	}
	all, err := e.q.WeeklyDoneDates(e.ctx, pgUUID(a.ws))
	if err != nil {
		t.Fatal(err)
	}
	if len(all) != 3 {
		t.Errorf("all done dates = %d, want 3 (live done, any week)", len(all))
	}
}

func TestQueriesPlanned(t *testing.T) {
	e := newEnv(t)
	a := e.account("a@example.com", now.Add(-30*24*time.Hour), "", false)
	utc := "UTC"
	in := time.Date(2026, 12, 16, 10, 0, 0, 0, time.UTC)
	before := time.Date(2026, 12, 13, 10, 0, 0, 0, time.UTC)
	day, dayOut := "2026-12-17", "2026-12-21"
	e.task(a, taskOpt{status: "todo", kind: "timed", startAt: &in, tz: &utc})
	e.task(a, taskOpt{status: "todo", kind: "timed", startAt: &before, tz: &utc})
	e.task(a, taskOpt{status: "todo", kind: "timed", startAt: &in, tz: &utc, trashed: true})
	e.task(a, taskOpt{status: "done", kind: "timed", startAt: &in, tz: &utc})
	e.task(a, taskOpt{status: "todo", kind: "all_day", startDate: &day})
	e.task(a, taskOpt{status: "todo", kind: "all_day", startDate: &dayOut})
	e.task(a, taskOpt{status: "backlog"})

	rows, err := e.q.WeeklyPlanned(e.ctx, q.WeeklyPlannedParams{WorkspaceID: pgUUID(a.ws),
		FromAt: ts(time.Date(2026, 12, 14, 0, 0, 0, 0, time.UTC)), ToAt: ts(time.Date(2026, 12, 21, 0, 0, 0, 0, time.UTC)),
		FromDate: date(t, "2026-12-14"), ToDate: date(t, "2026-12-21")})
	if err != nil {
		t.Fatal(err)
	}
	if len(rows) != 2 || rows[0].ScheduleKind != "timed" || rows[0].Tz.String != "UTC" || rows[1].ScheduleKind != "all_day" ||
		rows[1].StartDate.Time.Format("2006-01-02") != day {
		t.Fatalf("rows = %+v", rows)
	}
}

func TestQueriesClaimLifecycle(t *testing.T) {
	e := newEnv(t)
	a := e.account("a@example.com", now.Add(-30*24*time.Hour), "", false)
	week := date(t, "2026-12-07")
	claim := func(seen int32, at time.Time) int64 {
		n, err := e.q.ClaimWeeklyReport(e.ctx, q.ClaimWeeklyReportParams{UserID: pgUUID(a.user), WeekStart: week,
			ClaimedUntil: ts(at.Add(time.Minute)), SeenAttempts: seen, Now: ts(at)})
		if err != nil {
			t.Fatal(err)
		}
		return n
	}
	if n := claim(0, now); n != 1 {
		t.Fatalf("first claim = %d rows", n)
	}
	if n := claim(0, now); n != 0 {
		t.Errorf("second claim = %d rows, want 0", n)
	}
	if n := claim(1, now.Add(10*time.Second)); n != 0 {
		t.Errorf("claim under a live lease = %d rows, want 0", n)
	}
	if n := claim(1, now.Add(2*time.Minute)); n != 1 {
		t.Errorf("retry after the lease = %d rows, want 1", n)
	}
	if n := claim(1, now.Add(5*time.Minute)); n != 0 {
		t.Errorf("a stale attempts count claims nothing, got %d", n)
	}

	if err := e.q.MarkWeeklyReportSent(e.ctx, q.MarkWeeklyReportSentParams{UserID: pgUUID(a.user), WeekStart: week, SentAt: ts(now), Quiet: true}); err != nil {
		t.Fatal(err)
	}
	if n := claim(2, now.Add(time.Hour)); n != 0 {
		t.Errorf("a sent row claims nothing, got %d", n)
	}
	if err := e.q.CloseWeeklyReport(e.ctx, q.CloseWeeklyReportParams{UserID: pgUUID(a.user), WeekStart: week, Status: "dropped"}); err != nil {
		t.Fatal(err)
	}
	var status string
	var quiet bool
	if err := e.pool.QueryRow(e.ctx, `SELECT status, quiet FROM weekly_report WHERE user_id = $1`, a.user).Scan(&status, &quiet); err != nil {
		t.Fatal(err)
	}
	if status != "sent" || !quiet {
		t.Errorf("a sent row stays sent: %s quiet=%v", status, quiet)
	}

	n, err := e.q.CountWeeklySentSince(e.ctx, ts(now.Add(-time.Hour)))
	if err != nil || n != 1 {
		t.Errorf("sent since = %d, %v", n, err)
	}
	if n, _ := e.q.CountWeeklySentSince(e.ctx, ts(now.Add(time.Hour))); n != 0 {
		t.Errorf("sent since later = %d", n)
	}

	// Close of a never-claimed week inserts a closed row; closing a pending row closes it.
	w2 := date(t, "2026-12-14")
	if err := e.q.CloseWeeklyReport(e.ctx, q.CloseWeeklyReportParams{UserID: pgUUID(a.user), WeekStart: w2, Status: "skipped"}); err != nil {
		t.Fatal(err)
	}
	if err := e.pool.QueryRow(e.ctx, `SELECT status FROM weekly_report WHERE user_id = $1 AND week_start = '2026-12-14'`, a.user).Scan(&status); err != nil || status != "skipped" {
		t.Errorf("closed row = %q, %v", status, err)
	}
}

// The newest accounts come first (M1): over the day's cap, trial users — the ones who may still convert — get theirs.
func TestQueriesCandidatesNewestFirst(t *testing.T) {
	e := newEnv(t)
	oldest := e.account("oldest@example.com", now.Add(-400*24*time.Hour), "", false)
	newest := e.account("newest@example.com", now.Add(-4*24*time.Hour), "", false)
	middle := e.account("middle@example.com", now.Add(-20*24*time.Hour), "", false)
	rows, err := e.q.WeeklyCandidates(e.ctx, ts(now))
	if err != nil {
		t.Fatal(err)
	}
	var got []uuid.UUID
	for _, r := range rows {
		got = append(got, r.UserID.Bytes)
	}
	if len(got) != 3 || got[0] != newest.user || got[1] != middle.user || got[2] != oldest.user {
		t.Errorf("order = %v, want newest %v, middle %v, oldest %v", got, newest.user, middle.user, oldest.user)
	}
}
