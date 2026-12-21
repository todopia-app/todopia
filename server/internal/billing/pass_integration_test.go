//go:build integration

package billing_test

import (
	"errors"
	"net/http"
	"strings"
	"testing"
	"time"

	"todopia/server/internal/billing"
)

// The year pass (pay once spec §4–§5, ADR 0088): a one-time catalog purchase that gives a calendar year from its
// payment, stacked after the access paid before it.

func (p *paid) buyPass(user string, txn string, occurred time.Time) {
	p.t.Helper()
	p.process(p.event("transaction_completed_year_pass.json", "{{USER_ID}}", user, "{{TXN_ID}}", txn,
		"{{OCCURRED_AT}}", occurred.Format(time.RFC3339Nano)))
}

func TestPassPurchaseGrantsAYear(t *testing.T) {
	p := newPaid(t)
	user, _ := p.signUp(p.svc, "pass@example.test")
	paidAt := p.clk.now().Truncate(time.Microsecond)
	p.buyPass(user.String(), "txn_pass_1", paidAt)
	r, _ := p.ent(user)
	if r.Plan != "year_pass" || r.Renews || !r.AccessUntil.Time.Equal(paidAt.AddDate(1, 0, 0)) {
		t.Fatalf("after the pass: %+v, want year_pass until %s", r, paidAt.AddDate(1, 0, 0))
	}
	if n := p.count("SELECT count(*) FROM billing_purchase WHERE product = 'year-pass' AND status = 'paid'"); n != 1 {
		t.Fatalf("pass purchases = %d, want 1", n)
	}
	if got := p.funnel.got(); len(got) != 1 || got[0] != "paid year-pass 2900 USD" {
		t.Fatalf("funnel = %v", got)
	}
}

// A webhook replayed days later (worker billing-events) starts the year at the payment, not at the processing.
func TestLatePassEventKeepsPaymentTime(t *testing.T) {
	p := newPaid(t)
	user, _ := p.signUp(p.svc, "late@example.test")
	paidAt := p.clk.now().Truncate(time.Microsecond)
	p.clk.add(5 * day)
	p.buyPass(user.String(), "txn_pass_late", paidAt)
	if r, _ := p.ent(user); !r.AccessUntil.Time.Equal(paidAt.AddDate(1, 0, 0)) {
		t.Fatalf("access_until = %s, want %s", r.AccessUntil.Time, paidAt.AddDate(1, 0, 0))
	}
}

// Two passes paid by accident (two tabs) both count: nothing is lost.
func TestTwoPassesStack(t *testing.T) {
	p := newPaid(t)
	user, _ := p.signUp(p.svc, "two@example.test")
	paidAt := p.clk.now().Truncate(time.Microsecond)
	p.buyPass(user.String(), "txn_pass_a", paidAt)
	p.buyPass(user.String(), "txn_pass_b", paidAt.Add(time.Minute))
	if r, _ := p.ent(user); !r.AccessUntil.Time.Equal(paidAt.AddDate(2, 0, 0)) {
		t.Fatalf("access_until = %s, want two years", r.AccessUntil.Time)
	}
}

// A full refund of the first of two passes removes a year: the second moves to its own payment.
func TestPassRefundRemovesAYear(t *testing.T) {
	p := newPaid(t)
	user, _ := p.signUp(p.svc, "refund@example.test")
	paidAt := p.clk.now().Truncate(time.Microsecond)
	second := paidAt.Add(time.Hour)
	p.buyPass(user.String(), "txn_pass_a", paidAt)
	p.buyPass(user.String(), "txn_pass_b", second)
	p.process(p.event("adjustment_refund.json", "{{TXN_ID}}", "txn_pass_a", "{{AMOUNT}}", "2900"))
	if n := p.count("SELECT count(*) FROM billing_purchase WHERE paddle_transaction_id = 'txn_pass_a' AND status = 'refunded'"); n != 1 {
		t.Fatalf("refunded = %d, want 1", n)
	}
	if r, _ := p.ent(user); r.Plan != "year_pass" || !r.AccessUntil.Time.Equal(second.AddDate(1, 0, 0)) {
		t.Fatalf("after the refund: %+v, want year_pass until %s", r, second.AddDate(1, 0, 0))
	}
	// The other pass refunded too: back to the trial.
	p.process(p.event("adjustment_refund.json", "{{TXN_ID}}", "txn_pass_b", "{{ADJ_ID}}", "adj_b", "{{AMOUNT}}", "2900"))
	if r, _ := p.ent(user); r.Plan != "trial" {
		t.Fatalf("after both refunds: %+v, want the trial", r)
	}
}

// A renewing subscription that meets a paid pass (a resume in Paddle's portal, a race past the checkout's refusal)
// is cancelled at its period's end, as a paid Lifetime does: no double charge.
func TestPassCancelsRenewingSubscription(t *testing.T) {
	p := newPaid(t)
	user, _ := p.signUp(p.svc, "subpass@example.test")
	p.process(p.event("subscription_created.json", "{{USER_ID}}", user.String()))
	p.buyPass(user.String(), "txn_pass_sub", p.clk.now())
	var cancels []string
	for _, c := range p.paddle.seen() {
		if c.method == http.MethodPost && strings.HasSuffix(c.path, "/cancel") {
			cancels = append(cancels, c.path)
		}
	}
	if len(cancels) != 1 || cancels[0] != "/subscriptions/sub_fake_1/cancel" {
		t.Fatalf("cancels = %v, want sub_fake_1's", cancels)
	}
}

func TestDuplicatePassEventIsNoop(t *testing.T) {
	p := newPaid(t)
	user, _ := p.signUp(p.svc, "dup@example.test")
	e := p.event("transaction_completed_year_pass.json", "{{USER_ID}}", user.String(), "{{TXN_ID}}", "txn_pass_dup")
	p.process(e)
	p.process(e)
	if n := p.count("SELECT count(*) FROM billing_purchase WHERE paddle_transaction_id = 'txn_pass_dup'"); n != 1 {
		t.Fatalf("purchases = %d, want 1", n)
	}
}

func TestCheckoutYearPass(t *testing.T) {
	p := newPaid(t)
	user, _ := p.signUp(p.svc, "buy@example.test")
	if _, err := p.svc.Checkout(p.ctx, user, "year-pass"); err != nil {
		t.Fatal(err)
	}
	tx := p.paddle.to(http.MethodPost, "/transactions")
	items, _ := tx[0].body["items"].([]any)
	item, _ := items[0].(map[string]any)
	custom, _ := tx[0].body["custom_data"].(map[string]any)
	if item["price_id"] != "pri_pass_fake" || custom["product"] != "year-pass" || custom["user_id"] != user.String() {
		t.Fatalf("transaction = %v", tx[0].body)
	}
	if got := p.funnel.got(); len(got) != 1 || got[0] != "checkout year-pass" {
		t.Fatalf("funnel = %v", got)
	}
}

// Pro is no longer sold (ADR 0088): a request for it, an old cached client's, is refused, never a $29 checkout.
func TestCheckoutProRetired(t *testing.T) {
	p := newPaid(t)
	user, _ := p.signUp(p.svc, "old-client@example.test")
	for _, product := range []string{"pro-monthly", "pro-yearly"} {
		if _, err := p.svc.Checkout(p.ctx, user, product); !errors.Is(err, billing.ErrPlanRetired) {
			t.Fatalf("checkout %s = %v, want ErrPlanRetired", product, err)
		}
	}
	if n := len(p.paddle.seen()); n != 0 {
		t.Fatalf("Paddle calls = %d, want none", n)
	}
}

// More than a year of access already ahead: a guard against paying twice by accident.
func TestCheckoutYearPassAhead(t *testing.T) {
	p := newPaid(t)
	user, _ := p.signUp(p.svc, "ahead@example.test")
	p.buyPass(user.String(), "txn_pass_1", p.clk.now())
	// 11 months ahead: another year may be bought.
	p.clk.add(31 * day)
	if _, err := p.svc.Checkout(p.ctx, user, "year-pass"); err != nil {
		t.Fatalf("checkout with 11 months left = %v", err)
	}
	p.buyPass(user.String(), "txn_pass_2", p.clk.now())
	// Now about 23 months ahead: refused.
	if _, err := p.svc.Checkout(p.ctx, user, "year-pass"); !errors.Is(err, billing.ErrPassAhead) {
		t.Fatalf("checkout with two years ahead = %v, want ErrPassAhead", err)
	}
	// Lifetime is still open to it.
	if _, err := p.svc.Checkout(p.ctx, user, "lifetime"); err != nil {
		t.Fatalf("lifetime checkout = %v", err)
	}
}

// A subscription whose cancel is scheduled is not resumed once a pass is paid: it would bill on top of the year.
func TestResumeRefusedWithPass(t *testing.T) {
	p := newPaid(t)
	user, _ := p.signUp(p.svc, "resume@example.test")
	p.process(p.event("subscription_created.json", "{{USER_ID}}", user.String()))
	p.clk.add(time.Minute)
	p.process(p.event("subscription_updated_cancel_scheduled.json", "{{USER_ID}}", user.String()))
	p.buyPass(user.String(), "txn_pass_r", p.clk.now())
	if err := p.svc.Resume(p.ctx, user); !errors.Is(err, billing.ErrHasPass) {
		t.Fatalf("resume with a pass = %v, want ErrHasPass", err)
	}
}

func TestOfferHasYearPass(t *testing.T) {
	p := newPaid(t)
	o, err := p.svc.Offer(p.ctx)
	if err != nil || o.YearPass != 29 {
		t.Fatalf("offer = %+v, %v, want the year pass at 29", o, err)
	}
}
