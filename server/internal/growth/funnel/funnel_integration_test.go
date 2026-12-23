//go:build integration

package funnel_test

import (
	"context"
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"sync"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"

	"todopia/server/internal/growth/funnel"
	"todopia/server/internal/planner/task"
	"todopia/server/internal/platform/db/dbtest"
	pb "todopia/server/internal/platform/pb/todopia/sync/v1"
	"todopia/server/internal/platform/umami"
	"todopia/server/internal/sync/engine"
	"todopia/server/internal/sync/entity"
)

// sent is one event Umami received.
type sent struct {
	Name, URL, UA, IP string
	Data              map[string]any
}

type env struct {
	ctx    context.Context
	pool   *pgxpool.Pool
	sender *umami.Sender
	rec    *funnel.Recorder
	mu     sync.Mutex
	got    []sent
}

func setup(t *testing.T) *env {
	t.Helper()
	e := &env{ctx: context.Background(), pool: dbtest.Pool(t)}
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var body struct {
			Payload struct {
				Name, URL string
				Data      map[string]any
			}
		}
		_ = json.NewDecoder(r.Body).Decode(&body)
		e.mu.Lock()
		e.got = append(e.got, sent{body.Payload.Name, body.Payload.URL, r.Header.Get("User-Agent"), r.Header.Get(umami.ClientIPHeader), body.Payload.Data})
		e.mu.Unlock()
	}))
	t.Cleanup(srv.Close)
	quiet := slog.New(slog.NewTextHandler(io.Discard, nil))
	e.sender = umami.New(umami.Config{URL: srv.URL, WebsiteID: "w", Hostname: "todopia.app"}, quiet)
	e.rec = funnel.New(e.pool, e.sender, quiet, func() time.Time { return time.Date(2026, 12, 7, 9, 0, 0, 0, time.UTC) })
	return e
}

// events waits for the queue to drain and returns what Umami received.
func (e *env) events(t *testing.T) []sent {
	t.Helper()
	e.sender.Close(2 * time.Second)
	e.mu.Lock()
	defer e.mu.Unlock()
	return append([]sent(nil), e.got...)
}

// user creates an account with its personal workspace, signed up with channel and utm (JSON or "").
func (e *env) user(t *testing.T, channel, utm string) (userID, ws uuid.UUID) {
	t.Helper()
	userID, ws = uuid.New(), uuid.New()
	var u any
	if utm != "" {
		u = utm
	}
	for _, s := range []struct {
		sql  string
		args []any
	}{
		{`INSERT INTO app_user (id, email, signup_channel, signup_utm) VALUES ($1, $2, $3, $4)`, []any{userID, userID.String() + "@example.com", channel, u}},
		{`INSERT INTO workspace (id, name, kind, owner_id) VALUES ($1, 'Personal', 'personal', $2)`, []any{ws, userID}},
	} {
		if _, err := e.pool.Exec(e.ctx, s.sql, s.args...); err != nil {
			t.Fatal(err)
		}
	}
	return userID, ws
}

func (e *env) activatedAt(t *testing.T, userID uuid.UUID) *time.Time {
	t.Helper()
	var at *time.Time
	if err := e.pool.QueryRow(e.ctx, `SELECT activated_at FROM app_user WHERE id = $1`, userID).Scan(&at); err != nil {
		t.Fatal(err)
	}
	return at
}

// hook runs the activation hook over changes in a committed transaction.
func (e *env) hook(t *testing.T, changes ...engine.Change) {
	t.Helper()
	tx, err := e.pool.Begin(e.ctx)
	if err != nil {
		t.Fatal(err)
	}
	ctx := entity.WithNow(e.ctx, time.Date(2026, 12, 7, 10, 0, 0, 0, time.UTC))
	if err := e.rec.Hook(ctx, tx, changes); err != nil {
		t.Fatal(err)
	}
	if err := tx.Commit(e.ctx); err != nil {
		t.Fatal(err)
	}
}

func taskChange(ws uuid.UUID, mutate func(*task.Task)) engine.Change {
	tk := task.Task{ID: uuid.New(), WorkspaceID: ws, Status: task.StatusTodo, ScheduleKind: task.ScheduleNone}
	mutate(&tk)
	return engine.Change{
		WorkspaceID: ws,
		Msg:         &pb.Change{Entity: pb.EntityKind_ENTITY_KIND_TASK, EntityId: tk.ID.String()},
		Row:         entity.TaskRow{Task: tk},
	}
}

func allDay(t *task.Task) { t.ScheduleKind = task.ScheduleAllDay }

func names(ev []sent) []string {
	var out []string
	for _, s := range ev {
		out = append(out, s.Name)
	}
	return out
}

func TestSignedUpCarriesChannelAndUTMURL(t *testing.T) {
	e := setup(t)
	id, _ := e.user(t, "hn", `{"utm_source":"hn","utm_campaign":"wave1"}`)
	ctx := funnel.WithVisitor(e.ctx, funnel.Visitor{IP: "203.0.113.9", UserAgent: "Mozilla/5.0 Firefox"})
	if err := e.rec.SignedUp(ctx, id); err != nil {
		t.Fatal(err)
	}
	ev := e.events(t)
	if len(ev) != 1 {
		t.Fatalf("events = %v", ev)
	}
	got := ev[0]
	if got.Name != "signup" || got.Data["channel"] != "hn" || got.URL != "/app?utm_campaign=wave1&utm_source=hn" ||
		got.IP != "203.0.113.9" || got.UA != "Mozilla/5.0 Firefox" {
		t.Fatalf("signup event = %+v", got)
	}
}

func TestActivatedOnce(t *testing.T) {
	e := setup(t)
	id, _ := e.user(t, "direct", "")
	for range 2 {
		if err := e.rec.Activated(e.ctx, id); err != nil {
			t.Fatal(err)
		}
	}
	if ev := e.events(t); len(ev) != 1 || ev[0].Name != "activated" || ev[0].URL != "/app" || ev[0].UA != umami.ServerUserAgent {
		t.Fatalf("events = %+v, want one activated", ev)
	}
	if at := e.activatedAt(t, id); at == nil || !at.Equal(time.Date(2026, 12, 7, 9, 0, 0, 0, time.UTC)) {
		t.Fatalf("activated_at = %v", at)
	}
}

func TestAssistantConnectedOnce(t *testing.T) {
	e := setup(t)
	id, _ := e.user(t, "hn", "")
	for range 2 {
		if err := e.rec.AssistantConnected(e.ctx, id); err != nil {
			t.Fatal(err)
		}
	}
	ev := e.events(t)
	if len(ev) != 1 || ev[0].Name != funnel.GoalAssistant || ev[0].Data["channel"] != "hn" {
		t.Fatalf("events = %+v, want one assistant goal with the channel", ev)
	}
	var at *time.Time
	if err := e.pool.QueryRow(e.ctx, `SELECT assistant_connected_at FROM app_user WHERE id = $1`, id).Scan(&at); err != nil || at == nil {
		t.Fatalf("assistant_connected_at = %v (%v), want set", at, err)
	}
}

func TestHookActivatesOnScheduledTask(t *testing.T) {
	e := setup(t)
	id, ws := e.user(t, "reddit", "")
	e.hook(t, taskChange(ws, allDay), taskChange(ws, allDay)) // two in one push: one goal
	e.hook(t, taskChange(ws, allDay))                         // a later push: none
	ev := e.events(t)
	if len(ev) != 1 || ev[0].Name != "activated" || ev[0].Data["channel"] != "reddit" {
		t.Fatalf("events = %+v, want one activated for reddit", ev)
	}
	if at := e.activatedAt(t, id); at == nil || !at.Equal(time.Date(2026, 12, 7, 10, 0, 0, 0, time.UTC)) {
		t.Fatalf("activated_at = %v, want the push's clock", at)
	}
}

func TestHookIgnoresNoteDeletedUnscheduled(t *testing.T) {
	e := setup(t)
	id, ws := e.user(t, "direct", "")
	gone := time.Now()
	e.hook(t,
		taskChange(ws, func(*task.Task) {}),                                                     // no schedule
		taskChange(ws, func(t *task.Task) { t.Status = task.StatusNote }),                       // a note (never scheduled, ADR 0030)
		taskChange(ws, func(t *task.Task) { allDay(t); t.DeletedAt = &gone }),                   // in the trash
		engine.Change{WorkspaceID: ws, Msg: &pb.Change{Entity: pb.EntityKind_ENTITY_KIND_LIST}}, // not a task
	)
	if ev := e.events(t); len(ev) != 0 {
		t.Fatalf("events = %v, want none", names(ev))
	}
	if at := e.activatedAt(t, id); at != nil {
		t.Fatalf("activated_at = %v, want NULL", at)
	}
}

func TestHookActivatesWhenDateAdded(t *testing.T) {
	e := setup(t)
	id, ws := e.user(t, "direct", "")
	c := taskChange(ws, func(t *task.Task) { t.ScheduleKind = task.ScheduleTimed })
	c.Prev = entity.TaskRow{Task: task.Task{ID: uuid.New(), WorkspaceID: ws, ScheduleKind: task.ScheduleNone}}
	e.hook(t, c)
	if ev := e.events(t); len(ev) != 1 || e.activatedAt(t, id) == nil {
		t.Fatalf("events = %v, want activated", names(ev))
	}
}

func TestPaidRevenue(t *testing.T) {
	e := setup(t)
	id, _ := e.user(t, "creator-ann", `{"utm_source":"creator-ann"}`)
	if err := e.rec.Checkout(e.ctx, id, "lifetime"); err != nil {
		t.Fatal(err)
	}
	if err := e.rec.Paid(e.ctx, id, 4900, "usd", "lifetime"); err != nil {
		t.Fatal(err)
	}
	if err := e.rec.Paid(e.ctx, id, 500, "JPY", "pro-monthly"); err != nil {
		t.Fatal(err)
	}
	ev := e.events(t)
	if len(ev) != 3 || ev[0].Name != "checkout" || ev[0].Data["product"] != "lifetime" {
		t.Fatalf("events = %+v", ev)
	}
	p := ev[1]
	if p.Name != "paid" || p.Data["revenue"] != 49.0 || p.Data["currency"] != "USD" || p.Data["product"] != "lifetime" || p.Data["channel"] != "creator-ann" {
		t.Fatalf("paid = %+v", p)
	}
	if ev[2].Data["revenue"] != 500.0 {
		t.Fatalf("JPY revenue = %v, want 500 (no minor unit)", ev[2].Data["revenue"])
	}
}

func TestRefundedNegativeRevenue(t *testing.T) {
	e := setup(t)
	id, _ := e.user(t, "direct", "")
	if err := e.rec.Refunded(e.ctx, id, 4900, "USD", "lifetime"); err != nil {
		t.Fatal(err)
	}
	if ev := e.events(t); len(ev) != 1 || ev[0].Name != "refund" || ev[0].Data["revenue"] != -49.0 {
		t.Fatalf("events = %+v", ev)
	}
}

// A payment and a refund arrive in Paddle's webhook, whose User-Agent ("Paddle") Umami's bot check drops with a 200:
// they never carry the request's visitor (the owner's two purchases of 2026-12-05 are missing in Umami).
func TestPaymentsAreNotTheWebhooksVisitor(t *testing.T) {
	e := setup(t)
	id, _ := e.user(t, "direct", "")
	ctx := funnel.WithVisitor(e.ctx, funnel.Visitor{IP: "203.0.113.9", UserAgent: "Paddle"})
	if err := e.rec.Paid(ctx, id, 4900, "USD", "lifetime"); err != nil {
		t.Fatal(err)
	}
	if err := e.rec.Refunded(ctx, id, 4900, "USD", "lifetime"); err != nil {
		t.Fatal(err)
	}
	ev := e.events(t)
	if len(ev) != 2 {
		t.Fatalf("events = %+v", ev)
	}
	for _, s := range ev {
		if s.UA != umami.ServerUserAgent || s.IP != "" {
			t.Errorf("%s sent as User-Agent %q, address %q; want the server's own", s.Name, s.UA, s.IP)
		}
	}
}

func TestUnknownUserIsLoggedNotError(t *testing.T) {
	e := setup(t)
	if err := e.rec.Paid(e.ctx, uuid.New(), 4900, "USD", "lifetime"); err != nil {
		t.Fatalf("Paid of an unknown user = %v, want nil", err)
	}
	if ev := e.events(t); len(ev) != 0 {
		t.Fatalf("events = %v", names(ev))
	}
}

func TestTrackAddsSignedInChannel(t *testing.T) {
	e := setup(t)
	id, _ := e.user(t, "linkedin", "")
	e.rec.Track(e.ctx, &id, umami.Event{URL: "/app/"})
	e.rec.Track(e.ctx, nil, umami.Event{URL: "/"})
	ev := e.events(t)
	if len(ev) != 2 || ev[0].Data["channel"] != "linkedin" || ev[1].Data != nil {
		t.Fatalf("events = %+v", ev)
	}
}
