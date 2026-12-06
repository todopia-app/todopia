package paddle

import (
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"os"
	"strconv"
	"strings"
	"testing"
	"time"
)

const testSecret = "pdl_ntfset_fake_secret_for_tests"

var t0 = time.Date(2026, 12, 4, 10, 0, 0, 0, time.UTC)

func sign(secret string, ts time.Time, body []byte) string {
	mac := hmac.New(sha256.New, []byte(secret))
	mac.Write([]byte(strconv.FormatInt(ts.Unix(), 10) + ":"))
	mac.Write(body)
	return hex.EncodeToString(mac.Sum(nil))
}

func header(ts time.Time, sigs ...string) string {
	h := "ts=" + strconv.FormatInt(ts.Unix(), 10)
	for _, s := range sigs {
		h += ";h1=" + s
	}
	return h
}

func TestVerifyGood(t *testing.T) {
	body := []byte(`{"event_id":"evt_1","event_type":"transaction.completed"}`)
	if err := Verify(header(t0, sign(testSecret, t0, body)), body, testSecret, t0.Add(4*time.Minute)); err != nil {
		t.Fatalf("Verify = %v, want nil", err)
	}
	// The window holds both ways (a server clock behind Paddle's).
	if err := Verify(header(t0, sign(testSecret, t0, body)), body, testSecret, t0.Add(-4*time.Minute)); err != nil {
		t.Fatalf("Verify (clock behind) = %v, want nil", err)
	}
}

func TestVerifyBadSig(t *testing.T) {
	body := []byte(`{"event_id":"evt_1"}`)
	for name, h := range map[string]string{
		"other secret":   header(t0, sign("pdl_ntfset_other_fake", t0, body)),
		"other body":     header(t0, sign(testSecret, t0, []byte(`{"event_id":"evt_2"}`))),
		"other ts":       "ts=" + strconv.FormatInt(t0.Unix()+1, 10) + ";h1=" + sign(testSecret, t0, body),
		"truncated body": header(t0, sign(testSecret, t0, body[:len(body)-1])),
	} {
		if err := Verify(h, body, testSecret, t0); !errors.Is(err, ErrBadSignature) {
			t.Errorf("%s: Verify = %v, want ErrBadSignature", name, err)
		}
	}
}

func TestVerifyStale(t *testing.T) {
	body := []byte(`{}`)
	h := header(t0, sign(testSecret, t0, body))
	for _, now := range []time.Time{t0.Add(MaxSkew + time.Second), t0.Add(-MaxSkew - time.Second)} {
		if err := Verify(h, body, testSecret, now); !errors.Is(err, ErrStaleSignature) {
			t.Errorf("now %v: Verify = %v, want ErrStaleSignature", now, err)
		}
	}
}

func TestVerifyMalformed(t *testing.T) {
	body := []byte(`{}`)
	good := sign(testSecret, t0, body)
	for _, h := range []string{
		"",
		"ts=" + strconv.FormatInt(t0.Unix(), 10),
		"h1=" + good,
		"ts=abc;h1=" + good,
		header(t0, "zz"+good[2:]),
		header(t0, good[:10]),
		"ts" + strconv.FormatInt(t0.Unix(), 10) + ";h1=" + good,
	} {
		err := Verify(h, body, testSecret, t0)
		if !errors.Is(err, ErrMalformedSignature) {
			t.Errorf("%q: Verify = %v, want ErrMalformedSignature", h, err)
		}
		if err != nil && strings.Contains(err.Error(), testSecret) {
			t.Errorf("%q: the error shows the secret", h)
		}
	}
}

// While a secret rotates Paddle signs with both: any h1 may match.
func TestVerifyRotatedSecondH1(t *testing.T) {
	body := []byte(`{"event_id":"evt_rot"}`)
	h := header(t0, sign("pdl_ntfset_old_fake", t0, body), sign(testSecret, t0, body))
	if err := Verify(h, body, testSecret, t0); err != nil {
		t.Fatalf("Verify = %v, want nil", err)
	}
}

func fixture(t *testing.T, name string, kv ...string) []byte {
	t.Helper()
	b, err := os.ReadFile("testdata/" + name)
	if err != nil {
		t.Fatal(err)
	}
	return []byte(strings.NewReplacer(kv...).Replace(string(b)))
}

func TestParseEventsOfEachHandledType(t *testing.T) {
	common := []string{"{{EVENT_ID}}", "evt_1", "{{OCCURRED_AT}}", "2026-12-04T10:00:00.123456Z", "{{USER_ID}}", "u-1",
		"{{TXN_ID}}", "txn_1", "{{SUB_ID}}", "sub_1", "{{CUSTOMER_ID}}", "ctm_1", "{{AMOUNT}}", "4900",
		"{{PERIOD_END}}", "2027-01-04T10:00:00Z", "{{CANCELED_AT}}", "2026-12-20T10:00:00Z", "{{ORIGIN}}", "subscription_recurring",
		"{{ADJ_ID}}", "adj_1", "{{ACTION}}", "refund", "{{TYPE}}", "full", "{{STATUS}}", "approved", "{{EVENT_TYPE}}", "adjustment.updated"}

	e, err := ParseEvent(fixture(t, "transaction_completed_lifetime.json", common...))
	if err != nil {
		t.Fatal(err)
	}
	if e.ID != "evt_1" || e.Type != "transaction.completed" || !e.OccurredAt.Equal(time.Date(2026, 12, 4, 10, 0, 0, 123456000, time.UTC)) {
		t.Fatalf("event = %+v", e)
	}
	tx, err := e.Transaction()
	if err != nil {
		t.Fatal(err)
	}
	total, err := tx.Details.Totals.TotalMinor()
	if err != nil || tx.ID != "txn_1" || tx.CustomerID != "ctm_1" || tx.Origin != "web" || tx.SubscriptionID != "" ||
		tx.CustomData.String("user_id") != "u-1" || tx.CustomData.String("product") != "lifetime" || total != 4900 ||
		tx.CurrencyCode != "USD" || len(tx.Items) != 1 || tx.Items[0].Price.ProductID != "pro_lifetime_fake" {
		t.Fatalf("transaction = %+v (total %d, %v)", tx, total, err)
	}

	e, err = ParseEvent(fixture(t, "transaction_completed_subscription.json", common...))
	if err != nil {
		t.Fatal(err)
	}
	if tx, err = e.Transaction(); err != nil || tx.Origin != "subscription_recurring" || tx.SubscriptionID != "sub_1" || tx.Items[0].Price.ID != "pri_monthly_fake" {
		t.Fatalf("renewal = %+v, %v", tx, err)
	}

	e, err = ParseEvent(fixture(t, "subscription_updated_cancel_scheduled.json", common...))
	if err != nil {
		t.Fatal(err)
	}
	sub, err := e.Subscription()
	if err != nil || sub.ID != "sub_1" || sub.Status != "active" || sub.CurrentBillingPeriod == nil ||
		!sub.CurrentBillingPeriod.EndsAt.Equal(time.Date(2027, 1, 4, 10, 0, 0, 0, time.UTC)) ||
		sub.ScheduledChange == nil || sub.ScheduledChange.Action != "cancel" || sub.CanceledAt != nil || sub.CustomData.String("user_id") != "u-1" {
		t.Fatalf("subscription = %+v, %v", sub, err)
	}

	e, err = ParseEvent(fixture(t, "subscription_canceled.json", common...))
	if err != nil {
		t.Fatal(err)
	}
	if sub, err = e.Subscription(); err != nil || sub.Status != "canceled" || sub.CurrentBillingPeriod != nil || sub.ScheduledChange != nil ||
		sub.CanceledAt == nil || !sub.CanceledAt.Equal(time.Date(2026, 12, 20, 10, 0, 0, 0, time.UTC)) {
		t.Fatalf("canceled = %+v, %v", sub, err)
	}

	e, err = ParseEvent(fixture(t, "adjustment_refund.json", common...))
	if err != nil {
		t.Fatal(err)
	}
	adj, err := e.Adjustment()
	if err != nil || adj.ID != "adj_1" || adj.Action != "refund" || adj.Type != "full" || adj.Status != "approved" ||
		adj.TransactionID != "txn_1" || adj.CustomerID != "ctm_1" || adj.Totals.Total != "4900" || adj.CurrencyCode != "USD" {
		t.Fatalf("adjustment = %+v, %v", adj, err)
	}
}

func TestParseEventRejectsIncomplete(t *testing.T) {
	for _, b := range []string{
		`not json`,
		`{"event_type":"transaction.completed","occurred_at":"2026-12-04T10:00:00Z","data":{}}`,
		`{"event_id":"evt_1","occurred_at":"2026-12-04T10:00:00Z","data":{}}`,
		`{"event_id":"evt_1","event_type":"x","data":{}}`,
		`{"event_id":"evt_1","event_type":"x","occurred_at":"2026-12-04T10:00:00Z"}`,
	} {
		if _, err := ParseEvent([]byte(b)); err == nil {
			t.Errorf("ParseEvent(%s) = nil error", b)
		}
	}
}
