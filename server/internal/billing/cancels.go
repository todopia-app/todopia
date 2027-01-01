package billing

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"time"

	"todopia/server/internal/billing/paddle"
	"todopia/server/internal/platform/db/q"
)

const (
	// cancelTick is how often RunCancels looks at the outbox: an account deletion's cancel goes out within it, and a
	// retry once its backoff is due.
	cancelTick = time.Minute
	// cancelLease holds claimed rows while a pass works on them, so another server's pass skips them.
	cancelLease = 5 * time.Minute
	// cancelBackoffMax caps the retry delay; a transient failure is retried until Paddle answers.
	cancelBackoffMax = 6 * time.Hour
	// cancelAlarmAttempts is the attempt from which a retried cancel is logged at Error (the owner may cancel by hand).
	cancelAlarmAttempts = 5
)

// DrainCancels cancels at Paddle, at once, the subscriptions of deleted accounts (billing_cancel_outbox, enqueued by
// identity's account deletion in its transaction): a success or Paddle's refusal (a 4xx but 429, logged at Error:
// already canceled, unknown) removes the row; a transient failure (429, 5xx, the network) counts the attempt and
// retries after a doubling backoff, capped at cancelBackoffMax. It returns how many rows it removed and the transient
// errors together.
func (s *Service) DrainCancels(ctx context.Context) (int, error) {
	if !s.Enabled() || s.d.Paddle == nil {
		return 0, nil
	}
	qs := q.New(s.d.Pool)
	now := s.now()
	rows, err := qs.ClaimBillingCancels(ctx, q.ClaimBillingCancelsParams{Now: pgTS(now), RetryAt: pgTS(now.Add(cancelLease))})
	if err != nil {
		return 0, fmt.Errorf("billing: claim cancels: %w", err)
	}
	done := 0
	var errs []error
	for _, r := range rows {
		err := s.d.Paddle.CancelNow(ctx, r.PaddleSubscriptionID)
		var ae *paddle.APIError
		switch {
		case err == nil:
			s.d.Log.InfoContext(ctx, "billing: a deleted account's subscription is cancelled", "subscription", r.PaddleSubscriptionID)
		case errors.As(err, &ae) && ae.Status < 500 && ae.Status != http.StatusTooManyRequests:
			s.d.Log.ErrorContext(ctx, "billing: Paddle refused a deleted account's subscription cancel", "subscription",
				r.PaddleSubscriptionID, "err", err)
		default:
			attempt := int(r.Attempts) + 1
			if attempt >= cancelAlarmAttempts {
				s.d.Log.ErrorContext(ctx, "billing: a deleted account's subscription cancel keeps failing", "subscription",
					r.PaddleSubscriptionID, "attempts", attempt, "err", err)
			}
			if rerr := qs.RetryBillingCancel(ctx, q.RetryBillingCancelParams{
				PaddleSubscriptionID: r.PaddleSubscriptionID, NotBefore: pgTS(now.Add(cancelBackoff(attempt))),
			}); rerr != nil {
				return done, fmt.Errorf("billing: retry cancel %s: %w", r.PaddleSubscriptionID, rerr)
			}
			errs = append(errs, fmt.Errorf("billing: cancel subscription %s: %w", r.PaddleSubscriptionID, err))
			continue
		}
		if err := qs.DeleteBillingCancel(ctx, r.PaddleSubscriptionID); err != nil {
			return done, fmt.Errorf("billing: remove cancel %s: %w", r.PaddleSubscriptionID, err)
		}
		done++
	}
	return done, errors.Join(errs...)
}

// cancelBackoff is the delay before attempt+1: a minute doubled per attempt, capped at cancelBackoffMax.
func cancelBackoff(attempt int) time.Duration {
	d := time.Minute
	for range min(attempt, 20) {
		d *= 2
		if d >= cancelBackoffMax {
			return cancelBackoffMax
		}
	}
	return d
}

// RunCancels drains the cancel outbox, the refunds of second payments and the mails of purchases that wait (guest.go) at
// once and every cancelTick until ctx ends (cmd/server, billing on).
func (s *Service) RunCancels(ctx context.Context) {
	t := time.NewTicker(cancelTick)
	defer t.Stop()
	for {
		if _, err := s.DrainCancels(ctx); err != nil && ctx.Err() == nil {
			s.d.Log.WarnContext(ctx, "billing: cancel outbox pass", "err", err)
		}
		if err := s.DrainRefunds(ctx); err != nil && ctx.Err() == nil {
			s.d.Log.WarnContext(ctx, "billing: refund outbox pass", "err", err)
		}
		if err := s.DrainGuestMails(ctx); err != nil && ctx.Err() == nil {
			s.d.Log.WarnContext(ctx, "billing: purchase mail pass", "err", err)
		}
		select {
		case <-ctx.Done():
			return
		case <-t.C:
		}
	}
}
