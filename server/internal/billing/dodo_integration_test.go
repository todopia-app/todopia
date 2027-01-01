//go:build integration

package billing_test

import (
	"errors"
	"net/http"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/google/uuid"

	"todopia/server/internal/billing"
	"todopia/server/internal/billing/dodo"
	"todopia/server/internal/platform/site"
)

// What only Dodo's till has (ADR 0113); the cases of a purchase without an account run at both tills (guest_integration_test.go).

var chillPage = billing.Page{Origin: "https://chill.test", Language: "de"}

// open opens a checkout of the account at Dodo and returns its id.
func (f *first) open(user uuid.UUID, product string) string {
	f.t.Helper()
	s, err := f.svc.CheckoutDodo(f.ctx, user, product, chillPage)
	if err != nil || s.URL == "" || s.Environment != "test" || s.TransactionID != "" {
		f.t.Fatalf("CheckoutDodo(%s) = %+v, %v", product, s, err)
	}
	return f.dodo.last().Metadata["checkout_id"]
}

func (f *first) must(event func() error) {
	f.t.Helper()
	if err := event(); err != nil {
		f.t.Fatal(err)
	}
}

// paidAt is a paid event of a checkout, for the product and amount it was opened with unless others are given.
func (f *first) paidAt(checkout, product string, amount int64, change ...func(p map[string]any)) func() error {
	f.t.Helper()
	p := f.dodoPayment(checkout, "ctm_ana", product, amount)
	for _, c := range change {
		c(p)
	}
	return f.dodoEvent("payment.succeeded", p)
}

func (f *first) refundOf(payment, id string, amount int64, partial bool) func() error {
	return f.dodoEvent("refund.succeeded", map[string]any{"refund_id": id, "payment_id": payment, "amount": amount, "currency": "USD", "is_partial": partial, "status": "succeeded"})
}

func (f *first) planIs(user uuid.UUID, want string) {
	f.t.Helper()
	if r, _ := f.ent(user); r.Plan != want {
		f.t.Fatalf("plan = %s, want %s", r.Plan, want)
	}
}

// failed checks that the logs have an error since the last look.
func (f *first) failed(want bool) {
	f.t.Helper()
	if got := strings.Contains(f.logs.String(), "level=ERROR"); got != want {
		f.t.Fatalf("an error in the log = %v, want %v: %s", got, want, f.logs)
	}
	f.logs.Reset()
}

// The upgrade's amount is the server's, in cents, and each refund takes back what its own payment gave.
func TestDodoUpgrade(t *testing.T) {
	f := newFirst(t, site.Dodo)
	user := f.join("ana@example.test")
	chill := f.open(user, "chill")
	if c := f.dodo.last(); c.Cart[0].ProductID != "pdt_chill" || c.Cart[0].Amount != 0 || c.Customer == nil || c.Customer.Email != "ana@example.test" || c.ReturnURL != "https://chill.test/app/" {
		t.Fatalf("checkout = %+v", c)
	}
	f.must(f.paidAt(chill, "pdt_chill", 999))
	f.plan(user, "chill")
	if _, err := f.svc.CheckoutDodo(f.ctx, user, "chill", chillPage); !errors.Is(err, billing.ErrHasChill) {
		t.Fatalf("a second Chill = %v, want ErrHasChill", err)
	}
	f.sellLifetimes(25) // the second step: $59
	full := f.open(user, "lifetime")
	if c := f.dodo.last(); c.Cart[0].ProductID != "pdt_full" || c.Cart[0].Amount != 5900-999 {
		t.Fatalf("the upgrade = %+v, want 4901", c.Cart)
	}
	paid := f.paidAt(full, "pdt_full", 4901)
	f.must(paid)
	f.must(paid) // the same event again
	f.planIs(user, "lifetime")
	if n := f.sold(); n != 26 {
		t.Fatalf("founders = %d, want 26", n)
	}
	f.failed(false)

	f.must(f.refundOf("pay_"+full, "ref_part", 100, true))
	f.planIs(user, "lifetime")
	f.must(f.refundOf("pay_"+full, "ref_full", 4901, false))
	f.plan(user, "chill")
	if n := f.sold(); n != 25 {
		t.Fatalf("founders after the refund = %d, want the seat back", n)
	}
	f.must(f.refundOf("pay_"+chill, "ref_chill", 999, false))
	f.plan(user, "trial")
}

// A person may own things from both tills: Chill of one takes its price off the other's Lifetime, and equal ids never meet.
func TestTwoTillsOneAccount(t *testing.T) {
	f := newFirst(t, site.Dodo)
	user := f.join("ana@example.test")
	f.buyChill(user, "pay_same") // at Paddle
	full := f.open(user, "lifetime")
	if got := f.dodo.last().Cart[0].Amount; got != 4900-999 {
		t.Fatalf("the upgrade at Dodo from a Chill at Paddle = %d, want 3901", got)
	}
	f.must(f.paidAt(full, "pdt_full", 3901))
	f.planIs(user, "lifetime")
	f.failed(false)

	// Dodo's word about a payment with the same id as Paddle's transaction is not about it.
	f.must(f.refundOf("pay_same", "ref_1", 999, false))
	f.must(f.refundOf("pay_"+full, "ref_2", 3901, false))
	f.plan(user, "chill")
	// Paddle's own is, and the upgrade standing on it would be named.
	full = f.open(user, "lifetime")
	f.must(f.paidAt(full, "pdt_full", 3901))
	f.failed(false)
	f.process(f.event("adjustment_refund.json", "{{TXN_ID}}", "pay_same", "{{AMOUNT}}", "999"))
	f.planIs(user, "lifetime")
	f.failed(true)

	// The other way: Chill at Dodo, the Lifetime at Paddle.
	bea := f.join("bea@example.test")
	f.must(f.paidAt(f.open(bea, "chill"), "pdt_chill", 999))
	if _, err := f.svc.Checkout(f.ctx, bea, "lifetime"); err != nil {
		t.Fatal(err)
	}
	if got := f.amountOf(0); got != "3901" {
		t.Fatalf("the upgrade at Paddle from a Chill at Dodo = %s, want 3901", got)
	}
	tills, err := f.svc.Receipts(f.ctx, user)
	if err != nil || len(tills) != 2 || !slices.Contains(tills, site.Dodo) || !slices.Contains(tills, site.Paddle) {
		t.Fatalf("Receipts = %v, %v, want both", tills, err)
	}
}

// What was paid is compared with what the checkout asked: less, another currency or another product grants nothing and is logged.
func TestDodoPaidWrong(t *testing.T) {
	f := newFirst(t, site.Dodo)
	user := f.join("ana@example.test")
	for name, wrong := range map[string]func(id string) func() error{
		"less":            func(id string) func() error { return f.paidAt(id, "pdt_full", 4899) },
		"another product": func(id string) func() error { return f.paidAt(id, "pdt_chill", 4900) },
		"not ours":        func(id string) func() error { return f.paidAt(id, "pdt_other", 4900) },
		"another currency": func(id string) func() error {
			return f.paidAt(id, "pdt_full", 4900, func(p map[string]any) { p["currency"] = "INR" })
		},
	} {
		f.must(wrong(f.open(user, "lifetime")))
		f.planIs(user, "trial")
		t.Log(name)
		f.failed(true)
	}
	// The "pay what you want" product paid by a link of Dodo's own, for the least it takes: no checkout of ours, no Lifetime.
	f.must(f.paidAt(uuid.NewString(), "pdt_full", 1000))
	f.planIs(user, "trial")
	f.failed(true)
	// Another account's checkout in the metadata gives that account its thing, never the payer's choice of one.
	if n := f.count("SELECT count(*) FROM billing_purchase"); n != 0 {
		t.Fatalf("%d purchases, want none", n)
	}
}

// A year, and a second payment of the same checkout: nobody bought it here, so a person looks.
func TestDodoYear(t *testing.T) {
	f := newFirst(t, site.Dodo)
	user := f.join("ana@example.test")
	year := f.open(user, "year-pass")
	if c := f.dodo.last(); c.Cart[0].ProductID != "pdt_year" || c.Cart[0].Amount != 0 {
		t.Fatalf("checkout = %+v", c)
	}
	f.must(f.paidAt(year, "pdt_year", 2900))
	r, _ := f.ent(user)
	if r.Plan != "year_pass" || !r.AccessUntil.Time.After(f.clk.now().AddDate(1, 0, -1)) {
		t.Fatalf("a year = %+v", r)
	}
	f.must(f.refundOf("pay_"+year, "ref_1", 2900, false))
	f.planIs(user, "trial")
}

// One checkout paid twice before there is an account: the second payment goes back.
func TestDodoOneCheckoutPaidTwice(t *testing.T) {
	f := newFirst(t, site.Dodo)
	id, cookie := f.buy("")
	f.pay(id, "ctm_ana")
	f.must(f.paidAt(id, "pdt_chill", 999, func(p map[string]any) { p["payment_id"] = "pay_again" }))
	if got := f.refunds(); len(got) != 1 || got[0] != "pay_again" {
		t.Fatalf("refunds = %v, want the second payment", got)
	}
	f.state(cookie, "waiting", "a•••@example.test")
	f.plan(f.join("ana@example.test"), "chill")
}

// The ladder counts the seats of both tills. Two checkouts of the last seat opened at once are both honoured, as at
// Paddle: who has paid the price shown gets it, and then it is closed.
func TestLadderAcrossTills(t *testing.T) {
	f := newFirst(t, site.Dodo)
	f.sellLifetimes(498) // at Paddle
	ana, bea, eve := f.join("ana@example.test"), f.join("bea@example.test"), f.join("eve@example.test")
	f.must(f.paidAt(f.open(eve, "lifetime"), "pdt_full", 14900))
	if n := f.sold(); n != 499 {
		t.Fatalf("founders = %d, want 499", n)
	}
	a, b := f.open(ana, "lifetime"), f.open(bea, "lifetime")
	events := []func() error{f.paidAt(a, "pdt_full", 14900), f.paidAt(b, "pdt_full", 14900)}
	var wg sync.WaitGroup
	errs := make([]error, len(events))
	for i, e := range events {
		wg.Go(func() { errs[i] = e() })
	}
	wg.Wait()
	if err := errors.Join(errs...); err != nil {
		t.Fatal(err)
	}
	f.planIs(ana, "lifetime")
	f.planIs(bea, "lifetime")
	last := f.join("last@example.test")
	if _, err := f.svc.CheckoutDodo(f.ctx, last, "lifetime", chillPage); !errors.Is(err, billing.ErrLifetimeClosed) {
		t.Fatalf("after the last seat = %v, want ErrLifetimeClosed", err)
	}
	if _, err := f.svc.Checkout(f.ctx, last, "lifetime"); !errors.Is(err, billing.ErrLifetimeClosed) {
		t.Fatalf("after the last seat at Paddle = %v, want ErrLifetimeClosed", err)
	}
}

// The business sells other products: their payments, refunds and disputes are no error, and nothing of a buyer is kept.
func TestDodoForeignEvents(t *testing.T) {
	f := newFirst(t, site.Dodo)
	f.must(f.paidAt("elsewhere", "pdt_other", 1400, func(p map[string]any) { p["metadata"] = map[string]any{} }))
	f.must(f.refundOf("pay_elsewhere", "ref_1", 1400, false))
	f.must(f.dodoEvent("dispute.lost", map[string]any{"dispute_id": "dis_1", "payment_id": "pay_elsewhere", "dispute_status": "dispute_lost"}))
	f.must(f.dodoEvent("payout.success", map[string]any{"amount": 1}))
	f.failed(false)
	if n := f.count("SELECT count(*) FROM billing_purchase") + f.count("SELECT count(*) FROM billing_guest_purchase") + f.count("SELECT count(*) FROM billing_refund_outbox"); n != 0 {
		t.Fatalf("%d rows of somebody else's payment", n)
	}
	// Nor is anything of our own buyers in the events.
	id, _ := f.buy("")
	f.pay(id, "ctm_ana")
	if n := f.count("SELECT count(*) FROM billing_event WHERE payload::text ILIKE '%example.test%'"); n != 0 {
		t.Fatal("an event keeps the buyer's address")
	}
}

// A payment tells in itself what went back of it before its refund's own event came; an open dispute takes nothing, a lost one all.
func TestDodoDisputesAndEarlyRefunds(t *testing.T) {
	f := newFirst(t, site.Dodo)
	user := f.join("ana@example.test")
	back := f.open(user, "chill")
	f.must(f.paidAt(back, "pdt_chill", 999, func(p map[string]any) {
		p["refunds"] = []any{map[string]any{"refund_id": "ref_1", "status": "succeeded", "amount": 999, "currency": "USD", "is_partial": false}}
	}))
	f.planIs(user, "trial")
	f.must(f.refundOf("pay_"+back, "ref_1", 999, false))
	f.planIs(user, "trial")

	id := f.open(user, "chill")
	f.must(f.paidAt(id, "pdt_chill", 999))
	dispute := func(status string) {
		f.must(f.dodoEvent("dispute."+status, map[string]any{"dispute_id": "dis_1", "payment_id": "pay_" + id, "dispute_status": "dispute_" + status}))
	}
	dispute("opened")
	f.planIs(user, "chill")
	dispute("lost")
	f.planIs(user, "trial")
}

func TestDodoWebhookRefusals(t *testing.T) {
	f := newFirst(t, site.Dodo)
	body := []byte(`{"type":"payment.succeeded","timestamp":"2027-01-01T00:00:00Z","data":{}}`)
	signer, err := dodo.NewSigner(dodoConfig.WebhookSecret)
	if err != nil {
		t.Fatal(err)
	}
	other, err := dodo.NewSigner("whsec_b3RoZXI=")
	if err != nil {
		t.Fatal(err)
	}
	for name, h := range map[string]http.Header{"unsigned": {}, "another secret": other.Sign("evt", f.clk.now(), body), "stale": signer.Sign("evt", f.clk.now().Add(-time.Hour), body)} {
		if err := f.svc.ReceiveDodo(f.ctx, h, body); !errors.Is(err, dodo.ErrBadSignature) {
			t.Errorf("%s = %v, want ErrBadSignature", name, err)
		}
	}
	if err := f.svc.ReceiveDodo(f.ctx, signer.Sign("evt", f.clk.now(), body), body); !errors.Is(err, billing.ErrBadEvent) {
		t.Errorf("signed nonsense = %v, want ErrBadEvent", err)
	}
}

// A checkout Dodo did not open leaves nothing behind.
func TestDodoDown(t *testing.T) {
	f := newFirst(t, site.Dodo)
	user := f.join("ana@example.test")
	f.dodo.fail("/checkouts", 4)
	if _, err := f.svc.CheckoutDodo(f.ctx, user, "lifetime", chillPage); err == nil {
		t.Fatal("no error")
	}
	if _, _, err := f.svc.BuyFirstDodo(f.ctx, "", chillPage); err == nil {
		t.Fatal("no error")
	}
	if n := f.count("SELECT count(*) FROM billing_dodo_checkout") + f.count("SELECT count(*) FROM billing_guest_purchase") + f.count("SELECT count(*) FROM billing_lifetime_checkout"); n != 0 {
		t.Fatalf("%d rows left", n)
	}
}

// Dodo charges what its product costs: where that is not what we say, nothing is sold there; an outage shuts nothing.
func TestDodoProductsChecked(t *testing.T) {
	f := newFirst(t, site.Dodo)
	f.dodo.fail("/products/pdt_chill", 2)
	f.svc.CheckDodo(f.ctx)
	if o, err := f.svc.OfferDodo(f.ctx); err != nil || o.Chill != billing.ChillUSD || !f.svc.PayFirst(true) {
		t.Fatalf("after an outage: %+v, %v", o, err)
	}
	f.failed(false)
	good := f.dodo.products["pdt_chill"]
	for name, wrong := range map[string]string{
		"another price": strings.Replace(good, "999", "1999", 1), "the tax on top": strings.Replace(good, `"tax_inclusive":true`, `"tax_inclusive":false`, 1),
		"any amount": strings.Replace(good, `"discount":0`, `"pay_what_you_want":true`, 1), "gone": "",
	} {
		f := newFirst(t, site.Dodo)
		f.dodo.products["pdt_chill"] = wrong
		f.svc.CheckDodo(f.ctx)
		if _, err := f.svc.OfferDodo(f.ctx); !errors.Is(err, billing.ErrBillingOff) || f.svc.PayFirst(true) {
			t.Errorf("%s: still sold (%v)", name, err)
		}
		if _, _, err := f.svc.BuyFirstDodo(f.ctx, "", chillPage); !errors.Is(err, billing.ErrUnknownProduct) {
			t.Errorf("%s: BuyFirstDodo = %v", name, err)
		}
		f.failed(true)
	}
}

// An event that never came: the payment is read from the API, and the late event changes nothing more.
func TestReadDodoPayment(t *testing.T) {
	f := newFirst(t, site.Dodo)
	user := f.join("ana@example.test")
	id := f.open(user, "chill")
	late := f.paidAt(id, "pdt_chill", 999)
	f.paidAt("elsewhere", "pdt_other", 1400, func(p map[string]any) { p["metadata"] = nil })
	if n, err := f.svc.DodoPaidSince(f.ctx, f.clk.now().Add(-time.Hour)); err != nil || n != 1 {
		t.Fatalf("DodoPaidSince = %d, %v, want 1", n, err)
	}
	f.plan(user, "chill")
	if ok, err := f.svc.ReadDodoPayment(f.ctx, "pay_"+id); err != nil || !ok {
		t.Fatalf("read again = %v, %v", ok, err)
	}
	f.must(late)
	if n := f.count("SELECT count(*) FROM billing_purchase"); n != 1 {
		t.Fatalf("%d purchases, want 1", n)
	}
	if _, err := f.svc.ReadDodoPayment(f.ctx, "pay_none"); err == nil {
		t.Fatal("a payment Dodo does not know is no error")
	}
}

// The receipts are at the till that was paid; a payment made under another address opens no portal of somebody else's.
func TestDodoPortal(t *testing.T) {
	f := newFirst(t, site.Dodo)
	ana := f.join("ana@example.test")
	if _, err := f.svc.PortalDodo(f.ctx, ana, chillPage); !errors.Is(err, billing.ErrNoCustomer) {
		t.Fatalf("without a payment = %v, want ErrNoCustomer", err)
	}
	f.must(f.paidAt(f.open(ana, "chill"), "pdt_chill", 999))
	if u, err := f.svc.PortalDodo(f.ctx, ana, chillPage); err != nil || u != "https://customer.example/customers/ctm_ana/customer-portal/session" {
		t.Fatalf("PortalDodo = %s, %v", u, err)
	}
	eve := f.join("eve@example.test")
	id, cookie := f.buy("")
	f.pay(id, "ctm_bea")
	if err := f.svc.Claim(f.ctx, eve, cookie); err != nil {
		t.Fatal(err)
	}
	f.plan(eve, "chill")
	if _, err := f.svc.PortalDodo(f.ctx, eve, chillPage); !errors.Is(err, billing.ErrCustomerTaken) {
		t.Fatalf("another address = %v, want ErrCustomerTaken", err)
	}
}
