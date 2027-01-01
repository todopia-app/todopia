//go:build integration

package lifecycle_test

import (
	"context"
	"errors"
	"os"
	"sort"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"google.golang.org/protobuf/types/known/fieldmaskpb"

	"todopia/server/internal/billing"
	"todopia/server/internal/billing/lifecycle"
	"todopia/server/internal/identity/account"
	"todopia/server/internal/identity/attribution"
	"todopia/server/internal/identity/grant"
	"todopia/server/internal/identity/oauth"
	"todopia/server/internal/identity/session"
	"todopia/server/internal/platform/config"
	"todopia/server/internal/platform/db/dbtest"
	"todopia/server/internal/platform/mail"
	pb "todopia/server/internal/platform/pb/todopia/sync/v1"
	"todopia/server/internal/sync/engine"
	"todopia/server/internal/sync/entity"
)

func TestMain(m *testing.M) { os.Exit(dbtest.Main(m)) }

const day = 24 * time.Hour

// unactivatedKinds are the kinds an account that never activated gets over its whole life (no quiet nudges: those
// are for accounts that did).
var unactivatedKinds = []string{lifecycle.KindPersonalHello, lifecycle.KindActivationDay1, lifecycle.KindActivationDay3,
	lifecycle.KindTrialEnding, lifecycle.KindTrialEnded}

var testKey = []byte("lifecycle test key, 32 bytes ok.")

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

type nopPub struct{}

func (nopPub) Publish(uuid.UUID, []*pb.Change) {}
func (nopPub) Reset(uuid.UUID)                 {}

// fakeSender records what it sends; fail makes the next sends fail.
type fakeSender struct {
	mu   sync.Mutex
	sent []mail.Message
	fail int
}

func (s *fakeSender) Send(_ context.Context, m mail.Message) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.fail > 0 {
		s.fail--
		return errors.New("fake: unavailable")
	}
	s.sent = append(s.sent, m)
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

type env struct {
	t     *testing.T
	ctx   context.Context
	pool  *pgxpool.Pool
	clk   *clock
	eng   *engine.Engine
	bill  *billing.Service
	mail  *fakeSender
	loop  *lifecycle.Loop
	start time.Time
}

func newEnv(t *testing.T) *env {
	t.Helper()
	pool := dbtest.Pool(t)
	start := time.Date(2026, 12, 4, 10, 0, 0, 0, time.UTC)
	e := &env{t: t, ctx: context.Background(), pool: pool, clk: &clock{t: start}, mail: &fakeSender{}, start: start}
	e.eng = engine.New(pool, entity.Default(entity.Options{}), nopPub{}, e.clk.now)
	e.bill = billing.New(billing.Deps{Pool: pool, Engine: e.eng, Now: e.clk.now, Config: &config.Billing{Env: "sandbox", TrialDays: 14}})
	e.loop = &lifecycle.Loop{Pool: pool, Mail: e.mail, Offers: e.bill,
		Envelope:     lifecycle.Envelope{From: "Dima from todopia <dima@todopia.example>", ReplyTo: "hello@todopia.app"},
		PublicOrigin: "https://todopia.app", Key: testKey, DailyCap: 60, Now: e.clk.now, Pace: time.Millisecond}
	return e
}

// signUp creates an account the way identity does, with cmd/server's CreateWorkspace hook, at the clock's now.
func (e *env) signUp(email string) (user, ws uuid.UUID) {
	e.t.Helper()
	accounts := account.New(account.Deps{Pool: e.pool, Sessions: session.NewStore(e.pool, e.clk.now), Grants: grant.NewStore(e.pool, e.clk.now),
		CreateWorkspace: func(ctx context.Context, tx pgx.Tx, u uuid.UUID) (uuid.UUID, error) {
			ws, err := e.eng.CreatePersonalWorkspaceTx(ctx, tx, u)
			if err != nil {
				return uuid.Nil, err
			}
			return ws, e.bill.StartTx(ctx, tx, u, ws)
		}})
	res, err := accounts.OAuthSignIn(e.ctx, "google", oauth.Claims{Subject: "sub-" + email, Email: email}, attribution.Touch{})
	if err != nil {
		e.t.Fatal(err)
	}
	// The sign-up's own changes carry the real clock; the tests run on the fake one.
	if _, err := e.pool.Exec(e.ctx, `UPDATE changes SET created_at = $2 WHERE workspace_id = $1`, res.Me.WorkspaceID, e.clk.now()); err != nil {
		e.t.Fatal(err)
	}
	return res.Me.UserID, res.Me.WorkspaceID
}

// tickAt runs the loop twice at t (the second pass must send nothing again).
func (e *env) tickAt(t time.Time) {
	e.t.Helper()
	e.clk.set(t)
	for range 2 {
		if _, err := e.loop.Tick(e.ctx); err != nil {
			e.t.Fatal(err)
		}
	}
}

// kinds are the kinds of the mails sent to addr, by subject → kind through the templates.
func (e *env) kinds(addr string) []string {
	e.t.Helper()
	subjects := map[string]string{}
	for _, k := range lifecycle.Kinds {
		m, err := lifecycle.Compose(k, lifecycle.Envelope{}, lifecycle.Data{UnsubscribeURL: "u"})
		if err != nil {
			e.t.Fatal(err)
		}
		subjects[m.Subject] = k
	}
	var out []string
	for _, m := range e.mail.to(addr) {
		out = append(out, subjects[m.Subject])
	}
	return out
}

func (e *env) status(user uuid.UUID, kind string) (status string, attempts int) {
	e.t.Helper()
	err := e.pool.QueryRow(e.ctx, "SELECT status, attempts FROM lifecycle_mail WHERE user_id = $1 AND kind = $2", user, kind).Scan(&status, &attempts)
	if errors.Is(err, pgx.ErrNoRows) {
		return "", 0
	}
	if err != nil {
		e.t.Fatal(err)
	}
	return status, attempts
}

func equal(a, b []string) bool {
	return strings.Join(a, ",") == strings.Join(b, ",")
}

func TestLoopSendsOnceWithFakeSender(t *testing.T) {
	e := newEnv(t)
	user, _ := e.signUp("a@example.com")
	const addr = "a@example.com"
	trialEnds := e.start.Add(14 * day)

	steps := []struct {
		at   time.Time
		want []string
	}{
		{e.start.Add(29 * time.Minute), nil},
		{e.start.Add(31 * time.Minute), []string{lifecycle.KindPersonalHello}},
		{e.start.Add(day - time.Minute), []string{lifecycle.KindPersonalHello}},
		{e.start.Add(day + time.Minute), []string{lifecycle.KindPersonalHello, lifecycle.KindActivationDay1}},
		{e.start.Add(3*day + time.Minute), []string{lifecycle.KindPersonalHello, lifecycle.KindActivationDay1, lifecycle.KindActivationDay3}},
		{trialEnds.Add(-3*day + time.Minute), []string{lifecycle.KindPersonalHello, lifecycle.KindActivationDay1, lifecycle.KindActivationDay3, lifecycle.KindTrialEnding}},
		{trialEnds.Add(time.Minute), unactivatedKinds},
		{trialEnds.Add(5 * day), unactivatedKinds},
	}
	for _, s := range steps {
		e.tickAt(s.at)
		if got := e.kinds(addr); !equal(got, s.want) {
			t.Fatalf("at +%v: sent %v, want %v", s.at.Sub(e.start), got, s.want)
		}
	}
	for _, k := range unactivatedKinds {
		if st, n := e.status(user, k); st != "sent" || n != 1 {
			t.Errorf("%s: status %q attempts %d, want sent after 1", k, st, n)
		}
	}
	for i, m := range e.mail.to(addr) {
		if m.From != "Dima from todopia <dima@todopia.example>" || m.ReplyTo != "hello@todopia.app" || m.HTML != "" {
			t.Errorf("%q: From %q Reply-To %q HTML %q", m.Subject, m.From, m.ReplyTo, m.HTML)
		}
		if want := "lifecycle/" + user.String() + "/" + unactivatedKinds[i]; m.IdempotencyKey != want {
			t.Errorf("%q: Idempotency-Key %q, want %q", m.Subject, m.IdempotencyKey, want)
		}
	}
	// The personal and activation mail carry the account's opt-out; the trial notices Lifetime Pro at the offer's
	// price, seats left and next price at send time ($49, 25 left, then $59 at none sold).
	sent := e.mail.to(addr)
	link := lifecycle.UnsubscribeURL("https://todopia.app", testKey, user)
	for i, k := range unactivatedKinds {
		hasLink := strings.Contains(sent[i].Text, link) && sent[i].Headers["List-Unsubscribe"] == "<"+link+">"
		if hasLink != lifecycle.Unsubscribable(k) {
			t.Errorf("%s: opt-out link %v", k, hasLink)
		}
	}
	if !strings.Contains(sent[3].Text, "- Lifetime Pro: $49 once, yours for good. 25 left at this price, then $59.\n") {
		t.Errorf("trial ending:\n%s", sent[3].Text)
	}
}

func TestLoopRetriesThenDrops(t *testing.T) {
	e := newEnv(t)
	user, _ := e.signUp("a@example.com")
	e.mail.fail = 2
	at := e.start.Add(31 * time.Minute)
	// A failed send holds its claim's lease: the next tick leaves it alone, the first after the lease tries again.
	e.clk.set(at)
	if _, err := e.loop.Tick(e.ctx); err != nil {
		t.Fatal(err)
	}
	e.clk.set(at.Add(time.Minute))
	if _, err := e.loop.Tick(e.ctx); err != nil {
		t.Fatal(err)
	}
	if st, n := e.status(user, lifecycle.KindPersonalHello); st != "pending" || n != 1 {
		t.Fatalf("within the lease: status %q attempts %d, want pending after 1", st, n)
	}
	for i := 1; i <= 2; i++ {
		e.clk.set(at.Add(time.Duration(i) * (lifecycle.DefaultLease + time.Minute)))
		if _, err := e.loop.Tick(e.ctx); err != nil {
			t.Fatal(err)
		}
	}
	if st, n := e.status(user, lifecycle.KindPersonalHello); st != "sent" || n != 3 || len(e.mail.to("a@example.com")) != 1 {
		t.Fatalf("after two failures: status %q attempts %d, sent %d", st, n, len(e.mail.to("a@example.com")))
	}

	other, _ := e.signUp("b@example.com")
	e.mail.fail = 3
	at = e.clk.now().Add(31 * time.Minute)
	for i := range 4 {
		e.clk.set(at.Add(time.Duration(i) * (lifecycle.DefaultLease + time.Minute)))
		if _, err := e.loop.Tick(e.ctx); err != nil {
			t.Fatal(err)
		}
	}
	if st, n := e.status(other, lifecycle.KindPersonalHello); st != "dropped" || n != lifecycle.MaxAttempts || len(e.mail.to("b@example.com")) != 0 {
		t.Fatalf("after three failures: status %q attempts %d, sent %d", st, n, len(e.mail.to("b@example.com")))
	}
}

func TestLoopDailyCap(t *testing.T) {
	e := newEnv(t)
	e.loop.DailyCap = 1
	a, _ := e.signUp("a@example.com")
	b, _ := e.signUp("b@example.com")
	// Both personal mails due: the first goes, the second is skipped for good.
	e.tickAt(e.start.Add(31 * time.Minute))
	sa, _ := e.status(a, lifecycle.KindPersonalHello)
	sb, _ := e.status(b, lifecycle.KindPersonalHello)
	got := []string{sa, sb}
	sort.Strings(got)
	if !equal(got, []string{"sent", "skipped"}) {
		t.Fatalf("personal under a cap of 1: %v, want one sent, one skipped", got)
	}
	// The next UTC day: both day-1 nudges due, one goes, the other waits for the day after.
	e.tickAt(e.start.Add(day + time.Minute))
	d1a, _ := e.status(a, lifecycle.KindActivationDay1)
	d1b, _ := e.status(b, lifecycle.KindActivationDay1)
	got = []string{d1a, d1b}
	sort.Strings(got)
	if !equal(got, []string{"", "sent"}) {
		t.Fatalf("day 1 under a cap of 1: %v, want one sent, one waiting", got)
	}
	e.tickAt(e.start.Add(2*day + time.Minute))
	d1a, _ = e.status(a, lifecycle.KindActivationDay1)
	d1b, _ = e.status(b, lifecycle.KindActivationDay1)
	if d1a != "sent" || d1b != "sent" {
		t.Fatalf("day 1 the day after: %q, %q, want both sent", d1a, d1b)
	}
}

func TestActivatedAccountGetsNoActivationMail(t *testing.T) {
	e := newEnv(t)
	// "Activated" is the funnel's app_user.activated_at (growth/funnel sets it on the first scheduled task or an
	// import that created rows); the lifecycle reads only that column.
	activate := func(user uuid.UUID) {
		if _, err := e.pool.Exec(e.ctx, `UPDATE app_user SET activated_at = $2 WHERE id = $1`, user, e.start.Add(time.Hour)); err != nil {
			t.Fatal(err)
		}
	}
	activated, _ := e.signUp("activated@example.com")
	activate(activated)
	idle, _ := e.signUp("idle@example.com")

	e.tickAt(e.start.Add(day + time.Minute))
	e.tickAt(e.start.Add(3*day + time.Minute))
	for _, u := range []struct {
		id   uuid.UUID
		addr string
		want []string
	}{
		{activated, "activated@example.com", []string{lifecycle.KindPersonalHello}},
		{idle, "idle@example.com", []string{lifecycle.KindPersonalHello, lifecycle.KindActivationDay1, lifecycle.KindActivationDay3}},
	} {
		if got := e.kinds(u.addr); !equal(got, u.want) {
			t.Errorf("%s: sent %v, want %v", u.addr, got, u.want)
		}
		if u.id == activated {
			for _, k := range []string{lifecycle.KindActivationDay1, lifecycle.KindActivationDay3} {
				if st, _ := e.status(u.id, k); st != "dropped" {
					t.Errorf("%s %s: status %q, want dropped", u.addr, k, st)
				}
			}
		}
	}
}

func TestPaidAccountGetsNoTrialMail(t *testing.T) {
	e := newEnv(t)
	paid, _ := e.signUp("paid@example.com")
	if err := e.bill.GrantLifetime(e.ctx, "paid@example.com"); err != nil {
		t.Fatal(err)
	}
	trialEnds := e.start.Add(14 * day)
	for _, at := range []time.Time{e.start.Add(31 * time.Minute), e.start.Add(day + time.Minute), e.start.Add(3*day + time.Minute),
		trialEnds.Add(-3*day + time.Minute), trialEnds.Add(time.Minute)} {
		e.tickAt(at)
	}
	if got := e.kinds("paid@example.com"); !equal(got, []string{lifecycle.KindPersonalHello}) {
		t.Fatalf("a Lifetime account got %v, want only the personal mail", got)
	}
	for _, k := range []string{lifecycle.KindActivationDay1, lifecycle.KindActivationDay3, lifecycle.KindTrialEnding, lifecycle.KindTrialEnded} {
		if st, _ := e.status(paid, k); st != "dropped" {
			t.Errorf("%s: status %q, want dropped", k, st)
		}
	}
}

func TestReconciledAccountGetsOnlyTrialMail(t *testing.T) {
	e := newEnv(t)
	// An account from before billing: its billing_account comes from the start's reconcile (source reconcile).
	user := uuid.New()
	if _, err := e.pool.Exec(e.ctx, "INSERT INTO app_user (id, email) VALUES ($1, 'old@example.com')", user); err != nil {
		t.Fatal(err)
	}
	if _, err := e.eng.CreatePersonalWorkspace(e.ctx, user); err != nil {
		t.Fatal(err)
	}
	if err := e.bill.Reconcile(e.ctx); err != nil {
		t.Fatal(err)
	}
	trialEnds := e.start.Add(14 * day)
	for _, at := range []time.Time{e.start.Add(31 * time.Minute), e.start.Add(day + time.Minute), e.start.Add(3*day + time.Minute),
		trialEnds.Add(-3*day + time.Minute), trialEnds.Add(time.Minute)} {
		e.tickAt(at)
	}
	if got := e.kinds("old@example.com"); !equal(got, []string{lifecycle.KindTrialEnding, lifecycle.KindTrialEnded}) {
		t.Fatalf("a reconciled account got %v, want only the trial notices", got)
	}
}

func TestUnsubscribedGetsOnlyTrialNotices(t *testing.T) {
	e := newEnv(t)
	user, _ := e.signUp("a@example.com")
	u := &lifecycle.Unsubscriber{DB: e.pool, Key: testKey}
	if err := u.Unsubscribe(e.ctx, lifecycle.Token(testKey, user)); err != nil {
		t.Fatal(err)
	}
	if err := u.Unsubscribe(e.ctx, "forged"); !errors.Is(err, lifecycle.ErrBadToken) {
		t.Fatalf("a forged token: %v, want ErrBadToken", err)
	}
	trialEnds := e.start.Add(14 * day)
	for _, at := range []time.Time{e.start.Add(31 * time.Minute), e.start.Add(day + time.Minute), e.start.Add(3*day + time.Minute),
		trialEnds.Add(-3*day + time.Minute), trialEnds.Add(time.Minute)} {
		e.tickAt(at)
	}
	if got := e.kinds("a@example.com"); !equal(got, []string{lifecycle.KindTrialEnding, lifecycle.KindTrialEnded}) {
		t.Fatalf("an unsubscribed account got %v, want only the trial notices", got)
	}
}

func TestLateMailDropped(t *testing.T) {
	e := newEnv(t)
	user, _ := e.signUp("a@example.com")
	// The server was away for four days: the personal and day-1 mail are more than two days late.
	e.tickAt(e.start.Add(4 * day))
	if got := e.kinds("a@example.com"); !equal(got, []string{lifecycle.KindActivationDay3}) {
		t.Fatalf("after four days away: sent %v, want only day 3", got)
	}
	for _, k := range []string{lifecycle.KindPersonalHello, lifecycle.KindActivationDay1} {
		if st, _ := e.status(user, k); st != "dropped" {
			t.Errorf("%s: %q, want dropped", k, st)
		}
	}
}

func TestDay1NotSentOnceDay3IsDue(t *testing.T) {
	e := newEnv(t)
	user, _ := e.signUp("a@example.com")
	// The server was away from sign-up until day 3 came due: day 3 goes, day 1 does not go right before it.
	e.tickAt(e.start.Add(3 * day))
	if got := e.kinds("a@example.com"); !equal(got, []string{lifecycle.KindActivationDay3}) {
		t.Fatalf("at day 3: sent %v, want only day 3", got)
	}
	if st, _ := e.status(user, lifecycle.KindActivationDay1); st != "dropped" {
		t.Errorf("day 1: %q, want dropped", st)
	}
}

func TestConcurrentTicksSendOnce(t *testing.T) {
	e := newEnv(t)
	e.signUp("a@example.com")
	e.signUp("b@example.com")
	second := *e.loop // another server's loop on the same database
	trialEnds := e.start.Add(14 * day)
	for _, at := range []time.Time{e.start.Add(31 * time.Minute), e.start.Add(day + time.Minute), e.start.Add(3*day + time.Minute),
		trialEnds.Add(-3*day + time.Minute), trialEnds.Add(time.Minute)} {
		e.clk.set(at)
		start := make(chan struct{})
		errs := make(chan error, 2)
		for _, l := range []*lifecycle.Loop{e.loop, &second} {
			go func() {
				<-start
				_, err := l.Tick(e.ctx)
				errs <- err
			}()
		}
		close(start)
		for range 2 {
			if err := <-errs; err != nil {
				t.Fatal(err)
			}
		}
	}
	for _, addr := range []string{"a@example.com", "b@example.com"} {
		if got := e.kinds(addr); !equal(got, unactivatedKinds) {
			t.Errorf("%s: sent %v, want one mail per kind", addr, got)
		}
	}
}

// activate sets the funnel's activated_at for user; seen sets the last activity of all its sessions.
func (e *env) activate(user uuid.UUID) {
	e.t.Helper()
	if _, err := e.pool.Exec(e.ctx, `UPDATE app_user SET activated_at = $2 WHERE id = $1`, user, e.start); err != nil {
		e.t.Fatal(err)
	}
}

func (e *env) seen(user uuid.UUID, at time.Time) {
	e.t.Helper()
	if _, err := e.pool.Exec(e.ctx, `UPDATE session SET last_seen_at = $2 WHERE user_id = $1`, user, at); err != nil {
		e.t.Fatal(err)
	}
}

// quietKinds are the quiet nudges sent to addr, in order.
func (e *env) quietKinds(addr string) []string {
	var out []string
	for _, k := range e.kinds(addr) {
		if strings.HasPrefix(k, "quiet_") {
			out = append(out, k)
		}
	}
	return out
}

func TestQuietNudges(t *testing.T) {
	e := newEnv(t)
	a, _ := e.signUp("a@example.com") // opened the app once, then never again
	b, _ := e.signUp("b@example.com") // opens it every day
	c, _ := e.signUp("c@example.com") // comes back on day 5 only
	for _, u := range []uuid.UUID{a, b, c} {
		e.activate(u)
		e.seen(u, e.start.Add(time.Hour))
	}
	for h := 1; h <= 10*24; h++ {
		at := e.start.Add(time.Duration(h) * time.Hour)
		if h%24 == 0 {
			e.seen(b, at)
		}
		if h == 5*24 {
			e.seen(c, at)
		}
		e.tickAt(at)
	}
	for _, tc := range []struct {
		addr string
		want []string
	}{
		{"a@example.com", []string{lifecycle.KindQuietDay3, lifecycle.KindQuietDay6, lifecycle.KindQuietDay9}},
		{"b@example.com", nil},
		{"c@example.com", []string{lifecycle.KindQuietDay3, lifecycle.KindQuietDay9}},
	} {
		if got := e.quietKinds(tc.addr); !equal(got, tc.want) {
			t.Errorf("%s: quiet nudges %v, want %v", tc.addr, got, tc.want)
		}
	}
	// The nudges' links carry their own UTM, the kind as the campaign (the funnel tells their visits apart); the
	// hello's link stays plain.
	var tagged, plain int
	kinds := e.kinds("a@example.com")
	for i, m := range e.mail.to("a@example.com") {
		switch {
		case strings.Contains(m.Text, "https://todopia.app/app?utm_source=email&utm_medium=nudge&utm_campaign="+kinds[i]+"\n"):
			tagged++
		case strings.Contains(m.Text, "utm_"):
			t.Errorf("a: %q carries another UTM:\n%s", m.Subject, m.Text)
		default:
			plain++
		}
	}
	if tagged != 3 || plain != 1 {
		t.Errorf("a: %d mails with the nudge link, %d without, want 3 (the nudges) and 1 (the hello)", tagged, plain)
	}
	if st, _ := e.status(c, lifecycle.KindQuietDay6); st != "dropped" {
		t.Errorf("c quiet_day6: %q, want dropped (seen on day 5)", st)
	}
	if st, _ := e.status(b, lifecycle.KindQuietDay3); st != "dropped" {
		t.Errorf("b quiet_day3: %q, want dropped", st)
	}
}

func TestQuietNudgeGap(t *testing.T) {
	e := newEnv(t)
	u, _ := e.signUp("a@example.com")
	e.activate(u)
	e.seen(u, e.start)
	// Day 3 goes 30 s late: day 6 still goes at its time, a full 48 h on.
	e.tickAt(e.start.Add(3*day + 30*time.Second))
	e.tickAt(e.start.Add(6 * day))
	if got := e.quietKinds("a@example.com"); !equal(got, []string{lifecycle.KindQuietDay3, lifecycle.KindQuietDay6}) {
		t.Fatalf("sent %v, want day 3 and day 6", got)
	}
}

func TestQuietNudgeGapAfterOutage(t *testing.T) {
	e := newEnv(t)
	u, _ := e.signUp("a@example.com")
	e.activate(u)
	e.seen(u, e.start)
	// The server was away: day 3 goes two days late, right before day 6 is due. Day 6 waits out the gap, not
	// back to back.
	e.tickAt(e.start.Add(5 * day))
	e.tickAt(e.start.Add(6 * day))
	if got := e.quietKinds("a@example.com"); !equal(got, []string{lifecycle.KindQuietDay3}) {
		t.Fatalf("a day after day 3: sent %v, want only day 3", got)
	}
	e.tickAt(e.start.Add(7 * day))
	if got := e.quietKinds("a@example.com"); !equal(got, []string{lifecycle.KindQuietDay3, lifecycle.KindQuietDay6}) {
		t.Fatalf("two days after day 3: sent %v, want day 3 and day 6", got)
	}
}

func TestQuietEditsCountAsActivity(t *testing.T) {
	e := newEnv(t)
	u, ws := e.signUp("a@example.com")
	e.activate(u)
	// The session is five days stale (a tab open over a WebSocket makes no HTTP request), but the client pushed an
	// edit an hour before day 3 (applied_mutation: only client pushes write it). Its change row is moved back to the
	// sign-up, so only the push itself tells the user was there.
	e.seen(u, e.start.Add(-2*day))
	e.push(u, ws)
	e.exec(`UPDATE changes SET created_at = $2 WHERE workspace_id = $1`, ws, e.start)
	e.exec(`UPDATE applied_mutation SET created_at = $2 WHERE workspace_id = $1`, ws, e.start.Add(3*day-time.Hour))
	e.tickAt(e.start.Add(3 * day))
	if got := e.quietKinds("a@example.com"); len(got) != 0 {
		t.Fatalf("sent %v, want no quiet nudge after a recent edit", got)
	}
	if st, _ := e.status(u, lifecycle.KindQuietDay3); st != "dropped" {
		t.Errorf("quiet_day3: %q, want dropped", st)
	}
}

// The server writes changes of its own (a calendar sync every few minutes, the entitlement, the one-click
// unsubscribe): they are not the user opening the app, so a calendar user still gets a nudge.
func TestQuietServerChangesDoNotCountAsActivity(t *testing.T) {
	e := newEnv(t)
	u, ws := e.signUp("a@example.com")
	e.activate(u)
	e.seen(u, e.start.Add(-2*day))
	var settings uuid.UUID
	if err := e.pool.QueryRow(e.ctx, `SELECT id FROM user_settings WHERE user_id = $1`, u).Scan(&settings); err != nil {
		t.Fatal(err)
	}
	if err := e.eng.ApplySystem(entity.WithActor(e.ctx, u), ws, []*pb.Mutation{{
		Entity: pb.EntityKind_ENTITY_KIND_USER_SETTINGS, Id: settings.String(), Op: pb.Op_OP_UPDATE,
		Mask:  &fieldmaskpb.FieldMask{Paths: []string{"weekly_report_off"}},
		Patch: &pb.Mutation_UserSettings{UserSettings: &pb.UserSettings{WeeklyReportOff: true}},
	}}); err != nil {
		t.Fatal(err)
	}
	e.exec(`UPDATE changes SET created_at = $3 WHERE workspace_id = $1 AND sync_id = $2`, ws, e.lastSyncID(ws), e.start.Add(3*day-time.Hour))
	e.tickAt(e.start.Add(3 * day))
	if got := e.quietKinds("a@example.com"); !equal(got, []string{lifecycle.KindQuietDay3}) {
		t.Fatalf("sent %v, want quiet_day3 despite a server change an hour before", got)
	}
}

// push applies a client edit of user's settings (a client push, as a sync WebSocket's).
func (e *env) push(user, ws uuid.UUID) {
	e.t.Helper()
	var settings uuid.UUID
	if err := e.pool.QueryRow(e.ctx, `SELECT id FROM user_settings WHERE user_id = $1`, user).Scan(&settings); err != nil {
		e.t.Fatal(err)
	}
	res, err := e.eng.Apply(e.ctx, ws, user, []*pb.Mutation{{
		ClientMutId: uuid.NewString(), Entity: pb.EntityKind_ENTITY_KIND_USER_SETTINGS, Id: settings.String(), Op: pb.Op_OP_UPDATE,
		Mask:  &fieldmaskpb.FieldMask{Paths: []string{"week_start"}},
		Patch: &pb.Mutation_UserSettings{UserSettings: &pb.UserSettings{WeekStart: 2}},
	}})
	if err != nil {
		e.t.Fatal(err)
	}
	if len(res) != 1 || res[0].GetAck() == nil {
		e.t.Fatalf("push: %v", res)
	}
}

func (e *env) exec(sql string, args ...any) {
	e.t.Helper()
	if _, err := e.pool.Exec(e.ctx, sql, args...); err != nil {
		e.t.Fatal(err)
	}
}

func (e *env) lastSyncID(ws uuid.UUID) int64 {
	e.t.Helper()
	var id int64
	if err := e.pool.QueryRow(e.ctx, `SELECT max(sync_id) FROM changes WHERE workspace_id = $1`, ws).Scan(&id); err != nil {
		e.t.Fatal(err)
	}
	return id
}

// No two retention mails within 24 hours: a quiet nudge due an hour after the weekly report waits out the day, then goes.
func TestQuietNudgeWaitsAfterWeeklyReport(t *testing.T) {
	e := newEnv(t)
	u, _ := e.signUp("a@example.com")
	e.activate(u)
	e.seen(u, e.start)
	report := e.start.Add(3*day - time.Hour)
	e.exec(`INSERT INTO weekly_report (user_id, week_start, status, quiet, attempts, sent_at) VALUES ($1, '2026-11-30', 'sent', false, 1, $2)`, u, report)
	e.tickAt(e.start.Add(3 * day))
	e.tickAt(report.Add(lifecycle.RetentionGap - time.Minute))
	if got := e.quietKinds("a@example.com"); len(got) != 0 {
		t.Fatalf("sent %v within 24 h of the weekly report, want none", got)
	}
	e.tickAt(report.Add(lifecycle.RetentionGap))
	if got := e.quietKinds("a@example.com"); !equal(got, []string{lifecycle.KindQuietDay3}) {
		t.Fatalf("24 h after the weekly report: sent %v, want quiet_day3", got)
	}
}

// pass records a paid year pass of user at paidAt and recomputes the account's access (the chain, ADR 0088).
func (e *env) pass(user uuid.UUID, txn string, paidAt time.Time) {
	e.t.Helper()
	e.exec(`INSERT INTO billing_purchase (paddle_transaction_id, user_id, product, amount_minor, currency, origin, status, created_at)
		VALUES ($1, $2, 'year-pass', 2900, 'USD', 'web', 'paid', $3)`, txn, user, paidAt)
	if err := e.bill.Recompute(e.ctx, user); err != nil {
		e.t.Fatal(err)
	}
}

func (e *env) passMails(addr string) []mail.Message {
	var out []mail.Message
	for _, m := range e.mail.to(addr) {
		if k := e.kindOf(m.Subject); k == lifecycle.KindPassEnding || k == lifecycle.KindPassEnded {
			out = append(out, m)
		}
	}
	return out
}

func (e *env) kindOf(subject string) string {
	e.t.Helper()
	for _, k := range lifecycle.Kinds {
		m, err := lifecycle.Compose(k, lifecycle.Envelope{}, lifecycle.Data{UnsubscribeURL: "u"})
		if err != nil {
			e.t.Fatal(err)
		}
		if m.Subject == subject {
			return k
		}
	}
	return ""
}

// Two stacked passes: no "your year ends" at the first pass's end, the pair at the chain's end only.
func TestPassMailOnChainEndOnly(t *testing.T) {
	e := newEnv(t)
	user, _ := e.signUp("stack@example.com")
	paidAt := e.start.Add(day)
	e.pass(user, "txn_a", paidAt)
	e.pass(user, "txn_b", paidAt.Add(time.Hour))
	firstEnd, chainEnd := paidAt.AddDate(1, 0, 0), paidAt.AddDate(2, 0, 0)
	e.tickAt(firstEnd.Add(-lifecycle.PassEndingLead + time.Minute))
	e.tickAt(firstEnd.Add(time.Minute))
	if got := e.passMails("stack@example.com"); len(got) != 0 {
		t.Fatalf("pass mail at the first pass's end: %d, want none", len(got))
	}
	e.tickAt(chainEnd.Add(-lifecycle.PassEndingLead + time.Minute))
	e.tickAt(chainEnd.Add(time.Minute))
	got := e.passMails("stack@example.com")
	if len(got) != 2 || e.kindOf(got[0].Subject) != lifecycle.KindPassEnding || e.kindOf(got[1].Subject) != lifecycle.KindPassEnded {
		t.Fatalf("pass mail at the chain's end = %d, want ending then ended", len(got))
	}
}

// A pass bought after the first year ended moves the end of access: its own pair goes out a year later, with its own
// idempotency key (the mail provider must not fold it into last year's).
func TestPassMailNextYear(t *testing.T) {
	e := newEnv(t)
	user, _ := e.signUp("again@example.com")
	paidAt := e.start.Add(day)
	e.pass(user, "txn_1", paidAt)
	end1 := paidAt.AddDate(1, 0, 0)
	e.tickAt(end1.Add(-lifecycle.PassEndingLead + time.Minute))
	e.tickAt(end1.Add(time.Minute))
	again := end1.Add(2 * day)
	e.clk.set(again)
	e.pass(user, "txn_2", again)
	end2 := again.AddDate(1, 0, 0)
	e.tickAt(end2.Add(-lifecycle.PassEndingLead + time.Minute))
	e.tickAt(end2.Add(time.Minute))
	got := e.passMails("again@example.com")
	if len(got) != 4 {
		t.Fatalf("pass mails = %d, want two pairs", len(got))
	}
	if got[0].IdempotencyKey == got[2].IdempotencyKey {
		t.Fatalf("the two years' ending mails share the idempotency key %q", got[0].IdempotencyKey)
	}
}

// A Lifetime bought during the pass: no pass mail.
func TestPassMailNotAfterLifetime(t *testing.T) {
	e := newEnv(t)
	user, _ := e.signUp("upgrade@example.com")
	paidAt := e.start.Add(day)
	e.pass(user, "txn_p", paidAt)
	if err := e.bill.GrantLifetime(e.ctx, "upgrade@example.com"); err != nil {
		t.Fatal(err)
	}
	end := paidAt.AddDate(1, 0, 0)
	e.tickAt(end.Add(-lifecycle.PassEndingLead + time.Minute))
	e.tickAt(end.Add(time.Minute))
	if got := e.passMails("upgrade@example.com"); len(got) != 0 {
		t.Fatalf("pass mail after a Lifetime: %d, want none", len(got))
	}
}

// The mail's words are todopia's: an account made on the other site gets none of it, whatever its state (ADR 0111).
func TestAccountOfAnotherSiteGetsNoMail(t *testing.T) {
	e := newEnv(t)
	user, _ := e.signUp("chill@example.test")
	e.exec(`UPDATE app_user SET site = 'chill' WHERE id = $1`, user)
	start := e.clk.now()
	for d := range 20 {
		e.tickAt(start.Add(time.Duration(d) * 24 * time.Hour))
	}
	if got := e.kinds("chill@example.test"); len(got) != 0 {
		t.Fatalf("mail = %v, want none", got)
	}
}
