package billing

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"

	"todopia/server/internal/billing/dodo"
	"todopia/server/internal/billing/paddle"
	"todopia/server/internal/identity/secret"
	"todopia/server/internal/platform/db/q"
	"todopia/server/internal/platform/mail"
	"todopia/server/internal/platform/site"
)

// Pay first (spec 2027-01-01-two-levels-two-sites §3, ADR 0111): Chill bought on a site before there is an account.
//
// Nothing here signs anybody in. A purchase belongs to an address (Paddle's word) or to the browser with the cookie, and
// an account takes it only after identity has proved that account's address by a code: when the account is made
// (StartPayFirstTx, StartTx), when the payment's event finds one (Process), or when the signed-in person claims it with
// the cookie (Claim).

const (
	// guestMailDelay lets a person who goes straight on to the code sign in without a second mail.
	guestMailDelay = 3 * time.Minute
	// guestMailAttempts is how often the mail is tried: the purchase waits with or without it.
	guestMailAttempts = 8
	// guestCheckoutLife is how long a checkout nobody paid keeps its tie to the browser.
	guestCheckoutLife = 30 * 24 * time.Hour
)

// errMoved rolls an event back whose purchase found, or lost, its account between the look at it and its transaction:
// Process looks again.
var errMoved = errors.New("billing: the purchase's account changed meanwhile")

// payment is a completed Chill payment.
type payment struct {
	till     site.Till
	txn      string
	amount   int64
	currency string
	origin   string
	at       pgtype.Timestamptz
	status   string // paid, or refunded when its refund came first
}

// row is the payment as the account's purchase of product.
func (p payment) row(userID uuid.UUID, product string) q.InsertBillingPurchaseParams {
	return q.InsertBillingPurchaseParams{Provider: string(p.till), PaddleTransactionID: p.txn, UserID: pgUUID(userID), Product: product,
		AmountMinor: p.amount, Currency: p.currency, Origin: p.origin, Status: p.status, CreatedAt: p.at}
}

// BuyFirst opens the checkout of Chill without an account. claim is the browser's cookie, "" when it has none: it is kept
// while something opened with it is still unpaid (two tabs are one purchase to the person), else a new one is made and
// returned for the cookie. ErrUnknownProduct where Chill is not sold.
func (s *Service) BuyFirst(ctx context.Context, claim string) (CheckoutSession, string, error) {
	if !s.chillSold() {
		return CheckoutSession{}, "", ErrUnknownProduct
	}
	if s.d.Paddle == nil {
		return CheckoutSession{}, "", errors.New("billing: no Paddle client")
	}
	qs := q.New(s.d.Pool)
	claim, err := s.claimFor(ctx, qs, claim)
	if err != nil {
		return CheckoutSession{}, "", err
	}
	txn, err := s.d.Paddle.CreateTransaction(ctx, paddle.TxRequest{PriceID: s.d.Config.PriceChill, CustomData: map[string]string{"product": ProductChill}})
	if err != nil {
		return CheckoutSession{}, "", fmt.Errorf("billing: create transaction: %w", err)
	}
	if err := qs.InsertGuestCheckout(ctx, q.InsertGuestCheckoutParams{Provider: string(site.Paddle), PaddleTransactionID: txn, ClaimHash: secret.Hash(claim), CreatedAt: pgTS(s.now())}); err != nil {
		return CheckoutSession{}, "", fmt.Errorf("billing: record checkout: %w", err)
	}
	return CheckoutSession{TransactionID: txn, ClientToken: s.d.Config.ClientToken, Environment: s.d.Config.Env}, claim, nil
}

// claimFor is the browser's cookie, kept while everything opened with it is still unpaid, else a new one.
func (s *Service) claimFor(ctx context.Context, qs *q.Queries, claim string) (string, error) {
	if secret.WellFormed(claim) {
		rows, err := qs.GuestPurchasesOfClaim(ctx, secret.Hash(claim))
		if err != nil {
			return "", fmt.Errorf("billing: checkouts of the browser: %w", err)
		}
		open := len(rows) > 0
		for _, r := range rows {
			open = open && r.Status == "open" && !r.UserID.Valid
		}
		if open {
			return claim, nil
		}
	}
	claim, err := secret.New()
	if err != nil {
		return "", fmt.Errorf("billing: purchase secret: %w", err)
	}
	return claim, nil
}

// GuestState is what the browser with the cookie may know of its purchase: none, open (not paid yet, or the payment's
// event has not come), waiting (paid: Email, masked, is the address to sign in with; "" when Paddle did not say) or taken
// (an account has it).
type GuestState struct{ State, Email string }

// GuestStateOf reads the purchase of the browser with the cookie claim.
func (s *Service) GuestStateOf(ctx context.Context, claim string) (GuestState, error) {
	if !secret.WellFormed(claim) {
		return GuestState{State: "none"}, nil
	}
	rows, err := q.New(s.d.Pool).GuestPurchasesOfClaim(ctx, secret.Hash(claim))
	if err != nil {
		return GuestState{}, fmt.Errorf("billing: purchase of the browser: %w", err)
	}
	for _, r := range rows {
		if r.Status != "refunded" {
			return GuestState{State: r.Status, Email: maskEmail(r.Email.String)}, nil
		}
	}
	return GuestState{State: "none"}, nil
}

// maskEmail keeps the first letter and the domain: enough for the person who typed it, nothing for anybody else.
func maskEmail(e string) string {
	for i := len(e) - 1; i > 0; i-- {
		if e[i] == '@' {
			return string([]rune(e)[:1]) + "•••" + e[i:]
		}
	}
	return ""
}

// Claim gives the signed-in account what the browser with the cookie claim paid for, under whatever address it paid: who
// holds the cookie is who paid. What is not paid yet becomes the account's when its payment comes. Nothing that another
// account took is moved.
func (s *Service) Claim(ctx context.Context, userID uuid.UUID, claim string) error {
	if !s.Enabled() || !secret.WellFormed(claim) {
		return nil
	}
	hash := secret.Hash(claim)
	qs := q.New(s.d.Pool)
	if err := qs.BindOpenGuestCheckouts(ctx, q.BindOpenGuestCheckoutsParams{UserID: pgUUID(userID), ClaimHash: hash}); err != nil {
		return fmt.Errorf("billing: bind checkouts: %w", err)
	}
	rows, err := qs.GuestPurchasesOfClaim(ctx, hash)
	if err != nil {
		return fmt.Errorf("billing: purchases of the browser: %w", err)
	}
	if len(rows) == 0 || rows[0].Status != "waiting" {
		return nil
	}
	ws, err := s.workspaceOf(ctx, userID)
	if err != nil {
		return err
	}
	var took []payment
	err = s.recompute(ctx, userID, ws, func(ctx context.Context, qs *q.Queries) error {
		took = nil
		rows, err := qs.GuestWaitingOfClaim(ctx, hash) // again, locked: a sign-up may have taken it
		if err != nil {
			return fmt.Errorf("billing: waiting purchases: %w", err)
		}
		took, err = s.take(ctx, qs, userID, rows)
		return err
	})
	if err != nil {
		return err
	}
	s.reportPaid(ctx, userID, took)
	return nil
}

// takeWaiting gives a new account, inside its creation, what waits under its address. The lock on the address makes it and
// a payment's event see each other.
func (s *Service) takeWaiting(ctx context.Context, qs *q.Queries, userID uuid.UUID) error {
	u, err := qs.GetUserByID(ctx, pgUUID(userID))
	if err != nil {
		return fmt.Errorf("billing: user: %w", err)
	}
	if err := qs.LockBillingEmail(ctx, u.Email); err != nil {
		return fmt.Errorf("billing: lock address: %w", err)
	}
	rows, err := qs.GuestWaitingFor(ctx, pgText(u.Email))
	if err != nil {
		return fmt.Errorf("billing: waiting purchases: %w", err)
	}
	_, err = s.take(ctx, qs, userID, rows)
	return err
}

func (s *Service) take(ctx context.Context, qs *q.Queries, userID uuid.UUID, rows []q.BillingGuestPurchase) ([]payment, error) {
	var took []payment
	for _, r := range rows {
		p := payment{till: site.Till(r.Provider), txn: r.PaddleTransactionID, amount: r.AmountMinor.Int64, currency: r.Currency.String, origin: r.Origin.String, at: r.PaidAt, status: "paid"}
		if ok, err := s.recordChill(ctx, qs, userID, p); err != nil {
			return nil, err
		} else if ok {
			took = append(took, p)
		}
	}
	return took, nil
}

// recordChill writes a Chill payment as the account's purchase; false = it is recorded already. A payment for what the
// account has (Chill, or a Lifetime) is recorded too and queued for its refund: nobody pays twice.
func (s *Service) recordChill(ctx context.Context, qs *q.Queries, userID uuid.UUID, p payment) (bool, error) {
	st, err := s.state(ctx, qs, userID)
	if err != nil {
		return false, err
	}
	owned := st.lifetime
	if !owned {
		switch _, err := qs.PaidChillOfUser(ctx, pgUUID(userID)); {
		case err == nil:
			owned = true
		case !errors.Is(err, pgx.ErrNoRows):
			return false, fmt.Errorf("billing: Chill purchase: %w", err)
		}
	}
	n, err := qs.InsertBillingPurchase(ctx, p.row(userID, ProductChill))
	if err != nil {
		return false, fmt.Errorf("billing: insert purchase: %w", err)
	}
	if err := qs.TakeGuestPurchase(ctx, q.TakeGuestPurchaseParams{UserID: pgUUID(userID), Provider: string(p.till), PaddleTransactionID: p.txn}); err != nil {
		return false, fmt.Errorf("billing: take purchase: %w", err)
	}
	if n == 1 && owned && p.status == "paid" {
		if err := s.refundLater(ctx, qs, p); err != nil {
			return false, err
		}
		s.d.Log.WarnContext(ctx, "billing: paid for what the account has: to be refunded", "user", userID, "transaction", p.txn)
	}
	return n == 1, nil
}

func (s *Service) refundLater(ctx context.Context, qs *q.Queries, p payment) error {
	if err := qs.InsertBillingRefund(ctx, q.InsertBillingRefundParams{Provider: string(p.till), PaddleTransactionID: p.txn, Now: pgTS(s.now())}); err != nil {
		return fmt.Errorf("billing: queue refund: %w", err)
	}
	return nil
}

// Created tells the funnel, after a new account's commit, what it took with it.
func (s *Service) Created(ctx context.Context, userID uuid.UUID) {
	rows, err := q.New(s.d.Pool).GuestTakenBy(ctx, pgUUID(userID))
	if err != nil {
		s.d.Log.WarnContext(ctx, "billing: funnel", "user", userID, "err", err)
		return
	}
	took := make([]payment, 0, len(rows))
	for _, r := range rows {
		took = append(took, payment{amount: r.AmountMinor.Int64, currency: r.Currency.String})
	}
	s.reportPaid(ctx, userID, took)
}

func (s *Service) reportPaid(ctx context.Context, userID uuid.UUID, took []payment) {
	for _, p := range took {
		if err := s.d.Funnel.Paid(ctx, userID, p.amount, p.currency, ProductChill); err != nil {
			s.d.Log.WarnContext(ctx, "billing: funnel", "user", userID, "err", err)
		}
	}
}

// guestPayment is the effect of a Chill payment for which no account is known: with an address, and an account that has it,
// the event is the account's after all (user); else the purchase waits.
func (s *Service) guestPayment(ctx context.Context, b sale) (effects, error) {
	p := b.payment
	email, err := b.payer(ctx)
	if err != nil {
		return effects{}, fmt.Errorf("billing: who paid: %w", err) // the till sends the event again
	}
	eff := effects{handled: true}
	if email == "" {
		// Kept all the same: the browser's cookie still finds it, and support by the transaction.
		s.d.Log.ErrorContext(ctx, "billing: a payment without an account names no address", "transaction", p.txn)
	} else if u, err := q.New(s.d.Pool).GetUserByEmail(ctx, email); err == nil {
		eff.user = uuid.UUID(u.ID.Bytes)
		return eff, nil
	} else if !errors.Is(err, pgx.ErrNoRows) {
		return effects{}, fmt.Errorf("billing: user: %w", err)
	}
	eff.guest = func(ctx context.Context, qs *q.Queries) error {
		if email != "" {
			if err := qs.LockBillingEmail(ctx, email); err != nil {
				return fmt.Errorf("billing: lock address: %w", err)
			}
			if _, err := qs.GetUserByEmail(ctx, email); err == nil {
				return errMoved // the account was made meanwhile
			} else if !errors.Is(err, pgx.ErrNoRows) {
				return fmt.Errorf("billing: user: %w", err)
			}
		}
		early, err := qs.BillingTransactionRefundsBefore(ctx, q.BillingTransactionRefundsBeforeParams{Provider: string(p.till), TransactionID: p.txn})
		if err != nil {
			return fmt.Errorf("billing: earlier refunds: %w", err)
		}
		row := q.GuestPaidParams{Provider: string(p.till), PaddleTransactionID: p.txn, Status: "waiting", Email: pgText(email), AmountMinor: pgtype.Int8{Int64: p.amount, Valid: true},
			Currency: pgText(p.currency), Origin: pgText(p.origin), PaidAt: p.at, CreatedAt: pgTS(s.now()), MailNotBefore: pgTS(s.now().Add(guestMailDelay))}
		if early.Full || early.Largest >= p.amount {
			row.Status = "refunded"
		} else if email != "" {
			switch rows, err := qs.GuestWaitingFor(ctx, pgText(email)); {
			case err != nil:
				return fmt.Errorf("billing: waiting purchases: %w", err)
			case len(rows) > 0: // the same address paid again before signing in
				row.Status = "refunded"
				if err := s.refundLater(ctx, qs, p); err != nil {
					return err
				}
			}
		}
		if row.Status == "refunded" {
			row.Email, row.MailNotBefore = pgtype.Text{}, pgtype.Timestamptz{}
		}
		switch n, err := qs.GuestPaid(ctx, row); {
		case err != nil:
			return fmt.Errorf("billing: record the payment: %w", err)
		case n == 1:
			return nil
		}
		switch g, err := qs.GetGuestPurchase(ctx, q.GetGuestPurchaseParams{Provider: string(p.till), PaddleTransactionID: p.txn}); {
		case err != nil:
			return fmt.Errorf("billing: guest purchase: %w", err)
		case g.Status == "open":
			return errMoved // the browser signed in meanwhile: the payment is that account's
		}
		return nil // recorded already, by another event of it
	}
	return eff, nil
}

// guestRefund is a refund or chargeback of a purchase nobody has taken; nil = it is none.
func (s *Service) guestRefund(ctx context.Context, b moneyBack) (func(ctx context.Context, qs *q.Queries) error, error) {
	g, err := q.New(s.d.Pool).GetGuestPurchase(ctx, q.GetGuestPurchaseParams{Provider: string(b.till), PaddleTransactionID: b.txn})
	switch {
	case errors.Is(err, pgx.ErrNoRows) || err == nil && g.Status == "taken":
		return nil, nil
	case err != nil:
		return nil, fmt.Errorf("billing: guest purchase: %w", err)
	}
	return func(ctx context.Context, qs *q.Queries) error {
		if g.Status != "waiting" || !b.full && b.amount < g.AmountMinor.Int64 {
			return nil // not paid yet (its payment will find this event), refunded already, or a part of it
		}
		switch n, err := qs.RefundGuestPurchase(ctx, q.RefundGuestPurchaseParams{Provider: string(b.till), PaddleTransactionID: b.txn}); {
		case err != nil:
			return fmt.Errorf("billing: refund purchase: %w", err)
		case n == 0:
			return errMoved // an account took it meanwhile: the refund is that account's
		}
		return nil
	}, nil
}

// processGuest stores an event no account is known for together with what it changes.
func (s *Service) processGuest(ctx context.Context, e happening, apply func(ctx context.Context, qs *q.Queries) error) error {
	tx, err := s.d.Pool.Begin(ctx)
	if err != nil {
		return fmt.Errorf("billing: begin: %w", err)
	}
	defer func() { _ = tx.Rollback(ctx) }()
	qs := q.New(tx)
	n, err := s.storeEvent(ctx, qs, e, "")
	if err != nil {
		return err
	}
	if n == 0 {
		return nil // a redelivery
	}
	if err := apply(ctx, qs); err != nil {
		return err
	}
	if err := tx.Commit(ctx); err != nil {
		return fmt.Errorf("billing: commit: %w", err)
	}
	return nil
}

// refused reports a till's own refusal: a retry would meet it again.
func refused(err error) bool {
	var ae *paddle.APIError
	return errors.As(err, &ae) && ae.Status < 500 && ae.Status != http.StatusTooManyRequests || dodo.Refused(err)
}

// refundAt asks the till that took a payment to give it back in full.
func (s *Service) refundAt(ctx context.Context, till site.Till, id string) error {
	const reason = "Paid twice: the account has it already"
	switch {
	case till == site.Dodo && s.d.Dodo != nil:
		return s.d.Dodo.Refund(ctx, id, reason)
	case till == site.Paddle && s.d.Paddle != nil:
		return s.d.Paddle.Refund(ctx, id, reason)
	}
	return fmt.Errorf("billing: no client of %s", till) // switched off meanwhile: the refund waits for it
}

// DrainRefunds asks each payment's till to refund in full the second payments of what somebody has (billing_refund_outbox), as
// DrainCancels does its cancels: a success or a refusal ends it (a refusal logged at Error: a person looks), a transient
// failure is tried again. The refund's event then marks the purchase.
func (s *Service) DrainRefunds(ctx context.Context) error {
	if !s.Enabled() {
		return nil
	}
	qs := q.New(s.d.Pool)
	now := s.now()
	rows, err := qs.ClaimBillingRefunds(ctx, q.ClaimBillingRefundsParams{Now: pgTS(now), RetryAt: pgTS(now.Add(cancelLease))})
	if err != nil {
		return fmt.Errorf("billing: claim refunds: %w", err)
	}
	var errs []error
	for _, r := range rows {
		err := s.refundAt(ctx, site.Till(r.Provider), r.PaddleTransactionID)
		if err != nil && !refused(err) {
			attempt := int(r.Attempts) + 1
			if attempt >= cancelAlarmAttempts {
				s.d.Log.ErrorContext(ctx, "billing: a second payment's refund keeps failing", "till", r.Provider, "transaction", r.PaddleTransactionID, "attempts", attempt, "err", err)
			}
			if rerr := qs.RetryBillingRefund(ctx, q.RetryBillingRefundParams{Provider: r.Provider, PaddleTransactionID: r.PaddleTransactionID, NotBefore: pgTS(now.Add(cancelBackoff(attempt)))}); rerr != nil {
				return fmt.Errorf("billing: retry refund %s: %w", r.PaddleTransactionID, rerr)
			}
			errs = append(errs, fmt.Errorf("billing: refund %s: %w", r.PaddleTransactionID, err))
			continue
		}
		if err != nil {
			s.d.Log.ErrorContext(ctx, "billing: the till refused a second payment's refund: refund it by hand", "till", r.Provider, "transaction", r.PaddleTransactionID, "err", err)
		} else {
			s.d.Log.InfoContext(ctx, "billing: a second payment is being refunded", "till", r.Provider, "transaction", r.PaddleTransactionID)
		}
		if err := qs.DeleteBillingRefund(ctx, q.DeleteBillingRefundParams{Provider: r.Provider, PaddleTransactionID: r.PaddleTransactionID}); err != nil {
			return fmt.Errorf("billing: remove refund %s: %w", r.PaddleTransactionID, err)
		}
	}
	return errors.Join(errs...)
}

// DrainGuestMails tells who paid and has not signed in where to do it, once per purchase, and forgets checkouts nobody paid.
func (s *Service) DrainGuestMails(ctx context.Context) error {
	if !s.Enabled() || s.d.Mail == nil || s.d.PayFirstSite.Origin == "" {
		return nil
	}
	qs := q.New(s.d.Pool)
	now := s.now()
	if err := qs.DeleteStaleGuestCheckouts(ctx, pgTS(now.Add(-guestCheckoutLife))); err != nil {
		return fmt.Errorf("billing: stale checkouts: %w", err)
	}
	rows, err := qs.ClaimGuestMails(ctx, q.ClaimGuestMailsParams{Now: pgTS(now), RetryAt: pgTS(now.Add(cancelLease))})
	if err != nil {
		return fmt.Errorf("billing: claim purchase mails: %w", err)
	}
	var errs []error
	for _, r := range rows {
		err := s.d.Mail.Send(ctx, guestMail(s.d.PayFirstSite, r.Email, r.PaddleTransactionID))
		next := pgtype.Timestamptz{}
		if err != nil {
			errs = append(errs, fmt.Errorf("billing: purchase mail of %s: %w", r.PaddleTransactionID, err))
			if r.MailAttempts < guestMailAttempts {
				next = pgTS(now.Add(cancelBackoff(int(r.MailAttempts))))
			} else {
				s.d.Log.ErrorContext(ctx, "billing: a purchase's mail is given up; the purchase waits", "transaction", r.PaddleTransactionID)
			}
		}
		if err := qs.SetGuestMail(ctx, q.SetGuestMailParams{MailNotBefore: next, Provider: r.Provider, PaddleTransactionID: r.PaddleTransactionID}); err != nil {
			return fmt.Errorf("billing: purchase mail %s: %w", r.PaddleTransactionID, err)
		}
	}
	return errors.Join(errs...)
}

// guestMail is the mail of a purchase that waits. Its link carries no address: an address in a URL ends up in logs.
func guestMail(s site.Site, to, txn string) mail.Message {
	link := s.Origin + "/app/signin"
	host := s.Host()
	if u, err := url.Parse(s.Origin); err == nil {
		host = u.Host
	}
	return mail.Message{From: s.MailFrom, To: to, Subject: "Your " + s.Name + " is ready",
		Text: "Thank you! " + s.Name + " is paid for, and yours for good.\n\nOpen " + link + " and enter this email address. We will send you a code to sign in: there is no password.\n\n" +
			"If you did not buy it, somebody typed your address by mistake. You can ignore this email.\n",
		HTML: "<p>Thank you! " + s.Name + " is paid for, and yours for good.</p>\n<p>Open <a href=\"" + link + "\">" + host + "</a> and enter this email address. " +
			"We will send you a code to sign in: there is no password.</p>\n<p>If you did not buy it, somebody typed your address by mistake. You can ignore this email.</p>\n",
		IdempotencyKey: "purchase-" + txn}
}

func pgText(s string) pgtype.Text { return pgtype.Text{String: s, Valid: s != ""} }
