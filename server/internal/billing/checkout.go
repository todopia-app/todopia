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
	"todopia/server/internal/platform/site"
)

// Display prices in US dollars (spec §5.7, ADR 0088); what Paddle charges is its catalog's (TP_PADDLE_PRICE_*). Pro's
// are no longer sold: they stay for the subscriptions still renewing (the switch).
const (
	ProMonthlyUSD = 5.99
	ProYearlyUSD  = 48
	YearPassUSD   = 29
	// ChillUSD is Chill's one-time price (ADR 0110); what Paddle charges is TP_PADDLE_PRICE_CHILL's.
	ChillUSD = 9.99
)

// chillMinor is ChillUSD in cents: the most an upgrade takes off the Lifetime's price.
const chillMinor = 999

// passAhead is how far ahead an account's access may already run for another year pass to be sold (ADR 0088): a
// guard against paying twice by accident, not a cap on stacking.
const passAhead = 12 // months

// offerTTL is how long the public offer's Lifetime count is reused.
const offerTTL = 60 * time.Second

// lifetimeDescription names the Lifetime's non-catalog price on Paddle's checkout and invoice.
const lifetimeDescription = "todopia Founding Lifetime"

// upgradeDescription names an upgrade's: the Lifetime's price less what was paid for Chill (ADR 0110).
const upgradeDescription = "Full version, Lifetime: upgrade from Chill"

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
	// ErrHasChill is a checkout of Chill by an account that owns it.
	ErrHasChill = errors.New("billing: the account has Chill")
	// ErrNoChill is an upgrade asked for an account without Chill: it buys the Lifetime at its whole price.
	ErrNoChill = errors.New("billing: the account has no Chill to upgrade from")
)

// Offer is the public offer (GET /api/billing/offer): the Founding Lifetime's ladder now, the year pass's price and
// Pro's (for the subscriptions still renewing).
type Offer struct {
	Lifetime ladder.State
	// ProMonthly, ProYearly and YearPass are in whole or fractional US dollars.
	ProMonthly, ProYearly, YearPass float64
	// Chill is the price of Chill; 0 = not sold here (no TP_PADDLE_PRICE_CHILL).
	Chill    float64
	Currency string
}

// Upgrade is what an account with Chill pays for the Lifetime now.
type Upgrade struct {
	// Open is false once the ladder is sold out: there is no Lifetime to upgrade to.
	Open        bool
	AmountMinor int64
	Currency    string
	// chill is the Chill purchase taken off the price.
	chill q.BillingPurchase
}

// CheckoutSession is what the page needs to open the checkout. At Paddle: the transaction's id, the client token, the
// environment (sandbox | production) and the account's e-mail address to prefill. At Dodo: the session's address and the
// mode as the environment (test | live).
type CheckoutSession struct {
	TransactionID, ClientToken, Environment, Email string
	// URL is set at Dodo alone.
	URL string
}

// Offer is the public offer; the Lifetime count is read at most once per offerTTL (and again after a Lifetime sale or
// refund this server processed).
func (s *Service) Offer(ctx context.Context) (Offer, error) {
	sold, err := s.lifetimeSold(ctx)
	if err != nil {
		return Offer{}, err
	}
	o := Offer{Lifetime: ladder.StateOf(sold), ProMonthly: ProMonthlyUSD, ProYearly: ProYearlyUSD, YearPass: YearPassUSD,
		Currency: "USD"}
	if s.chillSold() {
		o.Chill = ChillUSD
	}
	return o, nil
}

// chillSold reports whether this server sells Chill.
func (s *Service) chillSold() bool { return s.Enabled() && s.d.Config.PriceChill != "" }

// UpgradeOf is the upgrade of an account with Chill to the full version for good: the Lifetime's price of the moment (the
// ladder's, never a fixed number) less what was paid for Chill. ErrHasLifetime for an account with one, ErrNoChill
// without a paid Chill.
func (s *Service) UpgradeOf(ctx context.Context, userID uuid.UUID) (Upgrade, error) {
	if !s.Enabled() {
		return Upgrade{}, ErrBillingOff
	}
	qs := q.New(s.d.Pool)
	st, err := s.state(ctx, qs, userID)
	if err != nil {
		return Upgrade{}, err
	}
	if st.lifetime {
		return Upgrade{}, ErrHasLifetime
	}
	return upgradeOf(ctx, qs, userID)
}

// upgradeOf reads the ladder's count and the account's Chill. What is taken off is what Paddle was paid for Chill in
// dollars, at most its price: with the tax on top of the price, or in another currency, it is the price itself.
func upgradeOf(ctx context.Context, qs *q.Queries, userID uuid.UUID) (Upgrade, error) {
	p, err := qs.PaidChillOfUser(ctx, pgUUID(userID))
	if errors.Is(err, pgx.ErrNoRows) {
		return Upgrade{}, ErrNoChill
	}
	if err != nil {
		return Upgrade{}, fmt.Errorf("billing: Chill purchase: %w", err)
	}
	n, err := qs.CountPaidLifetime(ctx)
	if err != nil {
		return Upgrade{}, fmt.Errorf("billing: lifetime count: %w", err)
	}
	l := ladder.StateOf(int(n))
	paid := int64(chillMinor)
	if p.Currency == "USD" {
		paid = min(paid, p.AmountMinor)
	}
	return Upgrade{Open: !l.Closed, AmountMinor: int64(l.Price)*100 - paid, Currency: "USD", chill: p}, nil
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
// for an account with a paid Chill less what it paid for it (an upgrade, ADR 0110), Chill at its one-time catalog price
// (ErrHasChill for an account that owns it, ErrUnknownProduct where it is not sold);
// custom_data {user_id, product}; always the account's Paddle customer (customerOf). A Lifetime transaction is
// recorded (billing_lifetime_checkout): only those grant it. ErrHasLifetime for an account with a
// Lifetime; for the year pass, ErrHasSubscription while a subscription renews (cancelled first, the pass starts where
// its paid period ends) and ErrPassAhead while the access runs more than passAhead months ahead; ErrLifetimeClosed when
// the ladder is sold out; ErrPlanRetired for Pro, no longer sold. The funnel hears of the checkout.
func (s *Service) Checkout(ctx context.Context, userID uuid.UUID, product string) (CheckoutSession, error) {
	o, err := s.orderOf(ctx, userID, product, s.chillSold())
	if err != nil {
		return CheckoutSession{}, err
	}
	qs := q.New(s.d.Pool)
	req := paddle.TxRequest{CustomData: map[string]string{"user_id": userID.String(), "product": product}}
	switch product {
	case ProductLifetime:
		req.Custom = &paddle.CustomPrice{ProductID: s.d.Config.LifetimeProduct, AmountMinor: o.amount, Description: lifetimeDescription}
		if o.chill != nil {
			req.Custom.Description = upgradeDescription
		}
	case ProductChill:
		req.PriceID = s.d.Config.PriceChill
	default: // the year pass
		req.PriceID = s.d.Config.PriceYearPass
	}
	if s.d.Paddle == nil {
		return CheckoutSession{}, errors.New("billing: no Paddle client")
	}
	if req.CustomerID, err = s.customerOf(ctx, qs, userID, o.email, o.account); err != nil {
		return CheckoutSession{}, err
	}
	txn, err := s.d.Paddle.CreateTransaction(ctx, req)
	if err != nil {
		return CheckoutSession{}, fmt.Errorf("billing: create transaction: %w", err)
	}
	if req.Custom != nil {
		// Recorded before Paddle.js can open it: only a recorded transaction grants the Lifetime (Process).
		if err := s.recordLifetimeCheckout(ctx, qs, site.Paddle, txn, o); err != nil {
			return CheckoutSession{}, err
		}
	}
	s.reportCheckout(ctx, userID, product)
	return CheckoutSession{TransactionID: txn, ClientToken: s.d.Config.ClientToken, Environment: s.d.Config.Env, Email: o.email}, nil
}

// order is what an account may buy now, and for how much: the same at every till.
type order struct {
	user    uuid.UUID
	email   string
	account accountState
	product string
	// amount is in cents, the tax inside it or on top as the till has it.
	amount int64
	// chill is the Chill purchase an upgrade takes off the Lifetime's price; nil = the whole price.
	chill *q.BillingPurchase
}

// orderOf checks that the account may buy product and prices it (Checkout's rules); chillSold is whether the till sells
// Chill.
func (s *Service) orderOf(ctx context.Context, userID uuid.UUID, product string, chillSold bool) (order, error) {
	if !s.Enabled() {
		return order{}, ErrBillingOff
	}
	switch product {
	case ProductLifetime, ProductYearPass:
	case ProductChill:
		if !chillSold {
			return order{}, ErrUnknownProduct
		}
	case ProductProMonthly, ProductProYearly:
		return order{}, ErrPlanRetired
	default:
		return order{}, ErrUnknownProduct
	}
	qs := q.New(s.d.Pool)
	u, err := qs.GetUserByID(ctx, pgUUID(userID))
	if errors.Is(err, pgx.ErrNoRows) {
		return order{}, ErrUnknownUser
	}
	if err != nil {
		return order{}, fmt.Errorf("billing: user: %w", err)
	}
	st, err := s.state(ctx, qs, userID)
	if err != nil {
		return order{}, err
	}
	if st.lifetime {
		return order{}, ErrHasLifetime
	}
	o := order{user: userID, email: u.Email, account: st, product: product}
	switch product {
	case ProductLifetime:
		n, err := qs.CountPaidLifetime(ctx)
		if err != nil {
			return order{}, fmt.Errorf("billing: lifetime count: %w", err)
		}
		l := ladder.StateOf(int(n))
		if l.Closed {
			return order{}, ErrLifetimeClosed
		}
		o.amount = int64(l.Price) * 100
		switch up, err := upgradeOf(ctx, qs, userID); {
		case err == nil:
			o.amount, o.chill = up.AmountMinor, &up.chill
		case !errors.Is(err, ErrNoChill):
			return order{}, err
		}
	case ProductChill:
		switch _, err := qs.PaidChillOfUser(ctx, pgUUID(userID)); {
		case err == nil:
			return order{}, ErrHasChill
		case !errors.Is(err, pgx.ErrNoRows):
			return order{}, fmt.Errorf("billing: Chill purchase: %w", err)
		}
		o.amount = chillMinor
	default: // the year pass
		if st.subscribed() {
			return order{}, ErrHasSubscription
		}
		switch e, err := qs.GetEntitlement(ctx, pgUUID(userID)); {
		case err != nil && !errors.Is(err, pgx.ErrNoRows):
			return order{}, fmt.Errorf("billing: entitlement: %w", err)
		case err == nil && paidUntil(e).After(s.d.Now().AddDate(0, passAhead, 0)):
			return order{}, ErrPassAhead
		}
		o.amount = YearPassUSD * 100
	}
	return o, nil
}

// paidUntil is the end of the full version, which a year pass moves (zero = no end, or none).
func paidUntil(e q.Entitlement) time.Time {
	if e.FullUntil.Valid {
		return e.FullUntil.Time
	}
	return e.AccessUntil.Time
}

// recordLifetimeCheckout keeps that this server opened a Lifetime checkout, and what it took off its price.
func (s *Service) recordLifetimeCheckout(ctx context.Context, qs *q.Queries, till site.Till, id string, o order) error {
	p := q.InsertLifetimeCheckoutParams{Provider: string(till), PaddleTransactionID: id, UserID: pgUUID(o.user), AmountMinor: o.amount,
		ChillProvider: string(site.Paddle), CreatedAt: pgTS(s.d.Now())}
	if o.chill != nil {
		p.ChillProvider, p.ChillTransactionID = o.chill.Provider, pgText(o.chill.PaddleTransactionID)
	}
	if err := qs.InsertLifetimeCheckout(ctx, p); err != nil {
		return fmt.Errorf("billing: record lifetime checkout: %w", err)
	}
	return nil
}

func (s *Service) reportCheckout(ctx context.Context, userID uuid.UUID, product string) {
	if err := s.d.Funnel.Checkout(ctx, userID, product); err != nil {
		s.d.Log.WarnContext(ctx, "billing: funnel", "user", userID, "err", err)
	}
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
