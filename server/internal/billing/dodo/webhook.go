// Package dodo is the client of Dodo Payments (https://docs.dodopayments.com) and the check of its webhooks: the till of
// Chill Planner's site (ADR 0113). It comes from the owner's earlier Chill Planner server, with what that learned: prices
// in dollars for everybody, the tax inside them, a retry with the same key, events of the business's other products.
package dodo

import (
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"strconv"
	"strings"
	"time"
)

// signatureTolerance is how far a webhook's timestamp may be from our clock, as the Standard Webhooks libraries do it.
const signatureTolerance = 5 * time.Minute

// ErrBadSignature is a webhook that Dodo did not sign, or signed too long ago.
var ErrBadSignature = errors.New("dodo: the webhook's signature is not valid")

// Signer signs and verifies webhooks by https://www.standardwebhooks.com.
type Signer struct{ key []byte }

// NewSigner takes the secret as Dodo shows it: whsec_ and base64.
func NewSigner(secret string) (Signer, error) {
	key, err := base64.StdEncoding.DecodeString(strings.TrimPrefix(secret, "whsec_"))
	if err != nil || len(key) == 0 {
		return Signer{}, errors.New("dodo: the webhook secret must be whsec_ followed by base64")
	}
	return Signer{key: key}, nil
}

// Sign returns the headers for a body (tests, and a replay on a stand).
func (s Signer) Sign(id string, at time.Time, body []byte) http.Header {
	timestamp := strconv.FormatInt(at.Unix(), 10)
	header := http.Header{}
	header.Set("webhook-id", id)
	header.Set("webhook-timestamp", timestamp)
	header.Set("webhook-signature", "v1,"+base64.StdEncoding.EncodeToString(s.mac(id, timestamp, body)))
	return header
}

// Verify checks the headers against the raw body and returns the event's id.
func (s Signer) Verify(header http.Header, body []byte, now time.Time) (string, error) {
	id := header.Get("webhook-id")
	timestamp := header.Get("webhook-timestamp")
	seconds, err := strconv.ParseInt(timestamp, 10, 64)
	if err != nil || id == "" || len(s.key) == 0 {
		return "", ErrBadSignature
	}
	if age := now.Sub(time.Unix(seconds, 0)); age > signatureTolerance || age < -signatureTolerance {
		return "", ErrBadSignature
	}
	want := s.mac(id, timestamp, body)
	// While a secret is being rotated the header carries one signature per secret.
	for _, entry := range strings.Fields(header.Get("webhook-signature")) {
		encoded, ok := strings.CutPrefix(entry, "v1,")
		if !ok {
			continue
		}
		got, err := base64.StdEncoding.DecodeString(encoded)
		if err == nil && hmac.Equal(got, want) {
			return id, nil
		}
	}
	return "", ErrBadSignature
}

func (s Signer) mac(id, timestamp string, body []byte) []byte {
	mac := hmac.New(sha256.New, s.key)
	mac.Write([]byte(id + "." + timestamp + "."))
	mac.Write(body)
	return mac.Sum(nil)
}

// MetadataCheckoutID is the key under which our checkout's id travels through Dodo and comes back.
const MetadataCheckoutID = "checkout_id"

// Kind is what an event means here. Everything else Dodo sends is Ignored.
type Kind int

// The kinds of events.
const (
	Ignored Kind = iota
	Paid
	Refunded
	Disputed
)

// Event is a decoded webhook; the field of its Kind is set.
type Event struct {
	Kind Kind
	// Type is Dodo's own name of it.
	Type    string
	At      time.Time
	Payment Payment
	Refund  Refund
	Dispute Dispute
}

// Payment is a payment as Dodo knows it.
type Payment struct {
	ID, SessionID string
	// CheckoutID is ours, from the metadata; "" when the checkout was not.
	CheckoutID string
	// Email and CustomerID are who paid.
	Email, CustomerID string
	// Amount is what was paid, the tax included, in minor units of Currency. In dollars it is what the checkout asked for.
	Amount    int64
	Currency  string
	CreatedAt time.Time
	Succeeded bool
	Products  []string
	// Units are the first product's.
	Units    int
	Refunds  []Refund
	Disputes []Dispute
}

// Refund is money that went back. Amount is nil when Dodo does not say.
type Refund struct {
	ID, PaymentID string
	Amount        *int64
	Currency      string
	Partial       bool
}

// Dispute is a chargeback and whether it was lost.
type Dispute struct {
	ID, PaymentID string
	Lost          bool
}

// The parts of Dodo's payloads that are used. Unknown fields are ignored on purpose: Dodo adds some every month.
type (
	envelope struct {
		Type      string          `json:"type"`
		Timestamp time.Time       `json:"timestamp"`
		Data      json.RawMessage `json:"data"`
	}

	paymentData struct {
		PaymentID         string         `json:"payment_id"`
		CheckoutSessionID string         `json:"checkout_session_id"`
		Metadata          map[string]any `json:"metadata"`
		Customer          struct {
			ID    string `json:"customer_id"`
			Email string `json:"email"`
		} `json:"customer"`
		TotalAmount int64         `json:"total_amount"`
		Currency    string        `json:"currency"`
		CreatedAt   time.Time     `json:"created_at"`
		Status      string        `json:"status"`
		ProductCart []cartItem    `json:"product_cart"`
		Refunds     []refundData  `json:"refunds"`
		Disputes    []disputeData `json:"disputes"`
	}

	cartItem struct {
		ProductID string `json:"product_id"`
		Quantity  int    `json:"quantity"`
	}

	refundData struct {
		RefundID  string `json:"refund_id"`
		PaymentID string `json:"payment_id"`
		Status    string `json:"status"`
		Amount    *int64 `json:"amount"`
		Currency  string `json:"currency"`
		IsPartial bool   `json:"is_partial"`
	}

	disputeData struct {
		DisputeID     string `json:"dispute_id"`
		PaymentID     string `json:"payment_id"`
		DisputeStatus string `json:"dispute_status"`
	}
)

const succeeded = "succeeded"

// DecodeEvent reads a webhook's body.
func DecodeEvent(body []byte) (Event, error) {
	var sent envelope
	if err := json.Unmarshal(body, &sent); err != nil {
		return Event{}, fmt.Errorf("dodo: decode event: %w", err)
	}
	if sent.Type == "" || sent.Timestamp.IsZero() {
		return Event{}, errors.New("dodo: decode event: type or timestamp is missing")
	}
	event := Event{Type: sent.Type, At: sent.Timestamp}
	var err error
	switch {
	case sent.Type == "payment.succeeded":
		event.Kind = Paid
		event.Payment, err = decodePayment(sent.Data)
	case sent.Type == "refund.succeeded":
		event.Kind = Refunded
		event.Refund, err = decodeRefund(sent.Data)
	case strings.HasPrefix(sent.Type, "dispute."):
		event.Kind = Disputed
		event.Dispute, err = decodeDispute(sent.Data)
	}
	if err != nil {
		return Event{}, fmt.Errorf("dodo: decode %s: %w", sent.Type, err)
	}
	return event, nil
}

func decodePayment(raw json.RawMessage) (Payment, error) {
	var d paymentData
	if err := json.Unmarshal(raw, &d); err != nil {
		return Payment{}, err
	}
	if d.PaymentID == "" {
		return Payment{}, errors.New("payment_id is missing")
	}
	p := Payment{ID: d.PaymentID, SessionID: d.CheckoutSessionID, Email: strings.ToLower(strings.TrimSpace(d.Customer.Email)), CustomerID: d.Customer.ID,
		Amount: d.TotalAmount, Currency: strings.ToUpper(d.Currency), CreatedAt: d.CreatedAt, Succeeded: d.Status == succeeded}
	p.CheckoutID, _ = d.Metadata[MetadataCheckoutID].(string)
	for i, item := range d.ProductCart {
		p.Products = append(p.Products, item.ProductID)
		if i == 0 {
			p.Units = item.Quantity
		}
	}
	for _, r := range d.Refunds {
		if r.Status == succeeded { // a pending or failed one is none yet
			p.Refunds = append(p.Refunds, r.refund())
		}
	}
	for _, x := range d.Disputes {
		p.Disputes = append(p.Disputes, x.dispute())
	}
	return p, nil
}

func decodeRefund(raw json.RawMessage) (Refund, error) {
	var d refundData
	if err := json.Unmarshal(raw, &d); err != nil {
		return Refund{}, err
	}
	if d.RefundID == "" || d.PaymentID == "" {
		return Refund{}, errors.New("refund_id or payment_id is missing")
	}
	return d.refund(), nil
}

func decodeDispute(raw json.RawMessage) (Dispute, error) {
	var d disputeData
	if err := json.Unmarshal(raw, &d); err != nil {
		return Dispute{}, err
	}
	if d.DisputeID == "" || d.PaymentID == "" {
		return Dispute{}, errors.New("dispute_id or payment_id is missing")
	}
	return d.dispute(), nil
}

func (d refundData) refund() Refund {
	return Refund{ID: d.RefundID, PaymentID: d.PaymentID, Amount: d.Amount, Currency: strings.ToUpper(d.Currency), Partial: d.IsPartial}
}

// dispute: lost tells whether the money is gone. An accepted dispute was never contested, which returns the money just the
// same. An expired one "typically" resolves against the seller; access stays until Dodo says lost.
func (d disputeData) dispute() Dispute {
	return Dispute{ID: d.DisputeID, PaymentID: d.PaymentID, Lost: d.DisputeStatus == "dispute_lost" || d.DisputeStatus == "dispute_accepted"}
}
