package paddle

import (
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"strconv"
	"strings"
	"time"
)

// MaxSkew is how far a webhook's signed timestamp may be from the server's clock (spec §5.6).
const MaxSkew = 5 * time.Minute

// Verify errors. None of them carries the secret or a signature.
var (
	ErrMalformedSignature = errors.New("paddle: malformed Paddle-Signature header")
	ErrStaleSignature     = errors.New("paddle: webhook timestamp outside the allowed window")
	ErrBadSignature       = errors.New("paddle: webhook signature does not match")
)

// Verify checks a webhook's Paddle-Signature header ("ts=<unix seconds>;h1=<hex>", more than one h1 while a secret
// rotates) against the raw body: some h1 must be the HMAC-SHA256 of ts + ":" + body under secret, compared in
// constant time, and ts must be within MaxSkew of now.
func Verify(header string, body []byte, secret string, now time.Time) error {
	var ts string
	var sigs [][]byte
	for part := range strings.SplitSeq(header, ";") {
		k, v, ok := strings.Cut(strings.TrimSpace(part), "=")
		if !ok {
			return ErrMalformedSignature
		}
		switch k {
		case "ts":
			ts = v
		case "h1":
			sig, err := hex.DecodeString(v)
			if err != nil || len(sig) != sha256.Size {
				return ErrMalformedSignature
			}
			sigs = append(sigs, sig)
		}
	}
	sec, err := strconv.ParseInt(ts, 10, 64)
	if err != nil || len(sigs) == 0 {
		return ErrMalformedSignature
	}
	if d := now.Sub(time.Unix(sec, 0)); d > MaxSkew || d < -MaxSkew {
		return ErrStaleSignature
	}
	mac := hmac.New(sha256.New, []byte(secret))
	mac.Write([]byte(ts + ":"))
	mac.Write(body)
	want := mac.Sum(nil)
	match := false
	for _, sig := range sigs {
		// Every h1 is compared, so the time taken does not tell which one matched.
		if hmac.Equal(sig, want) {
			match = true
		}
	}
	if !match {
		return ErrBadSignature
	}
	return nil
}

// Event is one Paddle notification: a webhook's body, or an item of the events list.
type Event struct {
	ID         string          `json:"event_id"`
	Type       string          `json:"event_type"`
	OccurredAt time.Time       `json:"occurred_at"`
	Data       json.RawMessage `json:"data"`
}

// ParseEvent decodes a webhook's body; an event without an id, a type, a time or data is an error.
func ParseEvent(body []byte) (Event, error) {
	var e Event
	if err := json.Unmarshal(body, &e); err != nil {
		return Event{}, fmt.Errorf("paddle: event: %w", err)
	}
	if e.ID == "" || e.Type == "" || e.OccurredAt.IsZero() || len(e.Data) == 0 {
		return Event{}, errors.New("paddle: event: missing event_id, event_type, occurred_at or data")
	}
	return e, nil
}

// CustomData is a transaction's or a subscription's custom_data; only string values are read.
type CustomData map[string]any

// String is the string value of key, "" when absent or not a string.
func (c CustomData) String(key string) string {
	s, _ := c[key].(string)
	return s
}

// Item is a transaction's or a subscription's line: its price, the price's product and how many were bought.
type Item struct {
	Price struct {
		ID        string `json:"id"`
		ProductID string `json:"product_id"`
	} `json:"price"`
	Quantity int `json:"quantity"`
}

// Totals are an amount's parts in minor units, as Paddle's decimal strings.
type Totals struct {
	Total        string `json:"total"`
	CurrencyCode string `json:"currency_code"`
}

// TotalMinor is Total as an integer of minor units.
func (t Totals) TotalMinor() (int64, error) {
	n, err := strconv.ParseInt(t.Total, 10, 64)
	if err != nil || n < 0 {
		return 0, fmt.Errorf("paddle: total %q is not a whole amount of minor units", t.Total)
	}
	return n, nil
}

// TransactionData is a transaction.* event's data (spec §5.6: transaction.completed records a purchase).
type TransactionData struct {
	ID             string     `json:"id"`
	Status         string     `json:"status"`
	CustomerID     string     `json:"customer_id"`
	SubscriptionID string     `json:"subscription_id"`
	Origin         string     `json:"origin"`
	CurrencyCode   string     `json:"currency_code"`
	CustomData     CustomData `json:"custom_data"`
	Items          []Item     `json:"items"`
	Details        struct {
		Totals Totals `json:"totals"`
	} `json:"details"`
}

// Period is a subscription's current billing period.
type Period struct {
	StartsAt time.Time `json:"starts_at"`
	EndsAt   time.Time `json:"ends_at"`
}

// ScheduledChange is a subscription's change at a later time (a cancel, a pause, a resume).
type ScheduledChange struct {
	Action      string    `json:"action"`
	EffectiveAt time.Time `json:"effective_at"`
}

// SubscriptionData is a subscription.* event's data (spec §5.6: the subscription row upserted from it).
type SubscriptionData struct {
	ID                   string           `json:"id"`
	Status               string           `json:"status"`
	CustomerID           string           `json:"customer_id"`
	CustomData           CustomData       `json:"custom_data"`
	Items                []Item           `json:"items"`
	CurrentBillingPeriod *Period          `json:"current_billing_period"`
	ScheduledChange      *ScheduledChange `json:"scheduled_change"`
	CanceledAt           *time.Time       `json:"canceled_at"`
}

// AdjustmentData is an adjustment.* event's data (spec §5.6: an approved refund or chargeback).
type AdjustmentData struct {
	ID             string `json:"id"`
	Action         string `json:"action"`
	Type           string `json:"type"`
	Status         string `json:"status"`
	TransactionID  string `json:"transaction_id"`
	SubscriptionID string `json:"subscription_id"`
	CustomerID     string `json:"customer_id"`
	CurrencyCode   string `json:"currency_code"`
	Totals         Totals `json:"totals"`
}

// Transaction decodes the event's data as a transaction.
func (e Event) Transaction() (TransactionData, error) {
	var d TransactionData
	return d, e.decode(&d)
}

// Subscription decodes the event's data as a subscription.
func (e Event) Subscription() (SubscriptionData, error) {
	var d SubscriptionData
	return d, e.decode(&d)
}

// Adjustment decodes the event's data as an adjustment.
func (e Event) Adjustment() (AdjustmentData, error) {
	var d AdjustmentData
	return d, e.decode(&d)
}

func (e Event) decode(v any) error {
	if err := json.Unmarshal(e.Data, v); err != nil {
		return fmt.Errorf("paddle: %s %s data: %w", e.Type, e.ID, err)
	}
	return nil
}
