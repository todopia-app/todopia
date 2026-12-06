//go:build integration

package connect_test

import (
	"bytes"
	"context"
	"net/http"
	"net/url"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/jackc/pgx/v5/pgxpool"
	"google.golang.org/protobuf/types/known/fieldmaskpb"
	"google.golang.org/protobuf/types/known/timestamppb"

	"todopia/server/internal/calendars/connect"
	"todopia/server/internal/calendars/google"
	"todopia/server/internal/calendars/google/googletest"
	"todopia/server/internal/platform/db/dbtest"
	"todopia/server/internal/platform/db/q"
	pb "todopia/server/internal/platform/pb/todopia/sync/v1"
	"todopia/server/internal/platform/secretbox"
	"todopia/server/internal/sync/engine"
	"todopia/server/internal/sync/entity"
)

func TestMain(m *testing.M) { os.Exit(dbtest.Main(m)) }

type dueJobs struct{ accounts []uuid.UUID }

func (d *dueJobs) MakeDue(_ context.Context, account uuid.UUID) error {
	d.accounts = append(d.accounts, account)
	return nil
}

type env struct {
	t     *testing.T
	ctx   context.Context
	pool  *pgxpool.Pool
	qs    *q.Queries
	eng   *engine.Engine
	g     *googletest.Server
	box   *secretbox.Box
	svc   *connect.Service
	jobs  *dueJobs
	user  uuid.UUID
	ws    uuid.UUID
	clock time.Time
}

func pgu(u uuid.UUID) pgtype.UUID { return pgtype.UUID{Bytes: u, Valid: true} }

func newEnv(t *testing.T) *env {
	t.Helper()
	ctx := context.Background()
	pool := dbtest.Pool(t)
	e := &env{t: t, ctx: ctx, pool: pool, qs: q.New(pool), g: googletest.New(t), jobs: &dueJobs{},
		clock: time.Date(2026, 11, 27, 10, 0, 0, 0, time.UTC)}
	e.eng = engine.New(pool, entity.Default(entity.Options{}), nil, func() time.Time { return e.clock })
	e.user, e.ws = e.newUser("ada@example.com")
	box, err := secretbox.New(map[string][]byte{"k1": bytes.Repeat([]byte{1}, 32)}, "k1")
	if err != nil {
		t.Fatal(err)
	}
	e.box = box
	e.svc = connect.New(connect.Config{
		Pool: pool, Engine: e.eng, Box: box, Jobs: e.jobs, Now: func() time.Time { return e.clock },
		ClientID: "client-id", ClientSecret: "client-secret", RedirectURL: "https://todopia.test/api/calendars/google/callback",
		AuthURL: e.g.AuthURL(), TokenURL: e.g.TokenURL(), Issuer: e.g.URL(), JWKSURL: e.g.JWKSURL(),
	})
	return e
}

func (e *env) newUser(email string) (uuid.UUID, uuid.UUID) {
	e.t.Helper()
	u := uuid.New()
	if _, err := e.qs.CreateUser(e.ctx, q.CreateUserParams{ID: pgu(u), Email: email}); err != nil {
		e.t.Fatal(err)
	}
	ws, err := e.eng.CreatePersonalWorkspace(e.ctx, u)
	if err != nil {
		e.t.Fatal(err)
	}
	return u, ws
}

// consent runs Begin, follows Google's redirect like a browser and returns the callback's state,
// code and error parameters.
func (e *env) consent(user, ws uuid.UUID) (state, code, gErr string) {
	e.t.Helper()
	auth, err := e.svc.Begin(e.ctx, user, ws)
	if err != nil {
		e.t.Fatal(err)
	}
	u, _ := url.Parse(auth)
	qv := u.Query()
	if qv.Get("access_type") != "offline" || !strings.Contains(qv.Get("prompt"), "consent") || qv.Get("code_challenge_method") != "S256" ||
		!strings.Contains(qv.Get("scope"), google.ScopeCalendar) || !strings.Contains(qv.Get("prompt"), "select_account") {
		e.t.Fatalf("auth url = %s", auth)
	}
	c := &http.Client{CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	req, err := http.NewRequestWithContext(e.ctx, http.MethodGet, auth, nil)
	if err != nil {
		e.t.Fatal(err)
	}
	resp, err := c.Do(req)
	if err != nil {
		e.t.Fatal(err)
	}
	_ = resp.Body.Close()
	back, _ := url.Parse(resp.Header.Get("Location"))
	return back.Query().Get("state"), back.Query().Get("code"), back.Query().Get("error")
}

func (e *env) connect(user, ws uuid.UUID) connect.Result {
	e.t.Helper()
	st, code, gErr := e.consent(user, ws)
	r, err := e.svc.Finish(e.ctx, user, st, code, gErr)
	if err != nil {
		e.t.Fatal(err)
	}
	return r
}

func (e *env) accounts(user uuid.UUID) []q.CalendarAccount {
	e.t.Helper()
	snap, err := e.eng.Bootstrap(e.ctx, e.ws)
	if err != nil {
		e.t.Fatal(err)
	}
	var out []q.CalendarAccount
	for _, a := range snap.CalendarAccounts {
		r, err := e.qs.GetCalendarAccount(e.ctx, pgu(uuid.MustParse(a.Id)))
		if err != nil {
			e.t.Fatal(err)
		}
		if uuid.UUID(r.UserID.Bytes) == user {
			out = append(out, r)
		}
	}
	return out
}

func TestConnectStoresEncryptedToken(t *testing.T) {
	e := newEnv(t)
	if r := e.connect(e.user, e.ws); r != connect.Connected {
		t.Fatalf("result = %s", r)
	}
	accs := e.accounts(e.user)
	if len(accs) != 1 || accs[0].Email != "work@example.com" || accs[0].State != "ok" || accs[0].Provider != "google" {
		t.Fatalf("accounts = %+v", accs)
	}
	acc := uuid.UUID(accs[0].ID.Bytes)
	sec, err := e.qs.GetCalendarAccountSecret(e.ctx, accs[0].ID)
	if err != nil {
		t.Fatal(err)
	}
	if bytes.Contains(sec.RefreshToken, []byte("rt-")) || sec.Subject != "google-sub-1" || !strings.Contains(sec.Scopes, google.ScopeCalendar) {
		t.Fatalf("secret = %q / %q / %q", sec.RefreshToken, sec.Subject, sec.Scopes)
	}
	plain, err := e.box.Open(sec.RefreshToken, sec.TokenKeyID, acc[:])
	if err != nil || !strings.HasPrefix(string(plain), "rt-") {
		t.Fatalf("open = %q, %v", plain, err)
	}
	if len(e.jobs.accounts) != 1 || e.jobs.accounts[0] != acc {
		t.Fatalf("made due = %v", e.jobs.accounts)
	}
	var due int
	if err := e.pool.QueryRow(e.ctx, `SELECT count(*) FROM calendar_job WHERE account_id = $1 AND kind = 'list'`, pgu(acc)).Scan(&due); err != nil || due != 1 {
		t.Fatalf("list jobs = %d, %v", due, err)
	}
	// The delta carries the account, never the token.
	res, err := e.eng.Pull(e.ctx, e.ws, 0, 100)
	if err != nil {
		t.Fatal(err)
	}
	var seen bool
	for _, c := range res.Changes {
		if c.Entity == pb.EntityKind_ENTITY_KIND_CALENDAR_ACCOUNT {
			seen = true
			if strings.Contains(c.String(), "rt-") {
				t.Fatal("the change carries the refresh token")
			}
		}
	}
	if !seen {
		t.Fatal("no account change")
	}
}

func TestConnectSameAccountRefreshes(t *testing.T) {
	e := newEnv(t)
	e.connect(e.user, e.ws)
	first, _ := e.qs.GetCalendarAccountSecret(e.ctx, e.accounts(e.user)[0].ID)
	if r := e.connect(e.user, e.ws); r != connect.Connected {
		t.Fatalf("again = %s", r)
	}
	accs := e.accounts(e.user)
	if len(accs) != 1 {
		t.Fatalf("accounts = %d, want 1", len(accs))
	}
	second, _ := e.qs.GetCalendarAccountSecret(e.ctx, accs[0].ID)
	if bytes.Equal(first.RefreshToken, second.RefreshToken) {
		t.Fatal("the token was not replaced")
	}
	// A broken connection comes back to ok.
	if err := e.eng.ApplySystemFn(e.ctx, e.ws, func(ctx context.Context, tx *engine.SystemTx) error {
		return tx.Apply(ctx, []*pb.Mutation{{Entity: pb.EntityKind_ENTITY_KIND_CALENDAR_ACCOUNT, Id: uuid.UUID(accs[0].ID.Bytes).String(),
			Op: pb.Op_OP_UPDATE, Mask: maskOf("state"), Patch: &pb.Mutation_CalendarAccount{CalendarAccount: &pb.CalendarAccount{
				State: pb.CalendarAccountState_CALENDAR_ACCOUNT_STATE_RECONNECT}}}})
	}); err != nil {
		t.Fatal(err)
	}
	e.connect(e.user, e.ws)
	if a := e.accounts(e.user)[0]; a.State != "ok" {
		t.Fatalf("state after reconnect = %s", a.State)
	}
}

func TestConnectSixthRefused(t *testing.T) {
	e := newEnv(t)
	for i := range 5 {
		e.g.Subject, e.g.Email = "sub-"+string(rune('a'+i)), "w"+string(rune('a'+i))+"@example.com"
		if r := e.connect(e.user, e.ws); r != connect.Connected {
			t.Fatalf("account %d: %s", i, r)
		}
	}
	e.g.Subject = "sub-f"
	if r := e.connect(e.user, e.ws); r != connect.Limit {
		t.Fatalf("sixth = %s, want limit", r)
	}
	// Reconnecting one of the five is no sixth.
	e.g.Subject = "sub-c"
	if r := e.connect(e.user, e.ws); r != connect.Connected {
		t.Fatalf("reconnect at the limit = %s", r)
	}
	if n := len(e.accounts(e.user)); n != 5 {
		t.Fatalf("accounts = %d", n)
	}
}

func TestConnectScopeMissing(t *testing.T) {
	e := newEnv(t)
	e.g.Scopes = "openid email"
	if r := e.connect(e.user, e.ws); r != connect.ScopeMissing {
		t.Fatalf("result = %s", r)
	}
	if n := len(e.accounts(e.user)); n != 0 {
		t.Fatalf("stored %d accounts", n)
	}
}

func TestConnectDenied(t *testing.T) {
	e := newEnv(t)
	e.g.AuthError = "access_denied"
	if r := e.connect(e.user, e.ws); r != connect.Denied {
		t.Fatalf("result = %s", r)
	}
}

func TestConnectAdminBlocked(t *testing.T) {
	e := newEnv(t)
	e.g.AuthError = "admin_policy_enforced"
	if r := e.connect(e.user, e.ws); r != connect.AdminBlocked {
		t.Fatalf("result = %s", r)
	}
}

func TestConnectStateExpired(t *testing.T) {
	e := newEnv(t)
	st, code, _ := e.consent(e.user, e.ws)
	e.clock = e.clock.Add(11 * time.Minute)
	if r, err := e.svc.Finish(e.ctx, e.user, st, code, ""); err != nil || r != connect.Expired {
		t.Fatalf("late = %s, %v", r, err)
	}
	// Single use, and an unknown state is expired too.
	if r, _ := e.svc.Finish(e.ctx, e.user, st, code, ""); r != connect.Expired {
		t.Fatalf("replayed = %s", r)
	}
	if r, _ := e.svc.Finish(e.ctx, e.user, "nope", "x", ""); r != connect.Expired {
		t.Fatalf("unknown = %s", r)
	}
}

func TestConnectStateOtherUser(t *testing.T) {
	e := newEnv(t)
	bob, _ := e.newUser("bob@example.com")
	st, code, _ := e.consent(e.user, e.ws)
	if r, err := e.svc.Finish(e.ctx, bob, st, code, ""); err != nil || r != connect.Expired {
		t.Fatalf("another user's callback = %s, %v", r, err)
	}
	if n := len(e.accounts(e.user)) + len(e.accounts(bob)); n != 0 {
		t.Fatalf("stored %d accounts", n)
	}
}

func TestDisconnectPurgesAndRevokes(t *testing.T) {
	e := newEnv(t)
	e.connect(e.user, e.ws)
	acc := uuid.UUID(e.accounts(e.user)[0].ID.Bytes)
	// A calendar with an event, as the syncer would write them.
	cal, ev := uuid.New(), uuid.New()
	start := e.clock.Add(time.Hour)
	if err := e.eng.ApplySystemFn(e.ctx, e.ws, func(ctx context.Context, tx *engine.SystemTx) error {
		return tx.Apply(ctx, []*pb.Mutation{
			{Entity: pb.EntityKind_ENTITY_KIND_EXTERNAL_CALENDAR, Id: cal.String(), Op: pb.Op_OP_CREATE,
				Mask: maskOf("account_id", "name", "color", "access", "load_state", "sort_key"),
				Patch: &pb.Mutation_ExternalCalendar{ExternalCalendar: &pb.ExternalCalendar{AccountId: acc.String(), Name: "Meetings", Color: "blue",
					Access: pb.CalendarAccess_CALENDAR_ACCESS_OWNER, LoadState: pb.CalendarLoadState_CALENDAR_LOAD_STATE_LOADED, SortKey: "a"}}},
			{Entity: pb.EntityKind_ENTITY_KIND_EXTERNAL_EVENT, Id: ev.String(), Op: pb.Op_OP_CREATE,
				Mask: maskOf("calendar_id", "title", "schedule_kind", "start_at", "end_at", "tz", "response", "kind"),
				Patch: &pb.Mutation_ExternalEvent{ExternalEvent: &pb.ExternalEvent{CalendarId: cal.String(), Title: "Sync",
					ScheduleKind: pb.ScheduleKind_SCHEDULE_KIND_TIMED, StartAt: tsOf(start), EndAt: tsOf(start.Add(time.Hour)), Tz: "UTC",
					Response: pb.EventResponse_EVENT_RESPONSE_NONE, Kind: pb.EventKind_EVENT_KIND_DEFAULT}}},
		})
	}); err != nil {
		t.Fatal(err)
	}
	bob, bobWS := e.newUser("bob@example.com")
	if err := e.svc.Disconnect(e.ctx, bobWS, bob, acc); err != connect.ErrNotFound {
		t.Fatalf("another user's disconnect: %v", err)
	}
	before, _ := e.eng.Pull(e.ctx, e.ws, 0, 1000)
	if err := e.svc.Disconnect(e.ctx, e.ws, e.user, acc); err != nil {
		t.Fatal(err)
	}
	after, err := e.eng.Pull(e.ctx, e.ws, before.ToSyncId, 1000)
	if err != nil {
		t.Fatal(err)
	}
	var kinds []pb.EntityKind
	for _, c := range after.Changes {
		if c.Op != pb.Op_OP_PURGE {
			t.Fatalf("change %v is not a purge", c)
		}
		kinds = append(kinds, c.Entity)
	}
	if len(kinds) != 3 || kinds[0] != pb.EntityKind_ENTITY_KIND_EXTERNAL_EVENT || kinds[1] != pb.EntityKind_ENTITY_KIND_EXTERNAL_CALENDAR ||
		kinds[2] != pb.EntityKind_ENTITY_KIND_CALENDAR_ACCOUNT {
		t.Fatalf("purges = %v", kinds)
	}
	for table, want := range map[string]int{"calendar_revocation": 1, "calendar_account_secret": 0, "calendar_job": 0, "calendar_account": 0} {
		var n int
		if err := e.pool.QueryRow(e.ctx, `SELECT count(*) FROM `+table).Scan(&n); err != nil || n != want {
			t.Fatalf("%s rows = %d (%v), want %d", table, n, err, want)
		}
	}
	if err := e.svc.Disconnect(e.ctx, e.ws, e.user, acc); err != connect.ErrNotFound {
		t.Fatalf("disconnecting twice: %v", err)
	}
	// Nothing of the meetings stays in the change log (spec §5.8, §8): their earlier changes carry no row.
	var kept int
	if err := e.pool.QueryRow(e.ctx, `SELECT count(*) FROM changes WHERE workspace_id = $1 AND entity IN (7, 8, 9) AND row IS NOT NULL`, pgu(e.ws)).Scan(&kept); err != nil || kept != 0 {
		t.Fatalf("change rows with content after the disconnect = %d (%v)", kept, err)
	}
}

func maskOf(p ...string) *fieldmaskpb.FieldMask { return &fieldmaskpb.FieldMask{Paths: p} }

func tsOf(t time.Time) *timestamppb.Timestamp { return timestamppb.New(t) }

// An account without a stored token (worker dev-calendar-seed writes one) is still disconnected:
// its rows are purged and nothing is queued for revocation.
func TestDisconnectWithoutToken(t *testing.T) {
	e := newEnv(t)
	acc, _ := uuid.NewV7()
	if err := e.eng.ApplySystemFn(e.ctx, e.ws, func(ctx context.Context, tx *engine.SystemTx) error {
		return tx.Apply(ctx, []*pb.Mutation{{Entity: pb.EntityKind_ENTITY_KIND_CALENDAR_ACCOUNT, Id: acc.String(), Op: pb.Op_OP_CREATE,
			Mask: maskOf("user_id", "provider", "email", "state"),
			Patch: &pb.Mutation_CalendarAccount{CalendarAccount: &pb.CalendarAccount{UserId: e.user.String(),
				Provider: pb.CalendarProvider_CALENDAR_PROVIDER_GOOGLE, Email: "work@example.com", State: pb.CalendarAccountState_CALENDAR_ACCOUNT_STATE_OK}}}})
	}); err != nil {
		t.Fatal(err)
	}
	if err := e.svc.Disconnect(e.ctx, e.ws, e.user, acc); err != nil {
		t.Fatal(err)
	}
	for table, want := range map[string]int{"calendar_revocation": 0, "calendar_account": 0} {
		var n int
		if err := e.pool.QueryRow(e.ctx, "SELECT count(*) FROM "+table).Scan(&n); err != nil || n != want {
			t.Fatalf("%s rows = %d (%v), want %d", table, n, err, want)
		}
	}
}
