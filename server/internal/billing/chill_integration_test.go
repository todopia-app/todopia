//go:build integration

package billing_test

import (
	"errors"
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"

	"todopia/server/internal/billing"
	"todopia/server/internal/platform/db/q"
	"todopia/server/internal/sync/entity"
)

// Chill and the upgrade from it (ADR 0110, spec 2027-01-01-two-levels-two-sites §1).

func (p *paid) buyChill(user uuid.UUID, txn string, kv ...string) {
	p.t.Helper()
	p.process(p.event("transaction_completed_chill.json", append([]string{"{{USER_ID}}", user.String(), "{{TXN_ID}}", txn}, kv...)...))
}

// amountOf is the amount of the i-th transaction the service opened at Paddle with its own price.
func (p *paid) amountOf(i int) string {
	p.t.Helper()
	items, _ := p.paddle.to(http.MethodPost, "/transactions")[i].body["items"].([]any)
	item, _ := items[0].(map[string]any)
	price, _ := item["price"].(map[string]any)
	unit, _ := price["unit_price"].(map[string]any)
	s, _ := unit["amount"].(string)
	return s
}

func TestChillKeepsAccessAfterTheTrial(t *testing.T) {
	p := newPaid(t)
	user, _ := p.signUp(p.svc, "chill@example.test")
	before, _ := p.ent(user)
	trialEnd := before.AccessUntil.Time
	s, err := p.svc.Checkout(p.ctx, user, "chill")
	if err != nil {
		t.Fatal(err)
	}
	items, _ := p.paddle.to(http.MethodPost, "/transactions")[0].body["items"].([]any)
	if item, _ := items[0].(map[string]any); item["price_id"] != "pri_chill_fake" {
		t.Fatalf("items = %v, want the catalog price of Chill", items)
	}
	p.buyChill(user, s.TransactionID)
	r, _ := p.ent(user)
	if r.Plan != "chill" || r.AccessUntil.Valid || !r.FullUntil.Time.Equal(trialEnd) {
		t.Fatalf("after Chill: %+v, want chill, no end of access, full until %s", r, trialEnd)
	}
	if _, err := p.svc.Checkout(p.ctx, user, "chill"); !errors.Is(err, billing.ErrHasChill) {
		t.Fatalf("a second Chill = %v, want ErrHasChill", err)
	}

	// Refunded (or charged back): what it gave is gone, the trial's row is back.
	p.process(p.event("adjustment_refund.json", "{{TXN_ID}}", s.TransactionID, "{{AMOUNT}}", "999", "{{ACTION}}", "chargeback"))
	if r, _ = p.ent(user); r.Plan != "trial" || !r.AccessUntil.Time.Equal(trialEnd) || r.FullUntil.Valid {
		t.Fatalf("after the chargeback: %+v, want the trial", r)
	}
}

// A year on top of Chill, and its end: the row says both at once, no job flips it.
func TestChillUnderAYearPass(t *testing.T) {
	p := newPaid(t)
	user, _ := p.signUp(p.svc, "year@example.test")
	p.buyChill(user, "txn_chill")
	paidAt := p.clk.now().Truncate(time.Microsecond)
	p.buyPass(user.String(), "txn_pass", paidAt)
	r, _ := p.ent(user)
	if r.Plan != "year_pass" || r.AccessUntil.Valid || !r.FullUntil.Time.Equal(paidAt.AddDate(1, 0, 0)) {
		t.Fatalf("a year over Chill: %+v", r)
	}
	p.process(p.event("adjustment_refund.json", "{{TXN_ID}}", "txn_pass", "{{AMOUNT}}", "2900"))
	if r, _ = p.ent(user); r.Plan != "chill" || r.AccessUntil.Valid {
		t.Fatalf("the year refunded: %+v, want chill", r)
	}
}

// The upgrade costs the ladder's price of the moment less what was paid for Chill, decided here; its refund leaves Chill.
func TestUpgradeFromChill(t *testing.T) {
	p := newPaid(t)
	user, _ := p.signUp(p.svc, "up@example.test")
	if _, err := p.svc.UpgradeOf(p.ctx, user); !errors.Is(err, billing.ErrNoChill) {
		t.Fatalf("UpgradeOf without Chill = %v, want ErrNoChill", err)
	}
	p.buyChill(user, "txn_chill")
	up, err := p.svc.UpgradeOf(p.ctx, user)
	if err != nil || !up.Open || up.AmountMinor != 4900-999 || up.Currency != "USD" {
		t.Fatalf("UpgradeOf = %+v, %v, want 3901 USD", up, err)
	}
	p.sellLifetimes(25)
	if up, err = p.svc.UpgradeOf(p.ctx, user); err != nil || up.AmountMinor != 5900-999 {
		t.Fatalf("UpgradeOf on the second step = %+v, %v, want 4901", up, err)
	}
	s, err := p.svc.Checkout(p.ctx, user, "lifetime")
	if err != nil {
		t.Fatal(err)
	}
	if got := p.amountOf(0); got != "4901" {
		t.Fatalf("the upgrade's transaction = %s, want 4901", got)
	}
	p.process(p.event("transaction_completed_lifetime.json", "{{USER_ID}}", user.String(), "{{TXN_ID}}", s.TransactionID, "{{AMOUNT}}", "4901"))
	if r, _ := p.ent(user); r.Plan != "lifetime" || r.AccessUntil.Valid || r.FullUntil.Valid {
		t.Fatalf("after the upgrade: %+v, want lifetime", r)
	}
	if _, err := p.svc.UpgradeOf(p.ctx, user); !errors.Is(err, billing.ErrHasLifetime) {
		t.Fatalf("UpgradeOf with a Lifetime = %v", err)
	}
	p.process(p.event("adjustment_refund.json", "{{TXN_ID}}", s.TransactionID, "{{AMOUNT}}", "4901"))
	if r, _ := p.ent(user); r.Plan != "chill" || r.AccessUntil.Valid || !r.FullUntil.Valid {
		t.Fatalf("the upgrade refunded: %+v, want chill", r)
	}

	// Sold out: nothing to upgrade to.
	p.sellLifetimes(500)
	if up, err = p.svc.UpgradeOf(p.ctx, user); err != nil || up.Open {
		t.Fatalf("UpgradeOf when sold out = %+v, %v, want closed", up, err)
	}
}

// What is taken off is never more than Chill costs (the tax may come on top), and its price in another currency.
func TestUpgradeTakesOffAtMostThePrice(t *testing.T) {
	for _, tc := range []struct {
		name, currency string
		paid, want     int64
	}{{"tax on top", "USD", 1219, 3901}, {"a discount", "USD", 500, 4400}, {"euros", "EUR", 919, 3901}} {
		t.Run(tc.name, func(t *testing.T) {
			p := newPaid(t)
			user, _ := p.signUp(p.svc, "off@example.test")
			if _, err := p.pool.Exec(p.ctx, `INSERT INTO billing_purchase (paddle_transaction_id, user_id, product, amount_minor, currency, origin, status)
				VALUES ('txn_c', $1, 'chill', $2, $3, 'web', 'paid')`, user, tc.paid, tc.currency); err != nil {
				t.Fatal(err)
			}
			if up, err := p.svc.UpgradeOf(p.ctx, user); err != nil || up.AmountMinor != tc.want {
				t.Fatalf("UpgradeOf = %+v, %v, want %d", up, err, tc.want)
			}
		})
	}
}

// Chill refunded under a paid upgrade: the Lifetime was paid and stays; the log asks a person, by ids.
func TestChillRefundedUnderAnUpgrade(t *testing.T) {
	p := newPaid(t)
	user, _ := p.signUp(p.svc, "half@example.test")
	p.buyChill(user, "txn_chill")
	s, err := p.svc.Checkout(p.ctx, user, "lifetime")
	if err != nil {
		t.Fatal(err)
	}
	p.process(p.event("transaction_completed_lifetime.json", "{{USER_ID}}", user.String(), "{{TXN_ID}}", s.TransactionID, "{{AMOUNT}}", "3901"))
	p.process(p.event("adjustment_refund.json", "{{TXN_ID}}", "txn_chill", "{{AMOUNT}}", "999"))
	if r, _ := p.ent(user); r.Plan != "lifetime" {
		t.Fatalf("%+v, want the paid lifetime kept", r)
	}
	if logs := p.logs.String(); !strings.Contains(logs, "level=ERROR") || !strings.Contains(logs, "refund both or neither") || strings.Contains(logs, "half@") {
		t.Fatalf("logs: %s", logs)
	}
}

func TestChillNotSold(t *testing.T) {
	p := newPaid(t)
	cfg := paidConfig
	cfg.PriceChill = ""
	svc := billing.New(billing.Deps{Pool: p.pool, Engine: p.eng, Now: p.clk.now, Config: &cfg})
	user, _ := p.signUp(svc, "none@example.test")
	if _, err := svc.Checkout(p.ctx, user, "chill"); !errors.Is(err, billing.ErrUnknownProduct) {
		t.Fatalf("Checkout = %v, want ErrUnknownProduct", err)
	}
	if o, err := svc.Offer(p.ctx); err != nil || o.Chill != 0 {
		t.Fatalf("Offer = %+v, %v", o, err)
	}
}

// Files: the paid room while the full version runs, the default once it has ended; nothing stored is touched.
func TestChillFileQuota(t *testing.T) {
	p := newPaid(t)
	user, _ := p.signUp(p.svc, "files@example.test")
	p.buyChill(user, "txn_chill")
	paidAt := p.clk.now().Truncate(time.Microsecond)
	p.buyPass(user.String(), "txn_pass", paidAt)
	quota := entity.Quota{Default: 1, Paid: 10}
	for _, tc := range []struct {
		at   time.Time
		want int64
	}{{paidAt, 10}, {paidAt.AddDate(1, 0, 0), 1}} {
		if _, limit, err := entity.Storage(p.ctx, q.New(p.pool), user, quota, tc.at); err != nil || limit != tc.want {
			t.Errorf("quota at %s = %d, %v, want %d", tc.at, limit, err, tc.want)
		}
	}
}
