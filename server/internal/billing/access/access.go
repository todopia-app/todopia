// Package access computes an account's access from its billing facts (billing spec §5.1, ADR 0064): pure, no I/O,
// no clock. Expired is derived, never computed here: a result whose AccessUntil is in the past is no access.
package access

import (
	"slices"
	"time"

	pb "todopia/server/internal/platform/pb/todopia/sync/v1"
)

// PastDueGrace is how long a past_due subscription keeps access after its period's end, so a failed card is not a
// lock-out at the renewal hour.
const PastDueGrace = 72 * time.Hour

// Facts are one account's billing facts.
type Facts struct {
	// Enabled is false when billing is off (self-host): every account is UNLIMITED.
	Enabled bool
	// TrialEndsAt is billing_account.trial_ends_at: set once, at sign-up or at the first billing-on start.
	TrialEndsAt time.Time
	// Lifetime is a paid, unrefunded Lifetime purchase or a comp (worker billing-grant).
	Lifetime bool
	Subs     []Sub
	// Passes are the payment times of the account's paid, unrefunded year passes (pay once, ADR 0088), in any order.
	Passes []time.Time
	// Chill is a paid, unrefunded Chill purchase (ADR 0110): access without an end at the Chill level, under whatever
	// gives the full version.
	Chill bool
}

// Sub is one Paddle subscription as last seen.
type Sub struct {
	// Product is "pro-monthly" or "pro-yearly"; any other gives no access.
	Product string
	// Status is Paddle's: active, trialing, past_due, paused, canceled.
	Status                 string
	PeriodEndsAt, CancelAt time.Time
	ScheduledCancel        bool
}

// Result is the entitlement row's computed part.
type Result struct {
	Plan pb.Plan
	// AccessUntil nil = no end (LIFETIME, UNLIMITED, an account with Chill).
	AccessUntil *time.Time
	// FullUntil is the end of the full version of an account with Chill, whose access goes on after it (ADR 0110); nil =
	// full for as long as there is access.
	FullUntil     *time.Time
	Renews        bool
	PaymentFailed bool
}

// Compute is the access model: billing off → UNLIMITED; a lifetime → LIFETIME; with a year pass → YEAR_PASS (passPlan);
// else the subscription or the trial
// whose access lasts longest (a subscription wins a tie with the trial; between subscriptions the first listed).
// active / trialing / past_due last to the period's end (+ PastDueGrace while past_due, which also sets
// PaymentFailed) and renew unless a cancel is scheduled; canceled lasts to its cancel_at (else its period's end) and
// does not renew; paused, any other status, an unknown product or a missing end give no access.
//
// A paid Chill (ADR 0110) goes under all of it: what gives the full version wins while it runs, and its end becomes
// FullUntil instead of AccessUntil, so the account falls back to Chill with its access. The plan stays what was paid for;
// on a trial, which nobody paid, it is CHILL.
func Compute(f Facts) Result {
	r := full(f)
	if !f.Chill || r.AccessUntil == nil {
		return r
	}
	r.FullUntil, r.AccessUntil = r.AccessUntil, nil
	if r.Plan == pb.Plan_PLAN_TRIAL {
		r.Plan = pb.Plan_PLAN_CHILL
	}
	return r
}

// full is the full version's access, as if the account had no Chill.
func full(f Facts) Result {
	if !f.Enabled {
		return Result{Plan: pb.Plan_PLAN_UNLIMITED}
	}
	if f.Lifetime {
		return Result{Plan: pb.Plan_PLAN_LIFETIME}
	}
	if len(f.Passes) > 0 {
		return passPlan(f)
	}
	trial := f.TrialEndsAt
	best := Result{Plan: pb.Plan_PLAN_TRIAL, AccessUntil: &trial}
	fromSub := false
	for _, s := range f.Subs {
		r, ok := ofSub(s)
		if !ok {
			continue
		}
		if r.AccessUntil.After(*best.AccessUntil) || (!fromSub && r.AccessUntil.Equal(*best.AccessUntil)) {
			best, fromSub = r, true
		}
	}
	return best
}

// ofSub is the access one subscription gives; false = none.
func ofSub(s Sub) (Result, bool) {
	var plan pb.Plan
	switch s.Product {
	case "pro-monthly":
		plan = pb.Plan_PLAN_PRO_MONTHLY
	case "pro-yearly":
		plan = pb.Plan_PLAN_PRO_YEARLY
	default:
		return Result{}, false
	}
	switch s.Status {
	case "active", "trialing", "past_due":
		if s.PeriodEndsAt.IsZero() {
			return Result{}, false
		}
		until := s.PeriodEndsAt
		failed := s.Status == "past_due"
		if failed {
			until = until.Add(PastDueGrace)
		}
		return Result{Plan: plan, AccessUntil: &until, Renews: !s.ScheduledCancel, PaymentFailed: failed}, true
	case "canceled":
		until := s.CancelAt
		if until.IsZero() {
			until = s.PeriodEndsAt
		}
		if until.IsZero() {
			return Result{}, false
		}
		return Result{Plan: plan, AccessUntil: &until}, true
	default:
		return Result{}, false
	}
}

// passPlan chains the year passes (ADR 0088): in payment order, each starts at the later of its payment and the end
// of the access paid before it (the subscriptions' paid time, then the earlier passes) and lasts a calendar year
// (AddDate, so a pass paid on 29 February ends on 1 March). The trial's rest is never added. No pass renews.
func passPlan(f Facts) Result {
	var end time.Time
	for _, s := range f.Subs {
		if r, ok := ofSub(s); ok && r.AccessUntil.After(end) {
			end = *r.AccessUntil
		}
	}
	paid := slices.Clone(f.Passes)
	slices.SortFunc(paid, func(a, b time.Time) int { return a.Compare(b) })
	for _, p := range paid {
		start := p
		if end.After(start) {
			start = end
		}
		end = start.AddDate(1, 0, 0)
	}
	return Result{Plan: pb.Plan_PLAN_YEAR_PASS, AccessUntil: &end}
}
