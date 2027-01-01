package billing

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"

	"todopia/server/internal/billing/paddle"
	"todopia/server/internal/platform/db/q"
	"todopia/server/internal/platform/site"
)

// errDuplicate rolls back the processing of an event already stored.
var errDuplicate = errors.New("billing: event already processed")

// Products, as the checkout's custom_data and billing_purchase / billing_subscription name them.
const (
	ProductLifetime   = "lifetime"
	ProductProMonthly = "pro-monthly"
	ProductProYearly  = "pro-yearly"
	// ProductYearPass is the one-time year pass (pay once, ADR 0088).
	ProductYearPass = "year-pass"
	// ProductChill is Chill, bought once (ADR 0110).
	ProductChill = "chill"
)

// effects is what one event changes: the facts written in the event's transaction, and what follows its commit.
type effects struct {
	// handled is an event of a type that changes facts; any other is stored and ignored.
	handled bool
	// user is the account the event is about; uuid.Nil = none known.
	user uuid.UUID
	// note is stored as the event's error when it changes nothing it should have (no account, an unknown product).
	note string
	// guest writes what an event changes of a purchase no account has (guest.go); user is uuid.Nil then.
	guest func(ctx context.Context, qs *q.Queries) error
	// apply writes the facts (nil = nothing to write).
	apply func(ctx context.Context, qs *q.Queries, out *outcome) error
}

// outcome is what apply did, for after the commit.
type outcome struct {
	lifetimeChanged bool
	// halves is set when a Lifetime bought as an upgrade and the Chill it took off its price are no longer both paid: the
	// transaction of the other one, logged after the commit (a person decides; nothing paid is taken away).
	halves string
	// quantity is a newly recorded purchase's units when more than one (0 otherwise), logged after the commit.
	quantity int
	funnel   []func(ctx context.Context) error
}

// Process applies one Paddle event, a webhook's or the events list's (billing spec §5.6), idempotently by its id:
// the event is stored in billing_event and its facts written in one transaction with the account's recompute
// (Engine.ApplySystemFn); an event already stored changes nothing. The product is the catalog's (productOf), never
// custom_data's. transaction.completed records a purchase (a Lifetime grants it, only when Checkout opened that
// transaction for the account, billing_lifetime_checkout; one whose full refund arrived first
// is recorded refunded), subscription.* upserts the subscription unless the stored row comes from a later event, and
// an approved refund or chargeback of a whole Lifetime, year pass or Chill purchase revokes it (a refunded upgrade leaves
// the Chill it stood on); everything else is stored and ignored.
// An event never binds a Paddle customer to an account. An event for no known account or of an unknown product is
// stored, logged as an error and acknowledged (nil). After the commit the funnel hears of a payment (once per
// transaction) or an approved refund; a purchase of more than one unit still grants one entitlement and is logged at
// Warn; an account with a paid Lifetime then has its running subscriptions cancelled at their period's end (again on a
// redelivery, so Paddle's retry of a failed cancel completes it).
func (s *Service) Process(ctx context.Context, e paddle.Event) error {
	payload, err := json.Marshal(e)
	if err != nil {
		return fmt.Errorf("billing: encode event %s: %w", e.ID, err)
	}
	return s.process(ctx, happening{till: site.Paddle, ID: e.ID, Type: e.Type, at: e.OccurredAt, payload: payload,
		effects: func(ctx context.Context) (effects, error) { return s.effectsOf(ctx, e) }})
}

// happening is one event of either till: what is stored of it, and what it changes.
type happening struct {
	till     site.Till
	ID, Type string
	at       time.Time
	payload  []byte
	effects  func(ctx context.Context) (effects, error)
	// foreign is an event that may be about what this server never sold (Dodo's business has other products): no account for
	// it is no error.
	foreign bool
}

func (s *Service) process(ctx context.Context, e happening) error {
	err := s.processOnce(ctx, e)
	for range 2 { // a purchase without an account met its account in between: look again
		if !errors.Is(err, errMoved) {
			break
		}
		err = s.processOnce(ctx, e)
	}
	return err
}

func (s *Service) processOnce(ctx context.Context, e happening) error {
	if !s.Enabled() {
		return ErrBillingOff
	}
	eff, err := e.effects(ctx)
	if err != nil {
		return err
	}
	if eff.user == uuid.Nil && eff.guest != nil {
		return s.processGuest(ctx, e, eff.guest)
	}
	if eff.user == uuid.Nil {
		if eff.handled && eff.note == "" && !e.foreign {
			eff.note = "no known account"
		}
		n, err := s.storeEvent(ctx, q.New(s.d.Pool), e, eff.note)
		if err != nil {
			return err
		}
		if n == 1 && eff.handled && eff.note != "" {
			s.d.Log.ErrorContext(ctx, "billing: event not applied", "event", e.ID, "type", e.Type, "reason", eff.note)
		}
		return nil
	}
	ws, err := s.workspaceOf(ctx, eff.user)
	if err != nil {
		return err
	}
	var out outcome
	err = s.recompute(ctx, eff.user, ws, func(ctx context.Context, qs *q.Queries) error {
		n, err := s.storeEvent(ctx, qs, e, eff.note)
		if err != nil {
			return err
		}
		if n == 0 {
			return errDuplicate
		}
		if eff.apply == nil {
			return nil
		}
		return eff.apply(ctx, qs, &out)
	})
	switch {
	case errors.Is(err, errDuplicate):
	case err != nil:
		return fmt.Errorf("billing: event %s (%s): %w", e.ID, e.Type, err)
	default:
		if eff.note != "" {
			s.d.Log.ErrorContext(ctx, "billing: event not applied", "event", e.ID, "type", e.Type, "user", eff.user, "reason", eff.note)
		}
		if out.quantity > 1 {
			// One entitlement whatever the units: the checkout should not have allowed more than one (the Lifetime's
			// price limits it, the Pro prices' catalog limits should).
			s.d.Log.WarnContext(ctx, "billing: a purchase of more than one unit grants one entitlement", "event", e.ID,
				"user", eff.user, "quantity", out.quantity)
		}
		if out.halves != "" {
			s.d.Log.ErrorContext(ctx, "billing: an upgrade stands on a refunded Chill: refund both or neither", "event", e.ID,
				"user", eff.user, "transaction", out.halves)
		}
		if out.lifetimeChanged {
			s.dropOffer()
		}
		for _, f := range out.funnel {
			if err := f(ctx); err != nil {
				s.d.Log.WarnContext(ctx, "billing: funnel", "event", e.ID, "user", eff.user, "err", err)
			}
		}
	}
	return s.cancelSubsOfPaid(ctx, eff.user)
}

// storeEvent inserts the event into billing_event (processed now, with note as its error when set); 0 = already
// stored.
func (s *Service) storeEvent(ctx context.Context, qs *q.Queries, e happening, note string) (int64, error) {
	now := s.now()
	n, err := qs.InsertBillingEvent(ctx, q.InsertBillingEventParams{
		Provider: string(e.till), EventID: e.ID, Type: e.Type, OccurredAt: pgTS(e.at), ReceivedAt: pgTS(now), Payload: e.payload,
		ProcessedAt: pgTS(now), Error: pgtype.Text{String: note, Valid: note != ""},
	})
	if err != nil {
		return 0, fmt.Errorf("billing: store event %s: %w", e.ID, err)
	}
	return n, nil
}

// effectsOf reads what the event is about, outside any transaction: the account and the writes to make.
func (s *Service) effectsOf(ctx context.Context, e paddle.Event) (effects, error) {
	switch e.Type {
	case "transaction.completed":
		return s.transactionEffects(ctx, e)
	case "subscription.created", "subscription.activated", "subscription.trialing", "subscription.updated",
		"subscription.past_due", "subscription.paused", "subscription.resumed", "subscription.canceled":
		return s.subscriptionEffects(ctx, e)
	case "adjustment.created", "adjustment.updated":
		return s.adjustmentEffects(ctx, e)
	}
	return effects{}, nil // stored and ignored
}

func (s *Service) transactionEffects(ctx context.Context, e paddle.Event) (effects, error) {
	tx, err := e.Transaction()
	if err != nil {
		return effects{handled: true, note: "undecodable data"}, nil
	}
	user, err := s.userOf(ctx, tx.CustomData.String("user_id"), tx.CustomerID)
	if err != nil {
		return effects{}, err
	}
	product, units := s.productOf(tx.Items)
	total, err := tx.Details.Totals.TotalMinor()
	note := ""
	switch {
	case product == "":
		note = "unknown product"
	case err != nil:
		note = "unreadable total"
	}
	currency := tx.CurrencyCode
	if currency == "" {
		currency = tx.Details.Totals.CurrencyCode
	}
	return s.paidEffects(ctx, sale{payment: payment{till: site.Paddle, txn: tx.ID, amount: total, currency: currency, origin: tx.Origin, at: pgTS(e.OccurredAt),
		status: "paid"}, product: product, units: units, user: user, note: note,
		payer: func(ctx context.Context) (string, error) {
			if tx.CustomerID == "" || s.d.Paddle == nil {
				return "", nil
			}
			email, err := s.d.Paddle.CustomerEmail(ctx, tx.CustomerID)
			if err != nil && !refused(err) {
				return "", err
			}
			return email, nil
		}})
}

// sale is a completed payment as either till tells it.
type sale struct {
	payment
	// product is one of ours, by the till's catalog alone.
	product string
	units   int
	// user is the account it is for; uuid.Nil = none known.
	user uuid.UUID
	// payer is the address of who paid, asked only when no account is known; "" = the till cannot say.
	payer func(ctx context.Context) (string, error)
	// note is why it changes nothing; "" = it does.
	note string
}

// paidEffects is what a completed payment changes, whichever till it came from.
func (s *Service) paidEffects(ctx context.Context, b sale) (effects, error) {
	user := b.user
	// A checkout opened without an account whose browser has signed in since (guest.go).
	switch g, err := q.New(s.d.Pool).GetGuestPurchase(ctx, q.GetGuestPurchaseParams{Provider: string(b.till), PaddleTransactionID: b.txn}); {
	case err == nil && g.UserID.Valid:
		user = uuid.UUID(g.UserID.Bytes)
	case err != nil && !errors.Is(err, pgx.ErrNoRows):
		return effects{}, fmt.Errorf("billing: guest purchase: %w", err)
	}
	eff := effects{handled: true, user: user, note: b.note}
	if b.note != "" {
		return eff, nil
	}
	if b.product == ProductLifetime && user != uuid.Nil {
		// Only a transaction Checkout opened for the account grants the Lifetime: Paddle.js opened by hand on a catalog
		// price of the Lifetime product (the client token is public) must not buy it at that price.
		opened, err := q.New(s.d.Pool).LifetimeCheckoutOpened(ctx, q.LifetimeCheckoutOpenedParams{
			Provider: string(b.till), PaddleTransactionID: b.txn, UserID: pgUUID(user),
		})
		if err != nil {
			return effects{}, fmt.Errorf("billing: lifetime checkout: %w", err)
		}
		if !opened {
			eff.note = "lifetime transaction not opened by the server"
			return eff, nil
		}
	}
	if b.product == ProductChill && user == uuid.Nil {
		var err error
		eff, err = s.guestPayment(ctx, b)
		if err != nil || eff.user == uuid.Nil {
			return eff, err
		}
		user = eff.user
	}
	eff.apply = func(ctx context.Context, qs *q.Queries, out *outcome) error {
		p := b.payment
		// A full refund or chargeback stored before this event (the tills do not deliver in order): the purchase is
		// recorded refunded and grants nothing.
		early, err := qs.BillingTransactionRefundsBefore(ctx, q.BillingTransactionRefundsBeforeParams{Provider: string(p.till), TransactionID: p.txn})
		if err != nil {
			return fmt.Errorf("billing: earlier refunds: %w", err)
		}
		if early.Full || early.Largest >= p.amount {
			p.status = "refunded"
		}
		recorded := false
		if b.product == ProductChill {
			if recorded, err = s.recordChill(ctx, qs, user, p); err != nil {
				return err
			}
		} else {
			n, err := qs.InsertBillingPurchase(ctx, p.row(user, b.product))
			if err != nil {
				return fmt.Errorf("billing: insert purchase: %w", err)
			}
			recorded = n == 1
		}
		if !recorded {
			return nil // the transaction is recorded already
		}
		out.lifetimeChanged = b.product == ProductLifetime && p.status == "paid"
		if out.lifetimeChanged {
			// The upgrade's checkout stayed open while its Chill was refunded: it is paid, so it grants, and a person looks.
			switch refunded, err := qs.UpgradedChillRefunded(ctx, q.UpgradedChillRefundedParams{Provider: string(p.till), PaddleTransactionID: p.txn}); {
			case err != nil:
				return fmt.Errorf("billing: upgraded Chill: %w", err)
			case refunded:
				out.halves = p.txn
			}
		}
		if b.units > 1 {
			out.quantity = b.units
		}
		paid := b.product
		if p.origin == "subscription_recurring" {
			paid += "-renewal"
		}
		out.funnel = append(out.funnel, func(ctx context.Context) error {
			return s.d.Funnel.Paid(ctx, user, p.amount, p.currency, paid)
		})
		return nil
	}
	return eff, nil
}

func (s *Service) subscriptionEffects(ctx context.Context, e paddle.Event) (effects, error) {
	sub, err := e.Subscription()
	if err != nil {
		return effects{handled: true, note: "undecodable data"}, nil
	}
	user, err := s.userOf(ctx, sub.CustomData.String("user_id"), sub.CustomerID)
	if err != nil {
		return effects{}, err
	}
	eff := effects{handled: true, user: user}
	product, _ := s.productOf(sub.Items)
	if product != ProductProMonthly && product != ProductProYearly {
		eff.note = "unknown product"
		return eff, nil
	}
	row := q.UpsertBillingSubscriptionParams{PaddleSubscriptionID: sub.ID, UserID: pgUUID(user), Product: product,
		Status: sub.Status, LastEventAt: pgTS(e.OccurredAt)}
	if p := sub.CurrentBillingPeriod; p != nil && !p.EndsAt.IsZero() {
		row.PeriodEndsAt = pgTS(p.EndsAt)
	}
	switch c := sub.ScheduledChange; {
	case c != nil && c.Action == "cancel":
		row.ScheduledCancel = true
		row.CancelAt = pgTS(c.EffectiveAt)
	case sub.CanceledAt != nil:
		row.CancelAt = pgTS(*sub.CanceledAt)
	}
	eff.apply = func(ctx context.Context, qs *q.Queries, _ *outcome) error {
		if _, err := qs.UpsertBillingSubscription(ctx, row); err != nil {
			return fmt.Errorf("billing: upsert subscription: %w", err)
		}
		return nil
	}
	return eff, nil
}

func (s *Service) adjustmentEffects(ctx context.Context, e paddle.Event) (effects, error) {
	adj, err := e.Adjustment()
	if err != nil {
		return effects{handled: true, note: "undecodable data"}, nil
	}
	if adj.Status != "approved" || (adj.Action != "refund" && adj.Action != "chargeback") {
		return effects{}, nil // stored and ignored
	}
	amount, err := adj.Totals.TotalMinor()
	note := ""
	if err != nil {
		note = "unreadable total"
	}
	currency := adj.CurrencyCode
	if currency == "" {
		currency = adj.Totals.CurrencyCode
	}
	return s.backEffects(ctx, moneyBack{till: site.Paddle, event: e.ID, id: adj.ID, txn: adj.TransactionID, customer: adj.CustomerID, full: adj.Type == "full", amount: amount,
		currency: currency, note: note})
}

// moneyBack is an approved refund or a lost chargeback as either till tells it.
type moneyBack struct {
	till site.Till
	// event is the event's id, id the refund's or the dispute's own, txn the payment's.
	event, id, txn string
	// customer is Paddle's; "" at Dodo.
	customer string
	full     bool
	amount   int64
	currency string
	note     string
}

// backEffects takes back exactly what the payment gave: a whole Lifetime, year or Chill; a part of the money changes nothing.
func (s *Service) backEffects(ctx context.Context, b moneyBack) (effects, error) {
	purchase, err := q.New(s.d.Pool).GetBillingPurchase(ctx, q.GetBillingPurchaseParams{Provider: string(b.till), PaddleTransactionID: b.txn})
	known := err == nil
	if err != nil && !errors.Is(err, pgx.ErrNoRows) {
		return effects{}, fmt.Errorf("billing: purchase: %w", err)
	}
	purchaseUser := ""
	if known && purchase.UserID.Valid {
		purchaseUser = uuid.UUID(purchase.UserID.Bytes).String()
	}
	user, err := s.userOf(ctx, purchaseUser, b.customer)
	if err != nil {
		return effects{}, err
	}
	eff := effects{handled: true, user: user, note: b.note}
	if b.note != "" {
		return eff, nil
	}
	if !known {
		guest, err := s.guestRefund(ctx, b)
		if err != nil {
			return effects{}, err
		}
		if guest != nil {
			return effects{handled: true, guest: guest}, nil
		}
	}
	eff.apply = func(ctx context.Context, qs *q.Queries, out *outcome) error {
		if known && (purchase.Product == ProductLifetime || purchase.Product == ProductYearPass || purchase.Product == ProductChill) &&
			(b.full || b.amount >= purchase.AmountMinor) {
			n, err := qs.RefundBillingPurchase(ctx, q.RefundBillingPurchaseParams{Provider: string(b.till), PaddleTransactionID: b.txn})
			if err != nil {
				return fmt.Errorf("billing: refund purchase: %w", err)
			}
			out.lifetimeChanged = n > 0 && purchase.Product == ProductLifetime
			if n > 0 && purchase.Product == ProductChill {
				switch up, err := qs.PaidUpgradeOfChill(ctx, q.PaidUpgradeOfChillParams{ChillProvider: string(b.till), ChillTransactionID: b.txn}); {
				case err == nil:
					out.halves = up
				case !errors.Is(err, pgx.ErrNoRows):
					return fmt.Errorf("billing: upgrade of a refunded Chill: %w", err)
				}
			}
		}
		seen, err := qs.BillingAdjustmentApprovedBefore(ctx, q.BillingAdjustmentApprovedBeforeParams{Provider: string(b.till), EventID: b.event, AdjustmentID: b.id})
		if err != nil {
			return fmt.Errorf("billing: earlier approval: %w", err)
		}
		if !seen {
			product := purchase.Product // "" for a transaction we never recorded
			out.funnel = append(out.funnel, func(ctx context.Context) error {
				return s.d.Funnel.Refunded(ctx, user, b.amount, b.currency, product)
			})
		}
		return nil
	}
	return eff, nil
}

// userOf is the account an event names: custom_data's user_id when it is an account, else the account whose Paddle
// customer it is (bound by the server's checkout, never by an event); uuid.Nil when neither is known.
func (s *Service) userOf(ctx context.Context, userID, customer string) (uuid.UUID, error) {
	qs := q.New(s.d.Pool)
	if id, err := uuid.Parse(userID); err == nil {
		switch _, err := qs.GetUserByID(ctx, pgUUID(id)); {
		case err == nil:
			return id, nil
		case !errors.Is(err, pgx.ErrNoRows):
			return uuid.Nil, fmt.Errorf("billing: user: %w", err)
		}
	}
	if customer == "" {
		return uuid.Nil, nil
	}
	a, err := qs.GetBillingAccountByCustomer(ctx, pgtype.Text{String: customer, Valid: true})
	switch {
	case err == nil:
		return uuid.UUID(a.UserID.Bytes), nil
	case errors.Is(err, pgx.ErrNoRows):
		return uuid.Nil, nil
	default:
		return uuid.Nil, fmt.Errorf("billing: account by customer: %w", err)
	}
}

// productOf is the product of an item list by the configured catalog alone: a Pro, year pass or Chill price id, or a price of the
// Lifetime product; "" when no item matches. custom_data never decides it: a client-side Paddle.js checkout may set
// it to anything over any price of the account. The units are the matched item's (a missing quantity counts as one),
// never another item's.
func (s *Service) productOf(items []paddle.Item) (string, int) {
	c := s.d.Config
	for _, it := range items {
		units := max(it.Quantity, 1)
		switch {
		case it.Price.ID != "" && it.Price.ID == c.PriceMonthly:
			return ProductProMonthly, units
		case it.Price.ID != "" && it.Price.ID == c.PriceYearly:
			return ProductProYearly, units
		case it.Price.ID != "" && it.Price.ID == c.PriceYearPass:
			return ProductYearPass, units
		case it.Price.ID != "" && it.Price.ID == c.PriceChill:
			return ProductChill, units
		case it.Price.ProductID != "" && it.Price.ProductID == c.LifetimeProduct:
			return ProductLifetime, units
		}
	}
	return "", 0
}

// running is a subscription status that is billed (or about to be): one more would charge twice.
func running(status string) bool {
	return status == "active" || status == "trialing" || status == "past_due"
}

// cancelSubsOfPaid schedules the cancel, at its period's end, of every running subscription of an account with a
// paid Lifetime or a paid year pass that has none scheduled yet (billing spec §5.5, ADR 0088: no double charge; a pass
// then starts where the paid period ends), and marks it so until Paddle's event says the same; a comped Lifetime
// leaves subscriptions alone. Every subscription is tried; Paddle's refusal
// (a 4xx but 429) is logged as an error and dropped, transient failures (429, 5xx, network) are returned together for a
// retry.
func (s *Service) cancelSubsOfPaid(ctx context.Context, user uuid.UUID) error {
	qs := q.New(s.d.Pool)
	paid, err := qs.HasPaidLifetime(ctx, pgUUID(user))
	if err != nil {
		return fmt.Errorf("billing: lifetime purchase: %w", err)
	}
	if !paid {
		if paid, err = qs.HasPaidPass(ctx, pgUUID(user)); err != nil {
			return fmt.Errorf("billing: year pass purchase: %w", err)
		}
	}
	if !paid {
		return nil // a comped Lifetime leaves a subscription alone
	}
	subs, err := qs.BillingSubscriptionsOfUser(ctx, pgUUID(user))
	if err != nil {
		return fmt.Errorf("billing: subscriptions: %w", err)
	}
	var errs []error
	for _, sub := range subs {
		if !running(sub.Status) || sub.ScheduledCancel {
			continue
		}
		if s.d.Paddle == nil {
			return errors.New("billing: no Paddle client to cancel a subscription")
		}
		if err := s.d.Paddle.CancelAtPeriodEnd(ctx, sub.PaddleSubscriptionID); err != nil {
			var ae *paddle.APIError
			if errors.As(err, &ae) && ae.Status < 500 && ae.Status != http.StatusTooManyRequests {
				// Paddle refused it and will refuse a retry: the owner cancels by hand. A rate limit is transient.
				s.d.Log.ErrorContext(ctx, "billing: Paddle refused a paid account's subscription cancel", "user", user,
					"subscription", sub.PaddleSubscriptionID, "err", err)
				continue
			}
			errs = append(errs, fmt.Errorf("billing: cancel subscription %s: %w", sub.PaddleSubscriptionID, err))
			continue
		}
		if err := qs.SetBillingSubscriptionCancelScheduled(ctx, sub.PaddleSubscriptionID); err != nil {
			errs = append(errs, fmt.Errorf("billing: mark subscription %s: %w", sub.PaddleSubscriptionID, err))
			continue
		}
		s.d.Log.InfoContext(ctx, "billing: a paid account's subscription cancels at its period's end", "user", user,
			"subscription", sub.PaddleSubscriptionID)
	}
	return errors.Join(errs...)
}
