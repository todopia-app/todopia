//go:build integration

package billing_test

import (
	"bytes"
	"context"
	"errors"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"

	"todopia/server/internal/billing"
	"todopia/server/internal/identity/account"
	"todopia/server/internal/identity/attribution"
	"todopia/server/internal/identity/grant"
	"todopia/server/internal/identity/oauth"
	"todopia/server/internal/identity/session"
	"todopia/server/internal/platform/db/q"
	"todopia/server/internal/platform/mail"
	"todopia/server/internal/platform/site"
)

// Pay first (spec 2027-01-01-two-levels-two-sites §3, ADR 0111): each case of its table.

type outbox struct {
	sent []mail.Message
	fail int
}

func (o *outbox) Send(_ context.Context, m mail.Message) error {
	if o.fail > 0 {
		o.fail--
		return errors.New("mail is down")
	}
	o.sent = append(o.sent, m)
	return nil
}

// first is a server that sells before there is an account.
type first struct {
	*paid
	till site.Till
	dodo *fakeDodo
	mail *outbox
	// beforeCommit runs in the sign-up's transaction, after everything it writes.
	beforeCommit func()
}

// eachTill runs a case at both tills: the rules are the same, only who is paid differs (ADR 0113).
func eachTill(t *testing.T, test func(t *testing.T, f *first)) {
	t.Helper()
	for _, till := range []site.Till{site.Paddle, site.Dodo} {
		t.Run(string(till), func(t *testing.T) { test(t, newFirst(t, till)) })
	}
}

func newFirst(t *testing.T, till site.Till) *first {
	t.Helper()
	f := &first{paid: &paid{env: newEnv(t), paddle: &fakePaddle{emails: map[string]string{"ctm_ana": "Ana@Example.test", "ctm_bea": "bea@example.test"},
		failNext: map[string]int{}}, funnel: &funnelRec{}, logs: &bytes.Buffer{}}, till: till, dodo: newFakeDodo(), mail: &outbox{}}
	srv, dodoSrv := httptest.NewServer(f.paddle), httptest.NewServer(f.dodo)
	t.Cleanup(srv.Close)
	t.Cleanup(dodoSrv.Close)
	cfg := paidConfig
	cfg.APIBase = srv.URL
	dodoCfg := dodoConfig
	dodoCfg.APIBase = dodoSrv.URL
	cfg.Dodo = &dodoCfg
	chill := site.NewChill("https://chill.test", "Chill Planner <hi@chill.test>")
	chill.Till = till
	f.svc = billing.New(billing.Deps{Pool: f.pool, Engine: f.eng, Now: f.clk.now, Config: &cfg, Paddle: billing.PaddleClient(&cfg), Dodo: billing.DodoClient(&dodoCfg),
		Funnel: f.funnel, Log: slog.New(slog.NewTextHandler(f.logs, nil)), Mail: f.mail, PayFirstSite: chill})
	t.Cleanup(func() {
		if l := f.logs.String(); strings.Contains(strings.ToLower(l), "example.test") {
			t.Errorf("a log names an address: %s", l)
		}
	})
	return f
}

// join makes the account of a proved address on the site that sells first, as identity does after the code.
func (f *first) join(email string) uuid.UUID {
	f.t.Helper()
	user, err := f.tryJoin(email)
	if err != nil {
		f.t.Fatal(err)
	}
	return user
}

func (f *first) tryJoin(email string) (uuid.UUID, error) {
	accounts := account.New(account.Deps{Pool: f.pool, Sessions: session.NewStore(f.pool, f.clk.now), Grants: grant.NewStore(f.pool, f.clk.now),
		Site: site.NewChill("https://chill.test", ""),
		CreateWorkspace: func(ctx context.Context, tx pgx.Tx, u uuid.UUID) (uuid.UUID, error) {
			ws, err := f.eng.CreatePersonalWorkspaceTx(ctx, tx, u)
			if err != nil {
				return uuid.Nil, err
			}
			if err = f.svc.StartPayFirstTx(ctx, tx, u, ws); err == nil && f.beforeCommit != nil {
				f.beforeCommit()
			}
			return ws, err
		}, Created: f.svc.Created})
	r, err := accounts.OAuthSignIn(f.ctx, "google", oauth.Claims{Subject: "s-" + email, Email: email}, attribution.Touch{})
	return r.Me.UserID, err
}

// buy opens a checkout in the browser with the cookie claim. txn names it: Paddle's transaction, or our checkout's id at
// Dodo, whose payment is payID(txn).
func (f *first) buy(claim string) (txn, cookie string) {
	f.t.Helper()
	if f.till == site.Dodo {
		s, cookie, err := f.svc.BuyFirstDodo(f.ctx, claim, billing.Page{Origin: "https://chill.test", Language: "de"})
		if err != nil || s.URL == "" || s.Email != "" {
			f.t.Fatalf("BuyFirstDodo = %+v, %v", s, err)
		}
		return f.dodo.last().Metadata["checkout_id"], cookie
	}
	s, cookie, err := f.svc.BuyFirst(f.ctx, claim)
	if err != nil || s.TransactionID == "" || s.Email != "" {
		f.t.Fatalf("BuyFirst = %+v, %v", s, err)
	}
	return s.TransactionID, cookie
}

func (f *first) payID(txn string) string {
	if f.till == site.Dodo {
		return "pay_" + txn
	}
	return txn
}

// paidBy is the till's word that txn was paid by the customer, ready to be processed (again).
func (f *first) paidBy(txn, customer string) func() error {
	f.t.Helper()
	if f.till == site.Dodo {
		return f.dodoEvent("payment.succeeded", f.dodoPayment(txn, customer, "pdt_chill", 999))
	}
	e := f.event("transaction_completed_chill.json", "{{TXN_ID}}", txn, "{{CUSTOMER_ID}}", customer)
	return func() error { return f.svc.Process(f.ctx, e) }
}

func (f *first) pay(txn, customer string) {
	f.t.Helper()
	if err := f.paidBy(txn, customer)(); err != nil {
		f.t.Fatal(err)
	}
}

// back is the till's word that the payment of txn went back in full.
func (f *first) back(txn, adjustment, action string) {
	f.t.Helper()
	if f.till == site.Paddle {
		f.process(f.event("adjustment_refund.json", "{{TXN_ID}}", txn, "{{AMOUNT}}", "999", "{{ACTION}}", action, "{{ADJ_ID}}", adjustment))
		return
	}
	e := f.dodoEvent("refund.succeeded", map[string]any{"refund_id": adjustment, "payment_id": f.payID(txn), "amount": 999, "currency": "USD", "is_partial": false, "status": "succeeded"})
	if action == "chargeback" {
		e = f.dodoEvent("dispute.lost", map[string]any{"dispute_id": adjustment, "payment_id": f.payID(txn), "dispute_status": "dispute_lost"})
	}
	if err := e(); err != nil {
		f.t.Fatal(err)
	}
}

func (f *first) state(cookie, want, email string) {
	f.t.Helper()
	if g, err := f.svc.GuestStateOf(f.ctx, cookie); err != nil || g.State != want || g.Email != email {
		f.t.Fatalf("state = %+v, %v, want %s %q", g, err, want, email)
	}
}

func (f *first) plan(user uuid.UUID, want string) {
	f.t.Helper()
	r, _ := f.ent(user)
	full := r.FullUntil.Valid && r.FullUntil.Time.After(f.clk.now()) || !r.FullUntil.Valid && (!r.AccessUntil.Valid || r.AccessUntil.Time.After(f.clk.now()))
	if got := r.Plan; got != want || full {
		f.t.Fatalf("entitlement = %+v (full %v), want %s without the full version", r, full, want)
	}
}

func (f *first) refunds() []string {
	f.t.Helper()
	if err := f.svc.DrainRefunds(f.ctx); err != nil {
		f.t.Fatal(err)
	}
	return f.asked()
}

// asked are the payments whose refund the till was asked for.
func (f *first) asked() []string {
	f.t.Helper()
	if f.till == site.Dodo {
		if n := len(f.paddle.to(http.MethodPost, "/adjustments")); n != 0 {
			f.t.Fatalf("%d refunds of Dodo's payments were asked of Paddle", n)
		}
		return f.dodo.refunds()
	}
	if n := len(f.dodo.refunds()); n != 0 {
		f.t.Fatalf("%d refunds of Paddle's payments were asked of Dodo", n)
	}
	var out []string
	for _, c := range f.paddle.to(http.MethodPost, "/adjustments") {
		if c.body["action"] != "refund" || c.body["type"] != "full" {
			f.t.Fatalf("adjustment = %v", c.body)
		}
		id, _ := c.body["transaction_id"].(string)
		out = append(out, id)
	}
	return out
}

func TestPaidThenSignedIn(t *testing.T) {
	eachTill(t, func(t *testing.T, f *first) {
		txn, cookie := f.buy("")
		if f.till == site.Dodo {
			if b := f.dodo.last(); b.Customer != nil || b.Currency != "USD" || b.Cart[0].ProductID != "pdt_chill" || b.Cart[0].Amount != 0 || b.ReturnURL != "https://chill.test/app/signin" {
				t.Fatalf("checkout = %+v", b)
			}
		} else if b := f.paddle.to(http.MethodPost, "/transactions")[0].body; b["customer_id"] != nil {
			t.Fatalf("transaction = %v, want no customer", b)
		}
		f.state(cookie, "open", "")
		f.pay(txn, "ctm_ana")
		f.state(cookie, "waiting", "a•••@example.test")
		f.state(strings.Repeat("A", 43), "none", "") // another browser learns nothing
		user := f.join("ana@example.test")
		f.plan(user, "chill")
		f.state(cookie, "taken", "")
		if n := f.count("SELECT count(*) FROM billing_guest_purchase WHERE email IS NOT NULL"); n != 0 {
			t.Fatal("the address is kept after the purchase was taken")
		}
		if got := f.funnel.got(); len(got) != 1 || got[0] != "paid chill 999 USD" {
			t.Fatalf("funnel = %v", got)
		}
		// Refunded afterwards, it is the account's purchase like any other: no access is left.
		f.back(txn, "adj_1", "refund")
		f.plan(user, "trial")
		if got := f.refunds(); len(got) != 0 {
			t.Fatalf("refunds = %v", got)
		}
	})
}

// Nobody else takes it: an account with another address signs up and gets nothing.
func TestPurchaseWaitsForItsAddressAlone(t *testing.T) {
	eachTill(t, func(t *testing.T, f *first) {
		txn, cookie := f.buy("")
		f.pay(txn, "ctm_ana")
		f.plan(f.join("eve@example.test"), "trial")
		f.state(cookie, "waiting", "a•••@example.test")
	})
}

func TestAddressThatHasAnAccount(t *testing.T) {
	eachTill(t, func(t *testing.T, f *first) {
		user := f.join("ana@example.test")
		f.plan(user, "trial")
		txn, cookie := f.buy("")
		f.pay(txn, "ctm_ana")
		f.plan(user, "chill")
		f.state(cookie, "taken", "")
	})
}

// Signed in before the payment's event, under the same address and under another one with the cookie.
func TestPaymentComesAfterTheSignIn(t *testing.T) {
	eachTill(t, func(t *testing.T, f *first) {
		txn, _ := f.buy("")
		ana := f.join("ana@example.test")
		f.pay(txn, "ctm_ana")
		f.plan(ana, "chill")

		txn, cookie := f.buy("")
		cy := f.join("cy@example.test")
		if err := f.svc.Claim(f.ctx, cy, cookie); err != nil {
			t.Fatal(err)
		}
		f.pay(txn, "ctm_bea") // paid as bea, by cy's browser
		f.plan(cy, "chill")
	})
}

// A mistyped address: the cookie brings the purchase to the address that was proved, and only an untaken one.
func TestClaimWithTheCookie(t *testing.T) {
	eachTill(t, func(t *testing.T, f *first) {
		txn, cookie := f.buy("")
		f.pay(txn, "ctm_bea")
		ana, eve := f.join("ana@example.test"), f.join("eve@example.test")
		for _, wrong := range []string{"", "nonsense", strings.Repeat("B", 43)} {
			if err := f.svc.Claim(f.ctx, eve, wrong); err != nil {
				t.Fatal(err)
			}
		}
		f.plan(eve, "trial")
		for range 2 { // again changes nothing
			if err := f.svc.Claim(f.ctx, ana, cookie); err != nil {
				t.Fatal(err)
			}
		}
		f.plan(ana, "chill")
		if err := f.svc.Claim(f.ctx, eve, cookie); err != nil {
			t.Fatal(err)
		}
		f.plan(eve, "trial")
		f.plan(f.join("bea@example.test"), "trial")
	})
}

func TestPaidTwice(t *testing.T) {
	eachTill(t, func(t *testing.T, f *first) {
		// Two tabs of one browser, before any account.
		a, cookie := f.buy("")
		b, same := f.buy(cookie)
		if same != cookie {
			t.Fatal("a second tab lost the first one's cookie")
		}
		f.pay(a, "ctm_ana")
		f.pay(b, "ctm_ana")
		if got := f.refunds(); len(got) != 1 || got[0] != f.payID(b) {
			t.Fatalf("refunds = %v, want the second payment", got)
		}
		user := f.join("ana@example.test")
		f.plan(user, "chill")
		// Once more, signed out, for an account that has it; Paddle fails once and the refund is tried again.
		c, _ := f.buy(cookie)
		f.paddle.failNext["POST /adjustments"] = 1
		f.dodo.fail("/refunds", 2) // the client tries twice by itself
		f.pay(c, "ctm_ana")
		if err := f.svc.DrainRefunds(f.ctx); err == nil {
			t.Fatal("a failed refund was hidden")
		}
		f.clk.add(time.Hour)
		asked := f.refunds()
		if asked[len(asked)-1] != f.payID(c) {
			t.Fatalf("refunds = %v, want %s tried again", asked, c)
		}
		// Paddle's word of the refund takes nothing else.
		f.back(c, "adj_1", "refund")
		f.plan(user, "chill")
		if got := f.refunds(); len(got) != len(asked) {
			t.Fatalf("refunds = %v, want no more", got)
		}
	})
}

func TestRefundedBeforeTheSignIn(t *testing.T) {
	eachTill(t, func(t *testing.T, f *first) {
		a, cookie := f.buy("")
		f.pay(a, "ctm_ana")
		f.back(a, "adj_1", "chargeback")
		f.state(cookie, "none", "")
		// The refund's event before the payment's.
		b, _ := f.buy("")
		f.back(b, "adj_2", "refund")
		f.pay(b, "ctm_ana")
		f.plan(f.join("ana@example.test"), "trial")
	})
}

// Paddle cannot say who paid: an outage is for its retry; a customer it does not know leaves the cookie's way.
func TestPaymentWithoutAnAddress(t *testing.T) {
	eachTill(t, func(t *testing.T, f *first) {
		txn, cookie := f.buy("")
		again := f.paidBy(txn, "ctm_ana")
		if f.till == site.Paddle { // Dodo's event says who paid by itself
			f.paddle.failNext["GET /customers/ctm_ana"] = 1
			if err := again(); err == nil {
				t.Fatal("an outage was acknowledged")
			}
		}
		for range 2 { // and a redelivery
			if err := again(); err != nil {
				t.Fatal(err)
			}
		}
		f.state(cookie, "waiting", "a•••@example.test")

		txn, cookie = f.buy("")
		f.pay(txn, "ctm_nobody")
		f.state(cookie, "waiting", "")
		user := f.join("dan@example.test")
		if err := f.svc.Claim(f.ctx, user, cookie); err != nil {
			t.Fatal(err)
		}
		f.plan(user, "chill")
	})
}

// A checkout this server did not open (Paddle.js by hand on the catalog's price) is paid all the same and waits too.
func TestPaymentOfAnUnknownCheckout(t *testing.T) {
	eachTill(t, func(t *testing.T, f *first) {
		f.pay("by_hand", "ctm_ana")
		f.plan(f.join("ana@example.test"), "chill")
	})
}

// One mail says where to sign in, a few minutes later and only while the purchase waits.
func TestPurchaseMail(t *testing.T) {
	eachTill(t, func(t *testing.T, f *first) {
		drain := func() { f.t.Helper(); _ = f.svc.DrainGuestMails(f.ctx) }
		a, _ := f.buy("")
		f.pay(a, "ctm_ana")
		b, _ := f.buy("")
		f.pay(b, "ctm_bea")
		drain()
		if len(f.mail.sent) != 0 {
			t.Fatal("the mail went at once")
		}
		f.join("bea@example.test")
		f.clk.add(4 * time.Minute)
		f.mail.fail = 1
		drain()
		f.clk.add(time.Hour)
		drain()
		f.clk.add(time.Hour)
		drain()
		if len(f.mail.sent) != 1 {
			t.Fatalf("mails = %+v, want one, to who has not signed in", f.mail.sent)
		}
		m := f.mail.sent[0]
		if !strings.EqualFold(m.To, "ana@example.test") || m.From != "Chill Planner <hi@chill.test>" || !strings.Contains(m.Text, "https://chill.test/app/signin") ||
			strings.Contains(m.Text, "todopia") || strings.Contains(strings.ToLower(m.Text), "ana@") {
			t.Fatalf("mail = %+v", m)
		}
	})
}

// The payment's event comes while the account is being made, its transaction still open: the event waits for it and finds
// the account.
func TestPaymentDuringTheSignUp(t *testing.T) {
	eachTill(t, func(t *testing.T, f *first) {
		txn, _ := f.buy("")
		pay := f.paidBy(txn, "ctm_ana")
		processed := make(chan error, 1)
		f.beforeCommit = func() {
			go func() { processed <- pay() }()
			select {
			case err := <-processed:
				t.Errorf("the event did not wait for the sign-up: %v", err)
				processed <- err
			case <-time.After(300 * time.Millisecond):
			}
		}
		user := f.join("ana@example.test")
		if err := <-processed; err != nil {
			t.Fatal(err)
		}
		f.plan(user, "chill")
	})
}

// The other way round: the payment is being written, and the sign-up waits for it and takes it.
func TestSignUpDuringThePayment(t *testing.T) {
	eachTill(t, func(t *testing.T, f *first) {
		tx, err := f.pool.Begin(f.ctx)
		if err != nil {
			t.Fatal(err)
		}
		defer func() { _ = tx.Rollback(f.ctx) }()
		qs := q.New(tx)
		if err := qs.LockBillingEmail(f.ctx, "Ana@example.test"); err != nil {
			t.Fatal(err)
		}
		if _, err := tx.Exec(f.ctx, `INSERT INTO billing_guest_purchase (paddle_transaction_id, status, email, amount_minor, currency, origin, paid_at, created_at)
		VALUES ('txn_w', 'waiting', 'ana@example.test', 999, 'USD', 'web', now(), now())`); err != nil {
			t.Fatal(err)
		}
		joined := make(chan error, 1)
		var user uuid.UUID
		go func() {
			var err error
			user, err = f.tryJoin("ana@example.test")
			joined <- err
		}()
		select {
		case err := <-joined:
			t.Fatalf("the sign-up did not wait for the payment: %v", err)
		case <-time.After(300 * time.Millisecond):
		}
		if err := tx.Commit(f.ctx); err != nil {
			t.Fatal(err)
		}
		if err := <-joined; err != nil {
			t.Fatal(err)
		}
		f.plan(user, "chill")
	})
}

func TestStaleCheckoutsAreForgotten(t *testing.T) {
	eachTill(t, func(t *testing.T, f *first) {
		txn, _ := f.buy("")
		paid, _ := f.buy("")
		f.pay(paid, "ctm_bea")
		f.clk.add(31 * day)
		if err := f.svc.DrainGuestMails(f.ctx); err != nil {
			t.Fatal(err)
		}
		if n := f.count("SELECT count(*) FROM billing_guest_purchase"); n != 1 {
			t.Fatalf("rows = %d, want the paid one", n)
		}
		f.pay(txn, "ctm_ana") // even so a payment is never lost
		f.plan(f.join("ana@example.test"), "chill")
	})
}
