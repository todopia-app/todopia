//go:build integration

package syncer_test

import (
	"bytes"
	"context"
	"errors"
	"net/http"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/jackc/pgx/v5/pgxpool"
	"google.golang.org/protobuf/types/known/fieldmaskpb"

	"todopia/server/internal/calendars/google"
	"todopia/server/internal/calendars/google/googletest"
	"todopia/server/internal/calendars/model"
	"todopia/server/internal/calendars/provider"
	"todopia/server/internal/calendars/syncer"
	"todopia/server/internal/platform/db/dbtest"
	"todopia/server/internal/platform/db/q"
	pb "todopia/server/internal/platform/pb/todopia/sync/v1"
	"todopia/server/internal/platform/secretbox"
	"todopia/server/internal/sync/engine"
	"todopia/server/internal/sync/entity"
)

func TestMain(m *testing.M) { os.Exit(dbtest.Main(m)) }

type env struct {
	t     *testing.T
	ctx   context.Context
	pool  *pgxpool.Pool
	qs    *q.Queries
	eng   *engine.Engine
	g     *googletest.Server
	box   *secretbox.Box
	s     *syncer.Syncer
	user  uuid.UUID
	ws    uuid.UUID
	acc   uuid.UUID
	clock time.Time
	fail  func() error // the OnApply hook's failure, when set
}

func pgu(u uuid.UUID) pgtype.UUID { return pgtype.UUID{Bytes: u, Valid: true} }

func newEnv(t *testing.T) *env {
	t.Helper()
	ctx := context.Background()
	pool := dbtest.Pool(t)
	e := &env{t: t, ctx: ctx, pool: pool, qs: q.New(pool), g: googletest.New(t), clock: time.Date(2026, 11, 27, 10, 0, 0, 0, time.UTC)}
	now := func() time.Time { return e.clock }
	e.eng = engine.New(pool, entity.Default(entity.Options{}), nil, now)
	e.eng.OnApply(func(context.Context, pgx.Tx, []engine.Change) error {
		if e.fail != nil {
			return e.fail()
		}
		return nil
	})
	e.eng.OnApply(syncer.Hook)
	e.g.Clock = now
	e.user = uuid.New()
	if _, err := e.qs.CreateUser(ctx, q.CreateUserParams{ID: pgu(e.user), Email: "ada@example.com"}); err != nil {
		t.Fatal(err)
	}
	ws, err := e.eng.CreatePersonalWorkspace(ctx, e.user)
	if err != nil {
		t.Fatal(err)
	}
	e.ws = ws
	if _, err := pool.Exec(ctx, `UPDATE user_settings SET timezone = 'Europe/Berlin' WHERE workspace_id = $1`, pgu(ws)); err != nil {
		t.Fatal(err)
	}
	e.box, _ = secretbox.New(map[string][]byte{"k1": bytes.Repeat([]byte{1}, 32)}, "k1")
	e.s = &syncer.Syncer{Pool: pool, Engine: e.eng, Box: e.box, Now: now,
		Providers: map[string]provider.Provider{"google": &google.Provider{Now: now,
			Client: &google.Client{HTTP: &http.Client{Timeout: 5 * time.Second}, APIBase: e.g.URL(), TokenURL: e.g.TokenURL(), RevokeURL: e.g.RevokeURL()}}}}
	e.acc = e.seedAccount("rt-1")
	return e
}

// seedAccount writes a connected account whose refresh token is refresh, as connect does.
func (e *env) seedAccount(refresh string) uuid.UUID {
	e.t.Helper()
	acc, _ := uuid.NewV7()
	sealed, keyID, _ := e.box.Seal([]byte(refresh), acc[:])
	if err := e.eng.ApplySystemFn(e.ctx, e.ws, func(ctx context.Context, tx *engine.SystemTx) error {
		if err := tx.Apply(ctx, []*pb.Mutation{{Entity: pb.EntityKind_ENTITY_KIND_CALENDAR_ACCOUNT, Id: acc.String(), Op: pb.Op_OP_CREATE,
			Mask: &fieldmaskpb.FieldMask{Paths: []string{"user_id", "provider", "email", "state"}},
			Patch: &pb.Mutation_CalendarAccount{CalendarAccount: &pb.CalendarAccount{UserId: e.user.String(),
				Provider: pb.CalendarProvider_CALENDAR_PROVIDER_GOOGLE, Email: "work@example.com", State: pb.CalendarAccountState_CALENDAR_ACCOUNT_STATE_OK}}}}); err != nil {
			return err
		}
		return tx.Queries().InsertCalendarAccountSecret(ctx, q.InsertCalendarAccountSecretParams{AccountID: pgu(acc), UserID: pgu(e.user),
			Provider: "google", Subject: "sub-" + refresh, RefreshToken: sealed, TokenKeyID: keyID})
	}); err != nil {
		e.t.Fatal(err)
	}
	e.g.IssueRefresh(refresh)
	return acc
}

func berlinAt(y int, m time.Month, d, h, min int) string {
	loc, _ := time.LoadLocation("Europe/Berlin")
	return time.Date(y, m, d, h, min, 0, 0, loc).Format(time.RFC3339)
}

func timed(id, start, end string) map[string]any {
	return map[string]any{"id": id, "summary": id, "start": map[string]any{"dateTime": start, "timeZone": "Europe/Berlin"},
		"end": map[string]any{"dateTime": end, "timeZone": "Europe/Berlin"}}
}

// google seeds the usual account: a shown primary calendar with a weekly series and a one-off, and
// a hidden team calendar.
func (e *env) google() {
	e.g.AddCalendar("primary", map[string]any{"summary": "Meetings", "primary": true, "selected": true, "backgroundColor": "#4986e7", "timeZone": "Europe/Berlin"})
	e.g.AddCalendar("team", map[string]any{"summary": "Team OOO", "selected": false, "accessRole": "reader"})
	weekly := timed("weekly", berlinAt(2026, 11, 2, 10, 0), berlinAt(2026, 11, 2, 10, 30))
	weekly["recurrence"] = []any{"RRULE:FREQ=WEEKLY;COUNT=10"}
	e.g.PutEvent("primary", weekly)
	e.g.PutEvent("primary", timed("oneoff", berlinAt(2026, 12, 3, 15, 0), berlinAt(2026, 12, 3, 16, 0)))
	e.g.PutEvent("team", timed("ooo", berlinAt(2026, 12, 1, 9, 0), berlinAt(2026, 12, 1, 17, 0)))
}

func (e *env) calendars() map[string]q.ExternalCalendar {
	e.t.Helper()
	rows, err := e.qs.ExternalCalendarsOfAccount(e.ctx, pgu(e.acc))
	if err != nil {
		e.t.Fatal(err)
	}
	out := map[string]q.ExternalCalendar{}
	for _, r := range rows {
		out[r.Name] = r
	}
	return out
}

func (e *env) events(cal q.ExternalCalendar) []q.ExternalEvent {
	e.t.Helper()
	rows, err := e.qs.ExternalEventsOfCalendar(e.ctx, cal.ID)
	if err != nil {
		e.t.Fatal(err)
	}
	return rows
}

func (e *env) lastSync() uint64 {
	e.t.Helper()
	res, err := e.eng.Pull(e.ctx, e.ws, 0, 1000)
	if err != nil {
		e.t.Fatal(err)
	}
	return res.ToSyncId
}

func (e *env) changesSince(id uint64) []*pb.Change {
	e.t.Helper()
	res, err := e.eng.Pull(e.ctx, e.ws, id, 1000)
	if err != nil {
		e.t.Fatal(err)
	}
	return res.Changes
}

// load runs the account's list sync and the primary calendar's events sync.
func (e *env) load() q.ExternalCalendar {
	e.t.Helper()
	if err := e.s.SyncAccount(e.ctx, e.acc); err != nil {
		e.t.Fatal(err)
	}
	p := e.calendars()["Meetings"]
	if err := e.s.SyncCalendar(e.ctx, uuid.UUID(p.ID.Bytes)); err != nil {
		e.t.Fatal(err)
	}
	return e.calendars()["Meetings"]
}

func TestFirstLoad(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	e.google()
	if err := e.s.SyncAccount(e.ctx, e.acc); err != nil {
		t.Fatal(err)
	}
	cals := e.calendars()
	p, team := cals["Meetings"], cals["Team OOO"]
	if p.Hidden || p.LoadState != "loading" || !p.IsPrimary || p.Color != "blue" || !team.Hidden || team.LoadState != "off" {
		t.Fatalf("calendars = %+v / %+v", p, team)
	}
	src, err := e.qs.GetExternalCalendarSource(e.ctx, p.ID)
	if err != nil || src.ProviderID != "primary" || src.Tz != "Europe/Berlin" {
		t.Fatalf("source = %+v, %v", src, err)
	}
	var jobs int
	_ = e.pool.QueryRow(e.ctx, `SELECT count(*) FROM calendar_job WHERE target_id = $1 AND kind = 'events'`, p.ID).Scan(&jobs)
	if jobs != 1 {
		t.Fatalf("events jobs for the shown calendar = %d", jobs)
	}
	_ = e.pool.QueryRow(e.ctx, `SELECT count(*) FROM calendar_job WHERE target_id = $1`, team.ID).Scan(&jobs)
	if jobs != 0 {
		t.Fatalf("jobs for the hidden calendar = %d", jobs)
	}
	if err := e.s.SyncCalendar(e.ctx, uuid.UUID(p.ID.Bytes)); err != nil {
		t.Fatal(err)
	}
	p = e.calendars()["Meetings"]
	evs := e.events(p)
	if p.LoadState != "loaded" || len(evs) != 11 {
		t.Fatalf("load state %s, %d events (want 10 weekly + 1)", p.LoadState, len(evs))
	}
	if len(e.events(team)) != 0 {
		t.Fatal("the hidden calendar's events were loaded")
	}
	src, _ = e.qs.GetExternalCalendarSource(e.ctx, p.ID)
	if !src.EventsSyncToken.Valid || src.EventsSyncToken.String == "" {
		t.Fatal("no sync token stored")
	}
	acc, _ := e.qs.GetCalendarAccount(e.ctx, pgu(e.acc))
	if !acc.LastSyncedAt.Valid || acc.State != "ok" {
		t.Fatalf("account = %+v", acc)
	}
}

func TestMovedMeeting(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	e.google()
	p := e.load()
	from := e.lastSync()
	e.g.PutEvent("primary", timed("oneoff", berlinAt(2026, 12, 3, 17, 0), berlinAt(2026, 12, 3, 18, 0)))
	if err := e.s.SyncCalendar(e.ctx, uuid.UUID(p.ID.Bytes)); err != nil {
		t.Fatal(err)
	}
	var updates []*pb.Change
	for _, c := range e.changesSince(from) {
		if c.Entity == pb.EntityKind_ENTITY_KIND_EXTERNAL_EVENT {
			updates = append(updates, c)
		}
	}
	if len(updates) != 1 || updates[0].Op != pb.Op_OP_UPDATE || updates[0].GetExternalEvent().GetStartAt().AsTime().Hour() != 16 {
		t.Fatalf("event changes = %v", updates)
	}
	// A cancelled instance of the series leaves; a declined one-off too.
	e.g.PutEvent("primary", map[string]any{"id": "weekly_x", "status": "cancelled", "recurringEventId": "weekly",
		"originalStartTime": map[string]any{"dateTime": berlinAt(2026, 11, 9, 10, 0)}})
	decl := timed("oneoff", berlinAt(2026, 12, 3, 17, 0), berlinAt(2026, 12, 3, 18, 0))
	decl["attendees"] = []any{map[string]any{"self": true, "responseStatus": "declined"}}
	e.g.PutEvent("primary", decl)
	if err := e.s.SyncCalendar(e.ctx, uuid.UUID(p.ID.Bytes)); err != nil {
		t.Fatal(err)
	}
	if n := len(e.events(p)); n != 9 {
		t.Fatalf("events = %d, want 9", n)
	}
	// The series deleted at Google: its instances leave.
	e.g.DeleteEvent("primary", "weekly")
	if err := e.s.SyncCalendar(e.ctx, uuid.UUID(p.ID.Bytes)); err != nil {
		t.Fatal(err)
	}
	if n := len(e.events(p)); n != 0 {
		t.Fatalf("events = %d, want 0", n)
	}
}

func TestSyncTokenGoneWritesOnlyDifferences(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	e.google()
	p := e.load()
	from := e.lastSync()
	e.g.ExpireSyncTokens("primary")
	if err := e.s.SyncCalendar(e.ctx, uuid.UUID(p.ID.Bytes)); err != nil {
		t.Fatal(err)
	}
	for _, c := range e.changesSince(from) {
		if c.Entity == pb.EntityKind_ENTITY_KIND_EXTERNAL_EVENT {
			t.Fatalf("a full fetch of unchanged events wrote %v", c)
		}
	}
}

func TestInvalidGrantMarksReconnect(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	e.google()
	e.g.RevokeGrant("rt-1")
	if err := e.s.SyncAccount(e.ctx, e.acc); !errors.Is(err, syncer.ErrReconnect) {
		t.Fatalf("err = %v, want ErrReconnect", err)
	}
	if acc, _ := e.qs.GetCalendarAccount(e.ctx, pgu(e.acc)); acc.State != "reconnect" {
		t.Fatalf("state = %s", acc.State)
	}
}

func TestCalendarRemovedInGoogle(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	e.google()
	p := e.load()
	e.g.RemoveCalendar("primary")
	if err := e.s.SyncAccount(e.ctx, e.acc); err != nil {
		t.Fatal(err)
	}
	if _, ok := e.calendars()["Meetings"]; ok {
		t.Fatal("the removed calendar is still there")
	}
	if n := len(e.events(p)); n != 0 {
		t.Fatalf("its events = %d", n)
	}
	// An events fetch of a calendar Google no longer lists: gone, the list refreshed.
	e.g.AddCalendar("primary", map[string]any{"summary": "Meetings", "primary": true})
	if err := e.s.SyncAccount(e.ctx, e.acc); err != nil {
		t.Fatal(err)
	}
	p = e.calendars()["Meetings"]
	e.g.RemoveCalendar("primary")
	if err := e.s.SyncCalendar(e.ctx, uuid.UUID(p.ID.Bytes)); err != nil {
		t.Fatal(err)
	}
	var due int
	_ = e.pool.QueryRow(e.ctx, `SELECT count(*) FROM calendar_job WHERE target_id = $1 AND kind = 'list' AND due_at <= $2`,
		pgu(e.acc), e.clock).Scan(&due)
	if due != 1 {
		t.Fatal("the list sync was not made due")
	}
}

func TestTooLarge(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	e.google()
	e.s.MaxOccurrences = 5
	p := e.load()
	if p.LoadState != "too_large" || len(e.events(p)) != 0 {
		t.Fatalf("load state %s, %d events", p.LoadState, len(e.events(p)))
	}
}

func TestRollAdvancesWindow(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	e.g.AddCalendar("primary", map[string]any{"summary": "Meetings", "primary": true, "timeZone": "Europe/Berlin"})
	daily := timed("daily", berlinAt(2026, 8, 1, 10, 0), berlinAt(2026, 8, 1, 10, 30))
	daily["recurrence"] = []any{"RRULE:FREQ=DAILY"}
	e.g.PutEvent("primary", daily)
	p := e.load()
	before := len(e.events(p))
	from, calls := e.lastSync(), len(e.g.Requests())
	e.clock = e.clock.Add(24 * time.Hour)
	if err := e.s.Roll(e.ctx, e.acc); err != nil {
		t.Fatal(err)
	}
	if len(e.g.Requests()) != calls {
		t.Fatal("the roll called Google")
	}
	var creates, purges int
	for _, c := range e.changesSince(from) {
		if c.Entity != pb.EntityKind_ENTITY_KIND_EXTERNAL_EVENT {
			continue
		}
		switch c.Op {
		case pb.Op_OP_CREATE:
			creates++
		case pb.Op_OP_PURGE:
			purges++
		default:
			t.Fatalf("roll wrote %v", c)
		}
	}
	if creates != 1 || purges != 1 || len(e.events(p)) != before {
		t.Fatalf("roll: %d creates, %d purges, %d events (had %d)", creates, purges, len(e.events(p)), before)
	}
}

func TestRollUsesOwnerZone(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	e.g.AddCalendar("primary", map[string]any{"summary": "Meetings", "primary": true})
	// An all-day event on the last day of the window in Berlin, not in Kiritimati (UTC+14).
	next := model.WindowAt(e.clock, mustZone("Europe/Berlin")).To.Format(time.DateOnly)
	e.g.PutEvent("primary", map[string]any{"id": "edge", "start": map[string]any{"date": next}, "end": map[string]any{"date": next}})
	p := e.load()
	if n := len(e.events(p)); n != 0 {
		t.Fatalf("an event past Berlin's window: %d", n)
	}
	if _, err := e.pool.Exec(e.ctx, `UPDATE user_settings SET timezone = 'Pacific/Kiritimati' WHERE workspace_id = $1`, pgu(e.ws)); err != nil {
		t.Fatal(err)
	}
	if err := e.s.Roll(e.ctx, e.acc); err != nil {
		t.Fatal(err)
	}
	if n := len(e.events(p)); n != 1 {
		t.Fatalf("in Kiritimati the window reaches the event: %d", n)
	}
}

func mustZone(name string) *time.Location {
	l, err := time.LoadLocation(name)
	if err != nil {
		panic(err)
	}
	return l
}

func TestCrashBetweenChunksNoDuplicates(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	e.google()
	e.s.ChunkSize = 2
	if err := e.s.SyncAccount(e.ctx, e.acc); err != nil {
		t.Fatal(err)
	}
	p := e.calendars()["Meetings"]
	n := 0
	boom := errors.New("boom")
	e.fail = func() error {
		n++
		if n == 2 {
			return boom
		}
		return nil
	}
	if err := e.s.SyncCalendar(e.ctx, uuid.UUID(p.ID.Bytes)); !errors.Is(err, boom) {
		t.Fatalf("err = %v, want boom", err)
	}
	if src, _ := e.qs.GetExternalCalendarSource(e.ctx, p.ID); src.EventsSyncToken.Valid {
		t.Fatal("the sync token was stored before the last chunk")
	}
	e.fail = nil
	if err := e.s.SyncCalendar(e.ctx, uuid.UUID(p.ID.Bytes)); err != nil {
		t.Fatal(err)
	}
	if got := len(e.events(p)); got != 11 {
		t.Fatalf("events after the retry = %d, want 11", got)
	}
}

func TestDisconnectedMeanwhileStops(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	e.google()
	p := e.load()
	// The account's rows go (as a disconnect does) while a job still names the calendar.
	if err := e.eng.ApplySystemFn(e.ctx, e.ws, func(ctx context.Context, tx *engine.SystemTx) error {
		var muts []*pb.Mutation
		for _, ev := range e.events(p) {
			muts = append(muts, &pb.Mutation{Entity: pb.EntityKind_ENTITY_KIND_EXTERNAL_EVENT, Id: uuid.UUID(ev.ID.Bytes).String(), Op: pb.Op_OP_PURGE})
		}
		for _, c := range e.calendars() {
			muts = append(muts, &pb.Mutation{Entity: pb.EntityKind_ENTITY_KIND_EXTERNAL_CALENDAR, Id: uuid.UUID(c.ID.Bytes).String(), Op: pb.Op_OP_PURGE})
		}
		muts = append(muts, &pb.Mutation{Entity: pb.EntityKind_ENTITY_KIND_CALENDAR_ACCOUNT, Id: e.acc.String(), Op: pb.Op_OP_PURGE})
		return tx.Apply(ctx, muts)
	}); err != nil {
		t.Fatal(err)
	}
	if err := e.s.SyncCalendar(e.ctx, uuid.UUID(p.ID.Bytes)); !errors.Is(err, syncer.ErrGone) {
		t.Fatalf("err = %v, want ErrGone", err)
	}
	if err := e.s.SyncAccount(e.ctx, e.acc); !errors.Is(err, syncer.ErrGone) {
		t.Fatalf("account err = %v, want ErrGone", err)
	}
}

func TestFirstLoadLatency(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	e.g.AddCalendar("primary", map[string]any{"summary": "Meetings", "primary": true})
	for i := range 5 {
		d := timed("d"+strings.Repeat("x", i), berlinAt(2026, 8, 27, 8+i, 0), berlinAt(2026, 8, 27, 8+i, 30))
		d["recurrence"] = []any{"RRULE:FREQ=DAILY"}
		e.g.PutEvent("primary", d)
	}
	began := time.Now()
	p := e.load()
	took := time.Since(began)
	if n := len(e.events(p)); n < 2000 {
		t.Fatalf("events = %d, want over 2 000", n)
	}
	t.Logf("first load of %d occurrences: %v (budget 3 s)", len(e.events(p)), took)
	if took > 10*time.Second {
		t.Fatalf("first load took %v", took)
	}
}
