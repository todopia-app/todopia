package billing

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"

	"todopia/server/internal/billing/dodo"
	"todopia/server/internal/identity/secret"
	"todopia/server/internal/platform/config"
	"todopia/server/internal/platform/db/q"
	"todopia/server/internal/platform/site"
)

// The second till (ADR 0113): what is bought on Chill Planner's site is paid at Dodo Payments. What may be bought, and for
// how much (orderOf), what a payment gives (paidEffects, guestPayment) and what its refund takes (backEffects) are the same
// code for both tills; here is what only Dodo has.
//
// Dodo gives a payment an id only once it is paid, so a checkout has one of our own (billing_dodo_checkout), which Dodo
// carries in its metadata. What the checkout was for stands in our row: Dodo's metadata can be written by anybody who opens
// a payment link by hand, so it only names a row, and what was paid is compared with that row.

// DodoClient is the client of d: its API at d.APIBase when set (a fake), else its mode's. nil for nil.
func DodoClient(d *config.Dodo) *dodo.Client {
	if d == nil {
		return nil
	}
	base := dodo.TestBase
	if d.Mode == "live" {
		base = dodo.LiveBase
	}
	if d.APIBase != "" {
		base = d.APIBase
	}
	return dodo.New(base, d.APIKey, nil)
}

// sells reports whether the till sells Chill (and, at Dodo, anything).
func (s *Service) sells(t site.Till) bool {
	if t == site.Dodo {
		return s.Enabled() && s.d.Config.Dodo != nil && s.d.Dodo != nil && !s.dodoShut.Load()
	}
	return s.chillSold()
}

// OfferDodo is Offer as the second till sells it; ErrBillingOff while that till is shut: no price without a checkout.
func (s *Service) OfferDodo(ctx context.Context) (Offer, error) {
	if !s.sells(site.Dodo) {
		return Offer{}, ErrBillingOff
	}
	o, err := s.Offer(ctx)
	o.Chill = ChillUSD
	return o, err
}

// Page is where a checkout at Dodo stands: the site's address, its language.
type Page struct{ Origin, Language string }

// CheckoutDodo is Checkout at Dodo: the same rules and prices, the amount of a Lifetime or an upgrade set on the session.
// The checkout is written before Dodo hears of it, so that its payment always finds it.
func (s *Service) CheckoutDodo(ctx context.Context, userID uuid.UUID, product string, page Page) (CheckoutSession, error) {
	if !s.sells(site.Dodo) {
		return CheckoutSession{}, ErrUnknownProduct
	}
	o, err := s.orderOf(ctx, userID, product, true)
	if err != nil {
		return CheckoutSession{}, err
	}
	session, err := s.openDodo(ctx, o, page, func(qs *q.Queries, id string) error {
		if product != ProductLifetime {
			return nil
		}
		return s.recordLifetimeCheckout(ctx, qs, site.Dodo, id, o)
	})
	if err != nil {
		return CheckoutSession{}, err
	}
	s.reportCheckout(ctx, userID, product)
	return session, nil
}

// BuyFirstDodo is BuyFirst at Dodo.
func (s *Service) BuyFirstDodo(ctx context.Context, claim string, page Page) (CheckoutSession, string, error) {
	if !s.sells(site.Dodo) {
		return CheckoutSession{}, "", ErrUnknownProduct
	}
	claim, err := s.claimFor(ctx, q.New(s.d.Pool), claim)
	if err != nil {
		return CheckoutSession{}, "", err
	}
	session, err := s.openDodo(ctx, order{product: ProductChill, amount: chillMinor}, page, func(qs *q.Queries, id string) error {
		if err := qs.InsertGuestCheckout(ctx, q.InsertGuestCheckoutParams{Provider: string(site.Dodo), PaddleTransactionID: id,
			ClaimHash: secret.Hash(claim), CreatedAt: pgTS(s.now())}); err != nil {
			return fmt.Errorf("billing: record checkout: %w", err)
		}
		return nil
	})
	if err != nil {
		return CheckoutSession{}, "", err
	}
	return session, claim, nil
}

func (s *Service) openDodo(ctx context.Context, o order, page Page, record func(qs *q.Queries, id string) error) (CheckoutSession, error) {
	c := s.d.Config.Dodo
	id := uuid.New()
	r := dodo.Checkout{ID: id.String(), Email: o.email, Language: page.Language, ReturnURL: page.Origin + "/app/", CancelURL: page.Origin + "/app/"}
	if o.user == uuid.Nil { // who buys first signs in next
		r.ReturnURL, r.CancelURL = page.Origin+"/app/signin", page.Origin+"/"
	}
	switch o.product {
	case ProductChill:
		r.ProductID = c.ProductChill
	case ProductYearPass:
		r.ProductID = c.ProductYear
	case ProductLifetime:
		r.ProductID, r.Amount = c.ProductFull, o.amount
	}
	if err := s.inTx(ctx, func(qs *q.Queries) error {
		if err := qs.InsertDodoCheckout(ctx, q.InsertDodoCheckoutParams{ID: pgUUID(id), UserID: pgtype.UUID{Bytes: o.user, Valid: o.user != uuid.Nil},
			Product: o.product, AmountMinor: o.amount, CreatedAt: pgTS(s.now())}); err != nil {
			return fmt.Errorf("billing: record checkout: %w", err)
		}
		return record(qs, r.ID)
	}); err != nil {
		return CheckoutSession{}, err
	}
	session, address, err := s.d.Dodo.Open(ctx, r)
	if err != nil {
		// Nobody can pay it: nothing is left of it. Kept when that fails: an unpaid checkout gives nothing.
		if cerr := s.inTx(context.WithoutCancel(ctx), func(qs *q.Queries) error {
			return errors.Join(qs.DeleteDodoCheckout(ctx, pgUUID(id)),
				qs.DeleteOpenGuest(ctx, q.DeleteOpenGuestParams{Provider: string(site.Dodo), PaddleTransactionID: r.ID}),
				qs.DeleteLifetimeCheckout(ctx, q.DeleteLifetimeCheckoutParams{Provider: string(site.Dodo), PaddleTransactionID: r.ID}))
		}); cerr != nil {
			s.d.Log.WarnContext(ctx, "billing: a checkout that did not open stays recorded", "checkout", id, "err", cerr)
		}
		return CheckoutSession{}, fmt.Errorf("billing: open checkout: %w", err)
	}
	if err := q.New(s.d.Pool).SetDodoSession(ctx, q.SetDodoSessionParams{SessionID: pgText(session), ID: pgUUID(id)}); err != nil {
		return CheckoutSession{}, fmt.Errorf("billing: record session: %w", err)
	}
	return CheckoutSession{URL: address, Environment: c.Mode, Email: o.email}, nil
}

// ReceiveDodo verifies and processes one webhook: dodo.ErrBadSignature for one that is not Dodo's, ErrBadEvent for a signed
// one that cannot be read; any other error asks Dodo to send it again.
func (s *Service) ReceiveDodo(ctx context.Context, header http.Header, body []byte) error {
	if s.d.Config == nil || s.d.Config.Dodo == nil {
		return ErrBillingOff
	}
	signer, err := dodo.NewSigner(s.d.Config.Dodo.WebhookSecret)
	if err != nil {
		return err
	}
	id, err := signer.Verify(header, body, s.d.Now())
	if err != nil {
		return err
	}
	e, err := dodo.DecodeEvent(body)
	if err != nil {
		return errors.Join(ErrBadEvent, err)
	}
	switch e.Kind {
	case dodo.Paid:
		return s.dodoPaid(ctx, id, e.At, e.Payment)
	case dodo.Refunded:
		return s.process(ctx, s.dodoRefund(id, e.At, e.Refund))
	case dodo.Disputed:
		if e.Dispute.Lost {
			return s.process(ctx, s.dodoDispute(id, e.At, e.Dispute))
		}
	}
	return nil // nothing it changes here: not kept, it may be about another product's customer
}

// ErrBadEvent is a signed webhook that cannot be read: sending it again would not help.
var ErrBadEvent = errors.New("billing: the event cannot be read")

// ReadDodoPayment applies a payment as Dodo's API tells it, for an event that never came (worker dodo-payment, dodo-since):
// what an event brought already changes nothing. false = it is not paid, or not of ours.
func (s *Service) ReadDodoPayment(ctx context.Context, id string) (bool, error) {
	if s.d.Dodo == nil {
		return false, ErrBillingOff
	}
	at := s.d.Now()
	p, err := s.d.Dodo.Payment(ctx, id)
	if err != nil {
		return false, fmt.Errorf("billing: read payment: %w", err)
	}
	if !p.Succeeded {
		return false, nil
	}
	if co, product, err := s.dodoCheckout(ctx, p); err != nil || co == nil && product == "" {
		return false, err
	}
	return true, s.dodoPaid(ctx, "read-"+p.ID, at, p)
}

// DodoPaidSince reads every payment of the brand that sells Chill since then (ReadDodoPayment) and returns how many were ours.
func (s *Service) DodoPaidSince(ctx context.Context, since time.Time) (int, error) {
	if s.d.Dodo == nil {
		return 0, ErrBillingOff
	}
	p, err := s.d.Dodo.Product(ctx, s.d.Config.Dodo.ProductChill)
	if err != nil {
		return 0, fmt.Errorf("billing: the brand: %w", err)
	}
	ids, err := s.d.Dodo.PaidSince(ctx, p.BrandID, since)
	if err != nil {
		return 0, fmt.Errorf("billing: list payments: %w", err)
	}
	ours := 0
	var errs []error
	for _, id := range ids {
		ok, err := s.ReadDodoPayment(ctx, id)
		if err != nil {
			errs = append(errs, fmt.Errorf("payment %s: %w", id, err))
		} else if ok {
			ours++
		}
	}
	return ours, errors.Join(errs...)
}

// dodoCheckout is the checkout a payment is for (nil = none of ours) and our product it bought by Dodo's catalog ("" = none
// of ours).
func (s *Service) dodoCheckout(ctx context.Context, p dodo.Payment) (*q.BillingDodoCheckout, string, error) {
	product := ""
	if len(p.Products) == 1 {
		switch c := s.d.Config.Dodo; p.Products[0] {
		case c.ProductChill:
			product = ProductChill
		case c.ProductYear:
			product = ProductYearPass
		case c.ProductFull:
			product = ProductLifetime
		}
	}
	id, err := uuid.Parse(p.CheckoutID)
	if err != nil {
		id = uuid.Nil
	}
	co, err := q.New(s.d.Pool).FindDodoCheckout(ctx, q.FindDodoCheckoutParams{ID: pgUUID(id), SessionID: pgText(p.SessionID)})
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, product, nil
	}
	if err != nil {
		return nil, "", fmt.Errorf("billing: checkout: %w", err)
	}
	return &co, product, nil
}

// dodoPaid processes a completed payment: first what went back of it already, which its state at this moment may tell
// before the refund's own event, then the payment.
func (s *Service) dodoPaid(ctx context.Context, event string, at time.Time, p dodo.Payment) error {
	co, product, err := s.dodoCheckout(ctx, p)
	if err != nil {
		return err
	}
	if co == nil && product == "" {
		return nil // the business sells other things too: nothing of it is kept
	}
	note := ""
	own := false // the payment is the one of its checkout
	switch {
	case product == "" || co != nil && co.Product != product:
		note = "another product than the checkout's"
	case co != nil && (p.Currency != "USD" || p.Amount < co.AmountMinor):
		note = "paid less than the checkout asked"
	case co != nil:
		if own, err = s.ownDodoPayment(ctx, *co, p.ID); err != nil {
			return err
		}
	}
	for _, r := range p.Refunds {
		r.PaymentID = p.ID
		if err := s.process(ctx, s.dodoRefund(event+"/"+r.ID, at, r)); err != nil {
			return err
		}
	}
	for _, d := range p.Disputes {
		if d.PaymentID = p.ID; d.Lost {
			if err := s.process(ctx, s.dodoDispute(event+"/"+d.ID, at, d)); err != nil {
				return err
			}
		}
	}
	paidAt := p.CreatedAt
	if paidAt.IsZero() {
		paidAt = at
	}
	b := sale{payment: payment{till: site.Dodo, txn: p.ID, amount: p.Amount, currency: p.Currency, origin: "web", at: pgTS(paidAt), status: "paid"},
		product: product, units: p.Units, note: note, payer: func(context.Context) (string, error) { return p.Email, nil }}
	if co != nil && co.UserID.Valid {
		b.user = uuid.UUID(co.UserID.Bytes)
	}
	return s.process(ctx, happening{till: site.Dodo, ID: event, Type: "payment.succeeded", at: at, payload: dodoPayload(map[string]any{"id": p.ID}),
		effects: func(ctx context.Context) (effects, error) {
			if b.user == uuid.Nil && !own && b.product != ProductChill && p.Email != "" {
				// A year bought by a payment link of Dodo's own: the account with the payer's address.
				if u, err := q.New(s.d.Pool).GetUserByEmail(ctx, p.Email); err == nil {
					b.user = uuid.UUID(u.ID.Bytes)
				} else if !errors.Is(err, pgx.ErrNoRows) {
					return effects{}, fmt.Errorf("billing: user: %w", err)
				}
			}
			return s.paidEffects(ctx, b)
		}})
}

// ownDodoPayment gives the checkout its payment: from now on the payment's id names what the checkout's named, as Paddle's
// transaction does from the start. false = another payment paid this checkout before.
func (s *Service) ownDodoPayment(ctx context.Context, co q.BillingDodoCheckout, paymentID string) (bool, error) {
	own := false
	err := s.inTx(ctx, func(qs *q.Queries) error {
		n, err := qs.PaidDodoCheckout(ctx, q.PaidDodoCheckoutParams{PaymentID: pgText(paymentID), ID: co.ID})
		if err != nil || n == 0 {
			return err
		}
		own = true
		id := uuid.UUID(co.ID.Bytes).String()
		return errors.Join(qs.NameDodoGuest(ctx, q.NameDodoGuestParams{PaymentID: paymentID, CheckoutID: id}),
			qs.NameDodoLifetime(ctx, q.NameDodoLifetimeParams{PaymentID: paymentID, CheckoutID: id}))
	})
	if err != nil {
		return false, fmt.Errorf("billing: the checkout's payment: %w", err)
	}
	return own, nil
}

// dodoRefund and dodoDispute are Dodo's words for money that went back, kept in the one shape the queries read (Paddle's
// adjustments), without anything about the buyer.
func (s *Service) dodoRefund(event string, at time.Time, r dodo.Refund) happening {
	b := moneyBack{till: site.Dodo, event: event, id: r.ID, txn: r.PaymentID, full: !r.Partial, currency: r.Currency}
	if r.Amount != nil {
		b.amount = *r.Amount
	}
	return s.dodoBack("adjustment.refund", "refund", at, b)
}

func (s *Service) dodoDispute(event string, at time.Time, d dodo.Dispute) happening {
	return s.dodoBack("adjustment.dispute", "chargeback", at, moneyBack{till: site.Dodo, event: event, id: d.ID, txn: d.PaymentID, full: true})
}

func (s *Service) dodoBack(typ, action string, at time.Time, b moneyBack) happening {
	kind := "partial"
	if b.full {
		kind = "full"
	}
	return happening{till: site.Dodo, ID: b.event, Type: typ, at: at, foreign: true,
		payload: dodoPayload(map[string]any{"id": b.id, "transaction_id": b.txn, "status": "approved", "action": action, "type": kind,
			"totals": map[string]string{"total": strconv.FormatInt(b.amount, 10)}}),
		effects: func(ctx context.Context) (effects, error) { return s.backEffects(ctx, b) }}
}

// dodoPayload is {"data": …} of plain values, which always encodes.
func dodoPayload(data map[string]any) []byte {
	b, _ := json.Marshal(map[string]any{"data": data}) //nolint:errchkjson // strings and maps of strings
	return b
}

// CheckDodo compares the three products at Dodo with what this server sells, when it starts: Dodo charges what its product
// costs, not what our pages say. A difference, or a key Dodo refuses, shuts the till (nothing is sold there; the payments
// made before are still received) and is logged; an outage leaves it open.
func (s *Service) CheckDodo(ctx context.Context) {
	if !s.Enabled() || s.d.Config.Dodo == nil || s.d.Dodo == nil {
		return
	}
	c := s.d.Config.Dodo
	for _, w := range []struct {
		name, id string
		cents    int64
		any      bool
	}{{"chill", c.ProductChill, chillMinor, false}, {"year", c.ProductYear, YearPassUSD * 100, false}, {"full", c.ProductFull, 0, true}} {
		p, err := s.d.Dodo.Product(ctx, w.id)
		var unreachable error
		if err != nil && !dodo.Refused(err) {
			unreachable = err
		}
		problem := ""
		switch {
		case unreachable != nil:
			s.d.Log.WarnContext(ctx, "billing: Dodo's products could not be checked", "product", w.name, "err", unreachable)
			continue
		case err != nil:
			problem = err.Error()
		case p.Currency != "USD" || !p.TaxInclusive || p.Discounted:
			problem = "it must be in USD, the tax inside the price, without a discount"
		case p.AnyAmount != w.any:
			problem = fmt.Sprintf("\"pay what you want\" must be %v", w.any)
		case !w.any && p.Cents != w.cents:
			problem = fmt.Sprintf("it costs %d cents there, %d here", p.Cents, w.cents)
		case w.any && p.Cents > 4900-chillMinor:
			problem = "its minimum is above the cheapest upgrade"
		}
		if problem != "" {
			s.dodoShut.Store(true)
			s.d.Log.ErrorContext(ctx, "billing: Dodo's till stays shut", "product", w.name, "problem", problem)
		}
	}
}

// Receipts are the tills where an account paid, the latest first.
func (s *Service) Receipts(ctx context.Context, userID uuid.UUID) ([]site.Till, error) {
	rows, err := q.New(s.d.Pool).PurchaseProviders(ctx, pgUUID(userID))
	if err != nil {
		return nil, fmt.Errorf("billing: purchases: %w", err)
	}
	tills := make([]site.Till, 0, len(rows))
	for _, r := range rows {
		tills = append(tills, site.Till(r.Provider))
	}
	return tills, nil
}

// PortalDodo is a session of Dodo's customer portal, with the account's receipts, for its latest payment there. A payment
// made under another address (claimed with the browser's cookie) may belong to somebody else's customer, whose other
// payments the portal shows: ErrCustomerTaken, support sends the receipt.
func (s *Service) PortalDodo(ctx context.Context, userID uuid.UUID, page Page) (string, error) {
	qs := q.New(s.d.Pool)
	rows, err := qs.PurchaseProviders(ctx, pgUUID(userID))
	if err != nil {
		return "", fmt.Errorf("billing: purchases: %w", err)
	}
	for _, r := range rows {
		if site.Till(r.Provider) != site.Dodo || s.d.Dodo == nil {
			continue
		}
		u, err := qs.GetUserByID(ctx, pgUUID(userID))
		if err != nil {
			return "", fmt.Errorf("billing: user: %w", err)
		}
		p, err := s.d.Dodo.Payment(ctx, r.Latest)
		if err != nil {
			return "", fmt.Errorf("billing: read payment: %w", err)
		}
		if p.CustomerID == "" || !strings.EqualFold(p.Email, u.Email) {
			return "", ErrCustomerTaken
		}
		link, err := s.d.Dodo.PortalURL(ctx, p.CustomerID, page.Origin+"/app/settings")
		if err != nil {
			return "", fmt.Errorf("billing: portal session: %w", err)
		}
		return link, nil
	}
	return "", ErrNoCustomer
}

func (s *Service) inTx(ctx context.Context, fn func(qs *q.Queries) error) error {
	tx, err := s.d.Pool.Begin(ctx)
	if err != nil {
		return fmt.Errorf("billing: begin: %w", err)
	}
	defer func() { _ = tx.Rollback(ctx) }()
	if err := fn(q.New(tx)); err != nil {
		return err
	}
	if err := tx.Commit(ctx); err != nil {
		return fmt.Errorf("billing: commit: %w", err)
	}
	return nil
}
