package billing

import (
	"context"
	"errors"
	"fmt"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"

	"todopia/server/internal/billing/ladder"
	"todopia/server/internal/billing/paddle"
	"todopia/server/internal/platform/db/q"
)

// Display prices in US dollars (spec §5.7, ADR 0088); what Paddle charges is its catalog's (TP_PADDLE_PRICE_*). Pro's
// are no longer sold: they stay for the subscriptions still renewing (the switch).
const (
	ProMonthlyUSD = 5.99
	ProYearlyUSD  = 48
	YearPassUSD   = 29
)

// passAhead is how far ahead an account's access may already run for another year pass to be sold (ADR 0088): a
// guard against paying twice by accident, not a cap on stacking.
const passAhead = 12 // months

// offerTTL is how long the public offer's Lifetime count is reused.
const offerTTL = 60 * time.Second

// lifetimeDescription names the Lifetime's non-catalog price on Paddle's checkout and invoice.
const lifetimeDescription = "todopia Founding Lifetime"

// Checkout errors (billingapi answers them 400 / 409).
var (
	ErrUnknownProduct  = errors.New("billing: unknown product")
	ErrHasLifetime     = errors.New("billing: the account has a lifetime")
	ErrHasSubscription = errors.New("billing: the account has a running subscription")
	ErrLifetimeClosed  = errors.New("billing: the Founding Lifetime is sold out")
	ErrNoCustomer      = errors.New("billing: the account has no Paddle customer yet")
	// ErrCustomerTaken is a Paddle customer of the account's address already bound to another of our accounts (an
	// address moved between accounts, a manual sale): support sorts it out.
	ErrCustomerTaken  = errors.New("billing: the address's Paddle customer is bound to another account")
	ErrNoSubscription = errors.New("billing: the account has no running subscription")
	ErrSamePlan       = errors.New("billing: the subscription is on that plan already")
	ErrPaymentFailed  = errors.New("billing: the subscription's last payment failed")
	// ErrNotScheduled is a resume of a subscription whose cancel is not scheduled: it renews already.
	ErrNotScheduled = errors.New("billing: the subscription has no scheduled cancel")
	// ErrPlanRetired is a checkout of Pro monthly or yearly, no longer sold (ADR 0088): an old cached client.
	ErrPlanRetired = errors.New("billing: the plan is no longer sold")
	// ErrPassAhead is a year pass while the account's access already runs more than passAhead months ahead.
	ErrPassAhead = errors.New("billing: the account's access runs more than a year ahead")
	// ErrHasPass is a resume of a subscription by an account with a paid year pass: it would bill on top of the year.
	ErrHasPass = errors.New("billing: the account has a year pass")
)

// Offer is the public offer (GET /api/billing/offer): the Founding Lifetime's ladder now, the year pass's price and
// Pro's (for the subscriptions still renewing).
type Offer struct {
	Lifetime ladder.State
	// ProMonthly, ProYearly and YearPass are in whole or fractional US dollars.
	ProMonthly, ProYearly, YearPass float64
	Currency                        string
}

// CheckoutSession is what Paddle.js needs to open the checkout of a transaction: its id, the client token, the
// environment (sandbox | production) and the account's e-mail address to prefill.
type CheckoutSession struct {
	TransactionID, ClientToken, Environment, Email string
}

// Offer is the public offer; the Lifetime count is read at most once per offerTTL (and again after a Lifetime sale or
// refund this server processed).
func (s *Service) Offer(ctx context.Context) (Offer, error) {
	sold, err := s.lifetimeSold(ctx)
	if err != nil {
		return Offer{}, err
	}
	return Offer{Lifetime: ladder.StateOf(sold), ProMonthly: ProMonthlyUSD, ProYearly: ProYearlyUSD, YearPass: YearPassUSD,
		Currency: "USD"}, nil
}

func (s *Service) lifetimeSold(ctx context.Context) (int, error) {
	s.offer.mu.Lock()
	defer s.offer.mu.Unlock()
	now := s.d.Now()
	if s.offer.ok && now.Sub(s.offer.at) < offerTTL && !now.Before(s.offer.at) {
		return s.offer.sold, nil
	}
	n, err := q.New(s.d.Pool).CountPaidLifetime(ctx)
	if err != nil {
		return 0, fmt.Errorf("billing: lifetime count: %w", err)
	}
	s.offer.sold, s.offer.at, s.offer.ok = int(n), now, true
	return s.offer.sold, nil
}

// dropOffer forgets the cached Lifetime count.
func (s *Service) dropOffer() {
	s.offer.mu.Lock()
	s.offer.ok = false
	s.offer.mu.Unlock()
}

// Checkout creates the Paddle transaction of a purchase of product (billing spec §5.5, ADR 0088): the year pass with
// its one-time catalog price,
// the Lifetime with a non-catalog price at the ladder's price now (the server's count, never the page's);
// custom_data {user_id, product}; always the account's Paddle customer (customerOf). A Lifetime transaction is
// recorded (billing_lifetime_checkout): only those grant it. ErrHasLifetime for an account with a
// Lifetime; for the year pass, ErrHasSubscription while a subscription renews (cancelled first, the pass starts where
// its paid period ends) and ErrPassAhead while the access runs more than passAhead months ahead; ErrLifetimeClosed when
// the ladder is sold out; ErrPlanRetired for Pro, no longer sold. The funnel hears of the checkout.
func (s *Service) Checkout(ctx context.Context, userID uuid.UUID, product string) (CheckoutSession, error) {
	if !s.Enabled() {
		return CheckoutSession{}, ErrBillingOff
	}
	switch product {
	case ProductLifetime, ProductYearPass:
	case ProductProMonthly, ProductProYearly:
		return CheckoutSession{}, ErrPlanRetired
	default:
		return CheckoutSession{}, ErrUnknownProduct
	}
	qs := q.New(s.d.Pool)
	u, err := qs.GetUserByID(ctx, pgUUID(userID))
	if errors.Is(err, pgx.ErrNoRows) {
		return CheckoutSession{}, ErrUnknownUser
	}
	if err != nil {
		return CheckoutSession{}, fmt.Errorf("billing: user: %w", err)
	}
	st, err := s.state(ctx, qs, userID)
	if err != nil {
		return CheckoutSession{}, err
	}
	if st.lifetime {
		return CheckoutSession{}, ErrHasLifetime
	}
	req := paddle.TxRequest{CustomData: map[string]string{"user_id": userID.String(), "product": product}}
	switch product {
	case ProductLifetime:
		n, err := qs.CountPaidLifetime(ctx)
		if err != nil {
			return CheckoutSession{}, fmt.Errorf("billing: lifetime count: %w", err)
		}
		l := ladder.StateOf(int(n))
		if l.Closed {
			return CheckoutSession{}, ErrLifetimeClosed
		}
		req.Custom = &paddle.CustomPrice{ProductID: s.d.Config.LifetimeProduct, AmountMinor: int64(l.Price) * 100, Description: lifetimeDescription}
	default: // the year pass
		if st.subscribed() {
			return CheckoutSession{}, ErrHasSubscription
		}
		switch e, err := qs.GetEntitlement(ctx, pgUUID(userID)); {
		case err != nil && !errors.Is(err, pgx.ErrNoRows):
			return CheckoutSession{}, fmt.Errorf("billing: entitlement: %w", err)
		case err == nil && e.AccessUntil.Valid && e.AccessUntil.Time.After(s.d.Now().AddDate(0, passAhead, 0)):
			return CheckoutSession{}, ErrPassAhead
		}
		req.PriceID = s.d.Config.PriceYearPass
	}
	if s.d.Paddle == nil {
		return CheckoutSession{}, errors.New("billing: no Paddle client")
	}
	if req.CustomerID, err = s.customerOf(ctx, qs, userID, u.Email, st); err != nil {
		return CheckoutSession{}, err
	}
	txn, err := s.d.Paddle.CreateTransaction(ctx, req)
	if err != nil {
		return CheckoutSession{}, fmt.Errorf("billing: create transaction: %w", err)
	}
	if req.Custom != nil {
		// Recorded before Paddle.js can open it: only a recorded transaction grants the Lifetime (Process).
		if err := qs.InsertLifetimeCheckout(ctx, q.InsertLifetimeCheckoutParams{
			PaddleTransactionID: txn, UserID: pgUUID(userID), AmountMinor: req.Custom.AmountMinor, CreatedAt: pgTS(s.d.Now()),
		}); err != nil {
			return CheckoutSession{}, fmt.Errorf("billing: record lifetime checkout: %w", err)
		}
	}
	if err := s.d.Funnel.Checkout(ctx, userID, product); err != nil {
		s.d.Log.WarnContext(ctx, "billing: funnel", "user", userID, "err", err)
	}
	return CheckoutSession{TransactionID: txn, ClientToken: s.d.Config.ClientToken, Environment: s.d.Config.Env, Email: u.Email}, nil
}

// customerOf is the account's Paddle customer: the remembered one, else Paddle's customer of the account's own
// address (found or created) remembered now. Only this server-side path binds a customer: Paddle's checkout then
// runs on it, so an address typed there cannot tie another person's customer (and portal) to the account.
func (s *Service) customerOf(ctx context.Context, qs *q.Queries, userID uuid.UUID, email string, st accountState) (string, error) {
	if st.customer != "" {
		return st.customer, nil
	}
	if !st.hasAccount {
		if err := s.Recompute(ctx, userID); err != nil { // makes the billing_account
			return "", err
		}
	}
	id, err := s.d.Paddle.CustomerFor(ctx, email)
	if err != nil {
		return "", fmt.Errorf("billing: Paddle customer: %w", err)
	}
	if err := qs.SetBillingCustomer(ctx, q.SetBillingCustomerParams{
		PaddleCustomerID: pgtype.Text{String: id, Valid: true}, UserID: pgUUID(userID),
	}); err != nil {
		return "", fmt.Errorf("billing: set customer: %w", err)
	}
	a, err := qs.GetBillingAccount(ctx, pgUUID(userID))
	if err != nil {
		return "", fmt.Errorf("billing: billing account: %w", err)
	}
	if !a.PaddleCustomerID.Valid {
		s.d.Log.ErrorContext(ctx, "billing: the address's Paddle customer is bound to another account", "user", userID,
			"customer", id)
		return "", ErrCustomerTaken
	}
	return a.PaddleCustomerID.String, nil // a concurrent checkout's, when it won the race
}

// Portal is a Paddle customer-portal session's URL for the account (cancel, payment method, invoices).
// ErrNoCustomer before the account's first checkout.
func (s *Service) Portal(ctx context.Context, userID uuid.UUID) (string, error) {
	if !s.Enabled() {
		return "", ErrBillingOff
	}
	st, err := s.state(ctx, q.New(s.d.Pool), userID)
	if err != nil {
		return "", err
	}
	if st.customer == "" {
		return "", ErrNoCustomer
	}
	var subs []string
	for _, sub := range st.subs {
		if sub.Status != "canceled" {
			subs = append(subs, sub.PaddleSubscriptionID)
		}
	}
	if s.d.Paddle == nil {
		return "", errors.New("billing: no Paddle client")
	}
	u, err := s.d.Paddle.PortalURL(ctx, st.customer, subs)
	if err != nil {
		return "", fmt.Errorf("billing: portal session: %w", err)
	}
	return u, nil
}

// Switch moves the account's running subscription to product (monthly ↔ yearly), prorated immediately; the
// subscription's event brings the change. ErrNoSubscription without one (a scheduled cancel counts as none),
// ErrSamePlan when it is on product already, ErrPaymentFailed while it is past_due.
func (s *Service) Switch(ctx context.Context, userID uuid.UUID, product string) error {
	if !s.Enabled() {
		return ErrBillingOff
	}
	if product != ProductProMonthly && product != ProductProYearly {
		return ErrUnknownProduct
	}
	st, err := s.state(ctx, q.New(s.d.Pool), userID)
	if err != nil {
		return err
	}
	var sub *q.BillingSubscription
	for i := range st.subs {
		if running(st.subs[i].Status) && !st.subs[i].ScheduledCancel {
			sub = &st.subs[i]
			break
		}
	}
	if sub == nil {
		return ErrNoSubscription
	}
	if sub.Product == product {
		return ErrSamePlan
	}
	if sub.Status == "past_due" {
		return ErrPaymentFailed // Paddle refuses to update it until the card is fixed (the portal)
	}
	if s.d.Paddle == nil {
		return errors.New("billing: no Paddle client")
	}
	if err := s.d.Paddle.SwitchPrice(ctx, sub.PaddleSubscriptionID, s.priceOf(product)); err != nil {
		return fmt.Errorf("billing: switch subscription %s: %w", sub.PaddleSubscriptionID, err)
	}
	return nil
}

// Cancel schedules the cancel of the account's running subscription at the end of its billing period (Settings →
// Plan, billing UI polish spec): access lasts to that end; the subscription's event (scheduled_change cancel) brings
// `renews` false. ErrNoSubscription without a running subscription whose cancel is not scheduled yet.
func (s *Service) Cancel(ctx context.Context, userID uuid.UUID) error {
	if !s.Enabled() {
		return ErrBillingOff
	}
	st, err := s.state(ctx, q.New(s.d.Pool), userID)
	if err != nil {
		return err
	}
	var sub *q.BillingSubscription
	for i := range st.subs {
		if running(st.subs[i].Status) && !st.subs[i].ScheduledCancel {
			sub = &st.subs[i]
			break
		}
	}
	if sub == nil {
		return ErrNoSubscription
	}
	if s.d.Paddle == nil {
		return errors.New("billing: no Paddle client")
	}
	if err := s.d.Paddle.CancelAtPeriodEnd(ctx, sub.PaddleSubscriptionID); err != nil {
		return fmt.Errorf("billing: cancel subscription %s: %w", sub.PaddleSubscriptionID, err)
	}
	s.d.Log.InfoContext(ctx, "billing: a subscription cancels at its period's end", "user", userID, "subscription", sub.PaddleSubscriptionID)
	return nil
}

// Resume removes the scheduled cancel of the account's running subscription, so it renews again; the subscription's
// event (no scheduled change) brings `renews` true. ErrHasLifetime for a Lifetime account (its subscription was
// cancelled so it is not billed twice), ErrHasPass for an account with a paid year pass (likewise), ErrNoSubscription without a running subscription, ErrNotScheduled when none
// of them has a scheduled cancel, ErrHasSubscription when another one renews (or is paused) already: a resume would
// bill twice.
func (s *Service) Resume(ctx context.Context, userID uuid.UUID) error {
	if !s.Enabled() {
		return ErrBillingOff
	}
	st, err := s.state(ctx, q.New(s.d.Pool), userID)
	if err != nil {
		return err
	}
	if st.lifetime {
		return ErrHasLifetime
	}
	switch has, err := q.New(s.d.Pool).HasPaidPass(ctx, pgUUID(userID)); {
	case err != nil:
		return fmt.Errorf("billing: year pass purchase: %w", err)
	case has:
		return ErrHasPass
	}
	var sub *q.BillingSubscription
	found := false
	for i := range st.subs {
		if !running(st.subs[i].Status) {
			continue
		}
		found = true
		if st.subs[i].ScheduledCancel {
			sub = &st.subs[i]
			break
		}
	}
	switch {
	case !found:
		return ErrNoSubscription
	case sub == nil:
		return ErrNotScheduled
	case st.subscribed():
		// Another subscription renews already (one bought after this cancel): resuming this one would bill twice.
		return ErrHasSubscription
	case s.d.Paddle == nil:
		return errors.New("billing: no Paddle client")
	}
	if err := s.d.Paddle.RemoveScheduledChange(ctx, sub.PaddleSubscriptionID); err != nil {
		return fmt.Errorf("billing: resume subscription %s: %w", sub.PaddleSubscriptionID, err)
	}
	s.d.Log.InfoContext(ctx, "billing: a subscription's scheduled cancel is removed", "user", userID, "subscription", sub.PaddleSubscriptionID)
	return nil
}

func (s *Service) priceOf(product string) string {
	if product == ProductProYearly {
		return s.d.Config.PriceYearly
	}
	return s.d.Config.PriceMonthly
}

// accountState is what the checkout routes read of an account: its Lifetime (comp or paid), its Paddle customer and
// its subscriptions.
type accountState struct {
	hasAccount bool
	lifetime   bool
	customer   string
	subs       []q.BillingSubscription
}

// subscribed reports a subscription that is billed and not cancelled: a second one would charge twice. A paused one
// counts (it resumes); one whose cancel is scheduled does not (a new checkout may replace it).
func (a accountState) subscribed() bool {
	for _, sub := range a.subs {
		if (running(sub.Status) || sub.Status == "paused") && !sub.ScheduledCancel {
			return true
		}
	}
	return false
}

func (s *Service) state(ctx context.Context, qs *q.Queries, userID uuid.UUID) (accountState, error) {
	var st accountState
	switch a, err := qs.GetBillingAccount(ctx, pgUUID(userID)); {
	case err == nil:
		st.hasAccount, st.lifetime, st.customer = true, a.CompLifetime, a.PaddleCustomerID.String
	case !errors.Is(err, pgx.ErrNoRows):
		return st, fmt.Errorf("billing: billing account: %w", err)
	}
	if !st.lifetime {
		var err error
		if st.lifetime, err = qs.HasPaidLifetime(ctx, pgUUID(userID)); err != nil {
			return st, fmt.Errorf("billing: lifetime purchase: %w", err)
		}
	}
	subs, err := qs.BillingSubscriptionsOfUser(ctx, pgUUID(userID))
	if err != nil {
		return st, fmt.Errorf("billing: subscriptions: %w", err)
	}
	st.subs = subs
	return st, nil
}
