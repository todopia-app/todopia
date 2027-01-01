//go:build integration

package syncer_test

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgtype"
	"google.golang.org/protobuf/types/known/fieldmaskpb"

	"todopia/server/internal/calendars/syncer"
	"todopia/server/internal/planner"
	"todopia/server/internal/platform/db/q"
	pb "todopia/server/internal/platform/pb/todopia/sync/v1"
)

func (e *env) loop(public string) *syncer.Loop {
	return &syncer.Loop{S: e.s, Public: public}
}

type job struct {
	kind  string
	due   time.Time
	tries int
}

func (e *env) jobs(target uuid.UUID) map[string]job {
	e.t.Helper()
	rows, err := e.pool.Query(e.ctx, `SELECT kind, due_at, attempts FROM calendar_job WHERE target_id = $1`, pgu(target))
	if err != nil {
		e.t.Fatal(err)
	}
	defer rows.Close()
	out := map[string]job{}
	for rows.Next() {
		var j job
		if err := rows.Scan(&j.kind, &j.due, &j.tries); err != nil {
			e.t.Fatal(err)
		}
		out[j.kind] = j
	}
	return out
}

func (e *env) dueNow(target uuid.UUID, kind string) {
	e.t.Helper()
	acc := e.acc
	if _, err := e.pool.Exec(e.ctx, `INSERT INTO calendar_job (target_id, kind, workspace_id, account_id, due_at) VALUES ($1, $2, $3, $4, $5)
		ON CONFLICT (target_id, kind) DO UPDATE SET due_at = EXCLUDED.due_at`, pgu(target), kind, pgu(e.ws), pgu(acc), e.clock); err != nil {
		e.t.Fatal(err)
	}
}

func (e *env) pass(l *syncer.Loop) int {
	e.t.Helper()
	n, err := l.Pass(e.ctx)
	if err != nil {
		e.t.Fatal(err)
	}
	return n
}

func (e *env) eventFetches() int {
	n := 0
	for _, r := range e.g.Requests() {
		if strings.HasSuffix(r, "/events") {
			n++
		}
	}
	return n
}

// clientSets applies a calendar UPDATE as the person (a device's switch).
func (e *env) clientSets(cal q.ExternalCalendar, m *pb.ExternalCalendar, paths ...string) {
	e.t.Helper()
	res, err := e.eng.Apply(e.ctx, e.ws, e.user, []*pb.Mutation{{ClientMutId: uuid.NewString(), Entity: pb.EntityKind_ENTITY_KIND_EXTERNAL_CALENDAR,
		Id: uuid.UUID(cal.ID.Bytes).String(), Op: pb.Op_OP_UPDATE, Mask: &fieldmaskpb.FieldMask{Paths: paths},
		Patch: &pb.Mutation_ExternalCalendar{ExternalCalendar: m}}})
	if err != nil || res[0].GetAck() == nil {
		e.t.Fatalf("client update: %v %v", res, err)
	}
}

func TestLoopRunsDueJobs(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	e.google()
	l := e.loop("")
	e.dueNow(e.acc, "list")
	if n := e.pass(l); n != 2 { // the list, then (claimed again within the pass) the new calendar's events
		t.Fatalf("ran %d jobs", n)
	}
	p := e.calendars()["Meetings"]
	if p.LoadState != "loaded" || len(e.events(p)) != 11 {
		t.Fatalf("load state %s, %d events", p.LoadState, len(e.events(p)))
	}
	j := e.jobs(e.acc)
	if d := j["list"].due.Sub(e.clock); d != 15*time.Minute {
		t.Fatalf("next list sync in %v, want 15m without a channel", d)
	}
	if r := j["roll"]; !r.due.After(e.clock) {
		t.Fatalf("roll job = %+v", r)
	}
	l.Poll = time.Minute
	e.dueNow(e.acc, "list")
	e.pass(l)
	if d := e.jobs(e.acc)["list"].due.Sub(e.clock); d != time.Minute {
		t.Fatalf("dev poll: next in %v", d)
	}
}

func TestWebhookBurstFetchesOnce(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	e.google()
	l := e.loop("https://todopia.test")
	e.dueNow(e.acc, "list")
	e.pass(l)
	var ch string
	var token string
	for _, w := range e.g.Watches() {
		if w.Calendar == "primary" {
			ch, token = w.ID, w.Token
		}
	}
	if ch == "" {
		t.Fatalf("no channel for primary: %+v", e.g.Watches())
	}
	if d := e.jobs(uuid.UUID(e.calendars()["Meetings"].ID.Bytes))["events"].due.Sub(e.clock); d != 2*time.Hour {
		t.Fatalf("with a channel the safety poll is in %v, want 2h", d)
	}
	before := e.eventFetches()
	for range 10 {
		if !l.Webhook(e.ctx, uuid.MustParse(ch), token, "exists") {
			t.Fatal("the channel's webhook was not matched")
		}
	}
	e.pass(l)
	if got := e.eventFetches() - before; got != 1 {
		t.Fatalf("%d fetches for a burst of 10 webhooks", got)
	}
	// Google's first "sync" message triggers nothing.
	if !l.Webhook(e.ctx, uuid.MustParse(ch), token, "sync") {
		t.Fatal("sync message not matched")
	}
	if n := e.pass(l); n != 0 {
		t.Fatalf("a sync message ran %d jobs", n)
	}
}

func TestWebhookBadToken(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	e.google()
	l := e.loop("https://todopia.test")
	e.dueNow(e.acc, "list")
	e.pass(l)
	w := e.g.Watches()[0]
	if l.Webhook(e.ctx, uuid.MustParse(w.ID), "wrong", "exists") || l.Webhook(e.ctx, uuid.New(), w.Token, "exists") {
		t.Fatal("a bad token or an unknown channel matched")
	}
	if n := e.pass(l); n != 0 {
		t.Fatalf("ran %d jobs", n)
	}
}

func TestTwoLoopsNeverShareAJob(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	e.google()
	e.load()
	p := e.calendars()["Meetings"]
	e.dueNow(uuid.UUID(p.ID.Bytes), "events")
	before := e.eventFetches()
	var wg sync.WaitGroup
	for range 4 {
		wg.Add(1)
		go func() { defer wg.Done(); _, _ = e.loop("").Pass(e.ctx) }()
	}
	wg.Wait()
	if got := e.eventFetches() - before; got != 1 {
		t.Fatalf("%d fetches of one due job", got)
	}
}

func TestBackoffAndUnreachable(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	e.google()
	e.load()
	l := e.loop("")
	p := e.calendars()["Meetings"]
	e.dueNow(uuid.UUID(p.ID.Bytes), "events")
	e.g.Fail("/events", http.StatusServiceUnavailable, "", 100)
	e.pass(l)
	j := e.jobs(uuid.UUID(p.ID.Bytes))["events"]
	if d := j.due.Sub(e.clock); j.tries != 1 || d < 30*time.Second || d > 90*time.Second {
		t.Fatalf("after one failure: %+v (in %v)", j, d)
	}
	for range 10 {
		e.clock = e.clock.Add(2 * time.Hour)
		e.dueNow(uuid.UUID(p.ID.Bytes), "events")
		_, _ = l.Pass(e.ctx)
	}
	if j := e.jobs(uuid.UUID(p.ID.Bytes))["events"]; j.due.Sub(e.clock) > 90*time.Minute {
		t.Fatalf("the backoff passed an hour and a half: %v", j.due.Sub(e.clock))
	}
	if err := l.Maintain(e.ctx); err != nil {
		t.Fatal(err)
	}
	if a, _ := e.qs.GetCalendarAccount(e.ctx, pgu(e.acc)); a.State != "unreachable" {
		t.Fatalf("state after 20 h of failures = %s", a.State)
	}
	e.g.ClearFailures()
	e.dueNow(uuid.UUID(p.ID.Bytes), "events")
	e.pass(l)
	if a, _ := e.qs.GetCalendarAccount(e.ctx, pgu(e.acc)); a.State != "ok" {
		t.Fatalf("state after a success = %s", a.State)
	}
}

func TestHiddenDropAfter30Days(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	e.google()
	p := e.load()
	e.clientSets(p, &pb.ExternalCalendar{Hidden: true}, "hidden")
	l := e.loop("")
	e.clock = e.clock.Add(29 * 24 * time.Hour)
	if err := l.Maintain(e.ctx); err != nil {
		t.Fatal(err)
	}
	if c := e.calendars()["Meetings"]; c.LoadState != "loaded" || len(e.events(c)) == 0 {
		t.Fatal("dropped before 30 days")
	}
	e.clock = e.clock.Add(2 * 24 * time.Hour)
	if err := l.Maintain(e.ctx); err != nil {
		t.Fatal(err)
	}
	c := e.calendars()["Meetings"]
	if c.LoadState != "off" || len(e.events(c)) != 0 || !c.Hidden {
		t.Fatalf("after 31 days: %s, %d events", c.LoadState, len(e.events(c)))
	}
	if _, ok := e.jobs(uuid.UUID(c.ID.Bytes))["events"]; ok {
		t.Fatal("the events job stayed")
	}
	if src, _ := e.qs.GetExternalCalendarSource(e.ctx, c.ID); src.EventsSyncToken.Valid {
		t.Fatal("the sync token stayed")
	}
	if rows, _ := e.qs.SourceEventsOfCalendar(e.ctx, c.ID); len(rows) != 0 {
		t.Fatal("the source events stayed")
	}
}

func TestShowingOffCalendarLoads(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	e.google()
	e.load()
	team := e.calendars()["Team OOO"]
	if team.LoadState != "off" {
		t.Fatalf("team = %s", team.LoadState)
	}
	e.clientSets(team, &pb.ExternalCalendar{Hidden: false}, "hidden")
	if _, ok := e.jobs(uuid.UUID(team.ID.Bytes))["events"]; !ok {
		t.Fatal("showing an off calendar made no job")
	}
	e.pass(e.loop(""))
	team = e.calendars()["Team OOO"]
	if team.LoadState != "loaded" || len(e.events(team)) != 1 {
		t.Fatalf("team = %s, %d events", team.LoadState, len(e.events(team)))
	}
}

func TestStaleDropAfter7Days(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	e.google()
	p := e.load()
	e.g.RevokeGrant("rt-1")
	l := e.loop("")
	e.dueNow(e.acc, "list")
	e.pass(l)
	if a, _ := e.qs.GetCalendarAccount(e.ctx, pgu(e.acc)); a.State != "reconnect" {
		t.Fatalf("state = %s", a.State)
	}
	e.clock = e.clock.Add(6 * 24 * time.Hour)
	_ = l.Maintain(e.ctx)
	if len(e.events(p)) == 0 {
		t.Fatal("events dropped before 7 days")
	}
	e.clock = e.clock.Add(2 * 24 * time.Hour)
	if err := l.Maintain(e.ctx); err != nil {
		t.Fatal(err)
	}
	if n := len(e.events(p)); n != 0 {
		t.Fatalf("events after 8 days = %d", n)
	}
	if _, ok := e.calendars()["Meetings"]; !ok {
		t.Fatal("the calendars must stay for a reconnect")
	}
	// The dropped meetings leave the change log too (spec §8): their earlier changes carry no row.
	var kept int
	if err := e.pool.QueryRow(e.ctx, `SELECT count(*) FROM changes WHERE workspace_id = $1 AND entity = 9 AND row IS NOT NULL`, pgu(e.ws)).Scan(&kept); err != nil || kept != 0 {
		t.Fatalf("event change rows with content after the drop = %d (%v)", kept, err)
	}
}

func TestChannelsMadeRenewedStopped(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	e.google()
	l := e.loop("https://todopia.test")
	e.dueNow(e.acc, "list")
	e.pass(l)
	w := e.g.Watches()
	if len(w) != 2 || !strings.HasPrefix(w[0].Address, "https://todopia.test/api/calendars/google/notify") {
		t.Fatalf("watches = %+v", w)
	}
	// Six and a half days later the channels expire within a day: the next syncs renew them.
	e.clock = e.clock.Add(6*24*time.Hour + 12*time.Hour)
	e.dueNow(e.acc, "list")
	e.dueNow(uuid.UUID(e.calendars()["Meetings"].ID.Bytes), "events")
	e.pass(l)
	if n := len(e.g.Watches()); n != 4 {
		t.Fatalf("watches after renewal = %d, want 4", n)
	}
	if n := len(e.g.Stopped()); n != 2 {
		t.Fatalf("stopped = %d, want the two old channels", n)
	}
	// Without a public origin no channel is made.
	e2 := newEnv(t)
	e2.google()
	e2.dueNow(e2.acc, "list")
	e2.pass(e2.loop(""))
	if n := len(e2.g.Watches()); n != 0 {
		t.Fatalf("watches without a public origin = %d", n)
	}
}

func TestRevocationOutboxDrains(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	acc := uuid.New()
	sealed, keyID, _ := e.box.Seal([]byte("rt-9"), acc[:])
	e.g.IssueRefresh("rt-9")
	// Due on the test's clock (the column's default is the database's now, a real time).
	if _, err := e.pool.Exec(e.ctx, `INSERT INTO calendar_revocation (account_id, provider, refresh_token, token_key_id, not_before) VALUES ($1, 'google', $2, $3, $4)`,
		pgu(acc), sealed, keyID, e.clock); err != nil {
		t.Fatal(err)
	}
	l := e.loop("")
	// Without Google's client for now, the token waits: it is neither dropped nor counted as a failure.
	google := l.S.Providers["google"]
	delete(l.S.Providers, "google")
	if err := l.Maintain(e.ctx); err != nil {
		t.Fatal(err)
	}
	l.S.Providers["google"] = google
	e.clock = e.clock.Add(time.Hour)
	e.g.Fail("/revoke", http.StatusBadGateway, "", 1)
	_ = l.Maintain(e.ctx)
	var attempts int
	_ = e.pool.QueryRow(e.ctx, `SELECT attempts FROM calendar_revocation`).Scan(&attempts)
	if attempts != 1 {
		t.Fatalf("attempts after a failure = %d", attempts)
	}
	e.clock = e.clock.Add(time.Hour)
	if err := l.Maintain(e.ctx); err != nil {
		t.Fatal(err)
	}
	var left int
	_ = e.pool.QueryRow(e.ctx, `SELECT count(*) FROM calendar_revocation`).Scan(&left)
	if r := e.g.Revoked(); left != 0 || len(r) == 0 || r[len(r)-1] != "rt-9" {
		t.Fatalf("left %d, revoked %v", left, r)
	}
}

func TestOnConnectMakesDue(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	e.google()
	e.load()
	e.dueNow(e.acc, "list")
	l := e.loop("")
	far := e.clock.Add(time.Hour)
	if _, err := e.pool.Exec(e.ctx, `UPDATE calendar_job SET due_at = $1`, far); err != nil {
		t.Fatal(err)
	}
	e.clock = e.clock.Add(5 * time.Minute)
	l.OnConnect(context.Background(), e.ws, e.user)
	if j := e.jobs(e.acc)["list"]; !j.due.Equal(far) {
		t.Fatalf("a fresh account was made due: %v", j.due)
	}
	e.clock = e.clock.Add(20 * time.Minute)
	l.OnConnect(context.Background(), e.ws, e.user)
	if j := e.jobs(e.acc)["list"]; j.due.After(e.clock) {
		t.Fatalf("a stale account's list is due at %v", j.due)
	}
}

func TestTimezoneChangeRolls(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	e.google()
	e.load()
	if _, err := e.pool.Exec(e.ctx, `UPDATE calendar_job SET due_at = $1 WHERE kind = 'roll'`, e.clock.Add(10*time.Hour)); err != nil {
		t.Fatal(err)
	}
	set, _ := e.eng.Bootstrap(e.ctx, e.ws)
	res, err := e.eng.Apply(e.ctx, e.ws, e.user, []*pb.Mutation{{ClientMutId: uuid.NewString(), Entity: pb.EntityKind_ENTITY_KIND_USER_SETTINGS,
		Id: set.UserSettings[0].Id, Op: pb.Op_OP_UPDATE, Mask: &fieldmaskpb.FieldMask{Paths: []string{"timezone"}},
		Patch: &pb.Mutation_UserSettings{UserSettings: &pb.UserSettings{Timezone: "Asia/Tokyo"}}}})
	if err != nil || res[0].GetAck() == nil {
		t.Fatalf("zone change: %v %v", res, err)
	}
	if j := e.jobs(e.acc)["roll"]; j.due.After(e.clock) {
		t.Fatalf("the roll is due at %v after a zone change", j.due)
	}
	// Another preference makes nothing due.
	if _, err := e.pool.Exec(e.ctx, `UPDATE calendar_job SET due_at = $1 WHERE kind = 'roll'`, e.clock.Add(10*time.Hour)); err != nil {
		t.Fatal(err)
	}
	res, _ = e.eng.Apply(e.ctx, e.ws, e.user, []*pb.Mutation{{ClientMutId: uuid.NewString(), Entity: pb.EntityKind_ENTITY_KIND_USER_SETTINGS,
		Id: set.UserSettings[0].Id, Op: pb.Op_OP_UPDATE, Mask: &fieldmaskpb.FieldMask{Paths: []string{"title_case"}},
		Patch: &pb.Mutation_UserSettings{UserSettings: &pb.UserSettings{TitleCase: true}}}})
	if res[0].GetAck() == nil {
		t.Fatalf("title case: %v", res)
	}
	if j := e.jobs(e.acc)["roll"]; !j.due.After(e.clock) {
		t.Fatal("another preference made the roll due")
	}
}

// Refresh (the account's Refresh) makes every job of the person's own account due now; another
// person's account, or one in another workspace, is ErrGone and changes nothing.
func TestRefreshMakesDue(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	e.google()
	cal := e.load()
	e.dueNow(e.acc, "list")
	far := e.clock.Add(time.Hour)
	if _, err := e.pool.Exec(e.ctx, `UPDATE calendar_job SET due_at = $1`, far); err != nil {
		t.Fatal(err)
	}
	l := e.loop("")
	if err := l.Refresh(e.ctx, e.ws, uuid.New(), e.acc); !errors.Is(err, syncer.ErrGone) {
		t.Fatalf("another person's refresh = %v, want ErrGone", err)
	}
	if err := l.Refresh(e.ctx, uuid.New(), e.user, e.acc); !errors.Is(err, syncer.ErrGone) {
		t.Fatalf("another workspace's refresh = %v, want ErrGone", err)
	}
	if err := l.Refresh(e.ctx, e.ws, e.user, uuid.New()); !errors.Is(err, syncer.ErrGone) {
		t.Fatalf("an unknown account's refresh = %v, want ErrGone", err)
	}
	if j := e.jobs(e.acc)["list"]; !j.due.Equal(far) {
		t.Fatalf("a refused refresh moved the list job to %v", j.due)
	}
	if err := l.Refresh(e.ctx, e.ws, e.user, e.acc); err != nil {
		t.Fatal(err)
	}
	if j := e.jobs(e.acc)["list"]; j.due.After(e.clock) {
		t.Fatalf("the list job is due at %v", j.due)
	}
	if j := e.jobs(uuid.UUID(cal.ID.Bytes))["events"]; j.due.After(e.clock) {
		t.Fatalf("the events job is due at %v", j.due)
	}
}

// A job that panics (data no reader foresaw, a bug) never takes the server down: the loop recovers, logs ids only
// and backs the job off like any failure (final review C1).
func TestLoopSurvivesAPanickingJob(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	e.dueNow(e.acc, "list")
	// No Google client: SyncAccount dereferences it, a panic inside the job.
	l := &syncer.Loop{S: &syncer.Syncer{Pool: e.s.Pool, Engine: e.s.Engine, Box: e.s.Box, Now: e.s.Now}}
	if n := e.pass(l); n != 1 {
		t.Fatalf("ran %d jobs", n)
	}
	if j := e.jobs(e.acc)["list"]; j.tries != 1 || !j.due.After(e.clock) {
		t.Fatalf("the panicking job = %+v, want one attempt and a later due time", j)
	}
}

// A NOT_FOUND from a row another job purged meanwhile (the roll and a fetch of one calendar overlap after midnight)
// is a retryable conflict; only a calendar really gone ends its job (final review I1).
func TestNotFoundIsGoneOnlyWhenTheCalendarIs(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	e.google()
	cal := e.load()
	notFound := fmt.Errorf("apply: %w", &planner.Error{Code: planner.CodeNotFound, Message: "external_event not found"})
	if err := e.s.GoneUnlessThere(e.ctx, cal.ID, notFound); err == nil || errors.Is(err, syncer.ErrGone) {
		t.Fatalf("a conflict on a calendar that is still there = %v, want a retryable error", err)
	}
	for _, sql := range []string{`DELETE FROM external_event WHERE calendar_id = $1`, `DELETE FROM external_calendar WHERE id = $1`} {
		if _, err := e.pool.Exec(e.ctx, sql, cal.ID); err != nil {
			t.Fatal(err)
		}
	}
	if err := e.s.GoneUnlessThere(e.ctx, cal.ID, notFound); !errors.Is(err, syncer.ErrGone) {
		t.Fatalf("a calendar gone = %v, want ErrGone", err)
	}
	other := errors.New("boom")
	if err := e.s.GoneUnlessThere(e.ctx, cal.ID, other); err != other {
		t.Fatalf("another error = %v", err)
	}
}

// The roll never brings back the events of an account past the 7-day drop (final review I2), and it never marks a
// calendar loaded that has not loaded yet (final review Minor 1).
func TestRollRespectsTheDropAndUnloadedCalendars(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	e.google()
	p := e.load()
	e.g.RevokeGrant("rt-1")
	l := e.loop("")
	e.dueNow(e.acc, "list")
	e.pass(l)
	e.clock = e.clock.Add(8 * 24 * time.Hour)
	if err := l.Maintain(e.ctx); err != nil {
		t.Fatal(err)
	}
	if n := len(e.events(p)); n != 0 {
		t.Fatalf("events after the drop = %d", n)
	}
	e.clock = e.clock.Add(24 * time.Hour)
	if err := e.s.Roll(e.ctx, e.acc); err != nil && !errors.Is(err, syncer.ErrReconnect) {
		t.Fatal(err)
	}
	if n := len(e.events(p)); n != 0 {
		t.Fatalf("the roll brought back %d events of a dropped account", n)
	}

	// A shown calendar whose first fetch has not landed (loading, no source rows) stays loading through a roll.
	f := newEnv(t)
	f.google()
	f.dueNow(f.acc, "list")
	if err := f.s.SyncAccount(f.ctx, f.acc); err != nil {
		t.Fatal(err)
	}
	loading := f.calendars()["Meetings"]
	if loading.LoadState != "loading" {
		t.Fatalf("load state before the first fetch = %s", loading.LoadState)
	}
	if err := f.s.Roll(f.ctx, f.acc); err != nil {
		t.Fatal(err)
	}
	if got := f.calendars()["Meetings"].LoadState; got != "loading" {
		t.Fatalf("a roll marked a never-loaded calendar %s", got)
	}
}

// A reconnect makes every job of the account due, not only its list (final review I3).
func TestMakeDueMakesEveryJobOfTheAccountDue(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	e.google()
	cal := e.load()
	far := e.clock.Add(time.Hour)
	if _, err := e.pool.Exec(e.ctx, `UPDATE calendar_job SET due_at = $1`, far); err != nil {
		t.Fatal(err)
	}
	if err := e.loop("").MakeDue(e.ctx, e.acc); err != nil {
		t.Fatal(err)
	}
	if j := e.jobs(e.acc)["list"]; j.due.After(e.clock) {
		t.Fatalf("list due at %v", j.due)
	}
	if j := e.jobs(uuid.UUID(cal.ID.Bytes))["events"]; j.due.After(e.clock) {
		t.Fatalf("events due at %v", j.due)
	}
}

// A calendar whose sharing crosses the free/busy line is fetched whole again: no third party's titles stay on the
// devices after a downgrade (final review I4, spec §8).
func TestFreeBusyChangeRefetchesTheCalendar(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	e.google()
	cal := e.load()
	if e.events(cal)[0].Title == "" {
		t.Fatal("the fixture's events have titles")
	}
	e.g.AddCalendar("primary", map[string]any{"summary": "Meetings", "primary": true, "selected": true, "backgroundColor": "#4986e7", "timeZone": "Europe/Berlin", "accessRole": "freeBusyReader"})
	far := e.clock.Add(time.Hour)
	if _, err := e.pool.Exec(e.ctx, `UPDATE calendar_job SET due_at = $1 WHERE kind = 'events'`, far); err != nil {
		t.Fatal(err)
	}
	if err := e.s.SyncAccount(e.ctx, e.acc); err != nil {
		t.Fatal(err)
	}
	if j := e.jobs(uuid.UUID(cal.ID.Bytes))["events"]; j.due.After(e.clock) {
		t.Fatalf("the events job is due at %v after the downgrade", j.due)
	}
	if err := e.s.SyncCalendar(e.ctx, uuid.UUID(cal.ID.Bytes)); err != nil {
		t.Fatal(err)
	}
	for _, ev := range e.events(cal) {
		if ev.Title != "" || !ev.BusyOnly {
			t.Fatalf("event after the downgrade = %q busy only %v", ev.Title, ev.BusyOnly)
		}
	}
}

// setAccessUntil writes the workspace's entitlement row as the billing block would: a trial ending at until, or
// (nil) a lifetime.
func (e *env) setAccessUntil(until *time.Time) {
	e.t.Helper()
	plan := "lifetime"
	if until != nil {
		plan = "trial"
	}
	if _, err := e.pool.Exec(e.ctx, `INSERT INTO entitlement (id, workspace_id, user_id, plan, access_until) VALUES ($1, $2, $1, $3, $4)
		ON CONFLICT (id) DO UPDATE SET plan = EXCLUDED.plan, access_until = EXCLUDED.access_until`, e.user, e.ws, plan, until); err != nil {
		e.t.Fatal(err)
	}
}

// A workspace without access (billing spec §5.3): the loop claims none of its jobs, nor wakes for them (a due job
// left unclaimed would spin the loop); once access returns the due jobs run at the next pass.
func TestClaimSkipsExpired(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	e.google()
	l := e.loop("")
	ended := e.clock // access ends at access_until itself
	e.setAccessUntil(&ended)
	e.dueNow(e.acc, "list")
	if n := e.pass(l); n != 0 {
		t.Fatalf("ran %d jobs of a workspace without access", n)
	}
	if w, err := e.qs.NextCalendarJobWake(e.ctx, pgtype.Timestamptz{Time: e.clock, Valid: true}); err != nil || w.Valid {
		t.Fatalf("next wake = %v (%v), want none for a paused workspace", w, err)
	}
	if n := e.eventFetches(); n != 0 {
		t.Fatalf("%d event fetches", n)
	}
	// A lease left behind (a finish that failed on shutdown or a database error) and run out while the workspace has
	// no access: the claim never takes it back, so the loop must not wake for it either.
	if _, err := e.pool.Exec(e.ctx, `UPDATE calendar_job SET claimed_until = $2, lease_token = $3 WHERE target_id = $1 AND kind = 'list'`,
		pgu(e.acc), e.clock.Add(-time.Minute), uuid.New()); err != nil {
		t.Fatal(err)
	}
	if w, err := e.qs.NextCalendarJobWake(e.ctx, pgtype.Timestamptz{Time: e.clock, Valid: true}); err != nil || w.Valid {
		t.Fatalf("next wake = %v (%v), want none for a paused workspace's run-out lease", w, err)
	}

	e.setAccessUntil(nil)
	if n := e.pass(l); n != 2 { // the list, then the new calendar's events
		t.Fatalf("ran %d jobs after payment, want 2", n)
	}
}

// At the Chill level (ADR 0110) the jobs wait in the same way, connections untouched, and run once the full version is back.
func TestClaimSkipsChill(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	e.google()
	l := e.loop("")
	chill := func(fullUntil time.Time) {
		t.Helper()
		if _, err := e.pool.Exec(e.ctx, `INSERT INTO entitlement (id, workspace_id, user_id, plan, full_until) VALUES ($1, $2, $1, 'chill', $3)
			ON CONFLICT (id) DO UPDATE SET full_until = EXCLUDED.full_until`, e.user, e.ws, fullUntil); err != nil {
			t.Fatal(err)
		}
	}
	chill(e.clock) // the full version ends at full_until itself
	e.dueNow(e.acc, "list")
	if n := e.pass(l); n != 0 || e.eventFetches() != 0 {
		t.Fatalf("ran %d jobs at the Chill level", n)
	}
	if w, err := e.qs.NextCalendarJobWake(e.ctx, pgtype.Timestamptz{Time: e.clock, Valid: true}); err != nil || w.Valid {
		t.Fatalf("next wake = %v (%v), want none for a paused workspace", w, err)
	}
	chill(e.clock.Add(time.Hour))
	if n := e.pass(l); n != 2 {
		t.Fatalf("ran %d jobs after the upgrade, want 2", n)
	}
}
