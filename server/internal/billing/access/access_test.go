package access

import (
	"testing"
	"time"

	pb "todopia/server/internal/platform/pb/todopia/sync/v1"
)

var (
	trialEnd  = time.Date(2026, 12, 18, 10, 0, 0, 0, time.UTC)
	periodEnd = time.Date(2027, 1, 4, 10, 0, 0, 0, time.UTC)
)

func at(t time.Time) *time.Time { return &t }

func TestCompute(t *testing.T) {
	early := time.Date(2026, 12, 10, 10, 0, 0, 0, time.UTC) // before the trial's end
	tests := []struct {
		name string
		f    Facts
		want Result
	}{
		{"billing off is unlimited", Facts{Enabled: false, TrialEndsAt: trialEnd, Lifetime: true},
			Result{Plan: pb.Plan_PLAN_UNLIMITED}},
		{"trial active", Facts{Enabled: true, TrialEndsAt: trialEnd},
			Result{Plan: pb.Plan_PLAN_TRIAL, AccessUntil: at(trialEnd)}},
		{"trial expired is the same row: expired is derived", Facts{Enabled: true, TrialEndsAt: early},
			Result{Plan: pb.Plan_PLAN_TRIAL, AccessUntil: at(early)}},
		{"lifetime", Facts{Enabled: true, TrialEndsAt: trialEnd, Lifetime: true},
			Result{Plan: pb.Plan_PLAN_LIFETIME}},
		{"active monthly", Facts{Enabled: true, TrialEndsAt: trialEnd, Subs: []Sub{{Product: "pro-monthly", Status: "active", PeriodEndsAt: periodEnd}}},
			Result{Plan: pb.Plan_PLAN_PRO_MONTHLY, AccessUntil: at(periodEnd), Renews: true}},
		{"trialing yearly", Facts{Enabled: true, TrialEndsAt: trialEnd, Subs: []Sub{{Product: "pro-yearly", Status: "trialing", PeriodEndsAt: periodEnd}}},
			Result{Plan: pb.Plan_PLAN_PRO_YEARLY, AccessUntil: at(periodEnd), Renews: true}},
		{"past_due inside the grace", Facts{Enabled: true, TrialEndsAt: early, Subs: []Sub{{Product: "pro-monthly", Status: "past_due", PeriodEndsAt: periodEnd}}},
			Result{Plan: pb.Plan_PLAN_PRO_MONTHLY, AccessUntil: at(periodEnd.Add(PastDueGrace)), Renews: true, PaymentFailed: true}},
		{"past_due after the grace keeps the same row: its access_until is past", Facts{Enabled: true, TrialEndsAt: early,
			Subs: []Sub{{Product: "pro-monthly", Status: "past_due", PeriodEndsAt: early.Add(-10 * 24 * time.Hour)}}},
			Result{Plan: pb.Plan_PLAN_TRIAL, AccessUntil: at(early)}},
		{"canceled before cancel_at", Facts{Enabled: true, TrialEndsAt: early,
			Subs: []Sub{{Product: "pro-yearly", Status: "canceled", PeriodEndsAt: periodEnd, CancelAt: periodEnd}}},
			Result{Plan: pb.Plan_PLAN_PRO_YEARLY, AccessUntil: at(periodEnd)}},
		{"canceled after cancel_at: the trial's end is later", Facts{Enabled: true, TrialEndsAt: trialEnd,
			Subs: []Sub{{Product: "pro-yearly", Status: "canceled", PeriodEndsAt: early, CancelAt: early}}},
			Result{Plan: pb.Plan_PLAN_TRIAL, AccessUntil: at(trialEnd)}},
		{"canceled without cancel_at ends with its period", Facts{Enabled: true, TrialEndsAt: early,
			Subs: []Sub{{Product: "pro-monthly", Status: "canceled", PeriodEndsAt: periodEnd}}},
			Result{Plan: pb.Plan_PLAN_PRO_MONTHLY, AccessUntil: at(periodEnd)}},
		{"scheduled cancel does not renew", Facts{Enabled: true, TrialEndsAt: trialEnd,
			Subs: []Sub{{Product: "pro-monthly", Status: "active", PeriodEndsAt: periodEnd, ScheduledCancel: true, CancelAt: periodEnd}}},
			Result{Plan: pb.Plan_PLAN_PRO_MONTHLY, AccessUntil: at(periodEnd)}},
		{"paused gives no access", Facts{Enabled: true, TrialEndsAt: early,
			Subs: []Sub{{Product: "pro-monthly", Status: "paused", PeriodEndsAt: periodEnd}}},
			Result{Plan: pb.Plan_PLAN_TRIAL, AccessUntil: at(early)}},
		{"an unknown status gives no access", Facts{Enabled: true, TrialEndsAt: early,
			Subs: []Sub{{Product: "pro-monthly", Status: "bogus", PeriodEndsAt: periodEnd}}},
			Result{Plan: pb.Plan_PLAN_TRIAL, AccessUntil: at(early)}},
		{"an unknown product gives no access", Facts{Enabled: true, TrialEndsAt: early,
			Subs: []Sub{{Product: "lifetime", Status: "active", PeriodEndsAt: periodEnd}}},
			Result{Plan: pb.Plan_PLAN_TRIAL, AccessUntil: at(early)}},
		{"lifetime beats a subscription", Facts{Enabled: true, TrialEndsAt: trialEnd, Lifetime: true,
			Subs: []Sub{{Product: "pro-yearly", Status: "past_due", PeriodEndsAt: periodEnd}}},
			Result{Plan: pb.Plan_PLAN_LIFETIME}},
		{"a longer subscription beats the trial", Facts{Enabled: true, TrialEndsAt: trialEnd,
			Subs: []Sub{{Product: "pro-monthly", Status: "active", PeriodEndsAt: trialEnd.Add(time.Hour)}}},
			Result{Plan: pb.Plan_PLAN_PRO_MONTHLY, AccessUntil: at(trialEnd.Add(time.Hour)), Renews: true}},
		{"a subscription ending with the trial still wins", Facts{Enabled: true, TrialEndsAt: trialEnd,
			Subs: []Sub{{Product: "pro-monthly", Status: "active", PeriodEndsAt: trialEnd}}},
			Result{Plan: pb.Plan_PLAN_PRO_MONTHLY, AccessUntil: at(trialEnd), Renews: true}},
		{"the longest of two subscriptions wins", Facts{Enabled: true, TrialEndsAt: early, Subs: []Sub{
			{Product: "pro-monthly", Status: "canceled", PeriodEndsAt: periodEnd, CancelAt: periodEnd},
			{Product: "pro-yearly", Status: "active", PeriodEndsAt: periodEnd.AddDate(1, 0, 0)},
		}}, Result{Plan: pb.Plan_PLAN_PRO_YEARLY, AccessUntil: at(periodEnd.AddDate(1, 0, 0)), Renews: true}},
		{"an active subscription without a period end gives no access", Facts{Enabled: true, TrialEndsAt: early,
			Subs: []Sub{{Product: "pro-monthly", Status: "active"}}},
			Result{Plan: pb.Plan_PLAN_TRIAL, AccessUntil: at(early)}},
		// Chill (ADR 0110): access never ends, the full version does, and falls back to it.
		{"chill in the trial: full until its end", Facts{Enabled: true, TrialEndsAt: trialEnd, Chill: true},
			Result{Plan: pb.Plan_PLAN_CHILL, FullUntil: at(trialEnd)}},
		{"chill under a year pass keeps the plan that was paid", Facts{Enabled: true, TrialEndsAt: early, Chill: true, Passes: []time.Time{periodEnd}},
			Result{Plan: pb.Plan_PLAN_YEAR_PASS, FullUntil: at(periodEnd.AddDate(1, 0, 0))}},
		{"chill under a subscription", Facts{Enabled: true, TrialEndsAt: early, Chill: true,
			Subs: []Sub{{Product: "pro-monthly", Status: "active", PeriodEndsAt: periodEnd}}},
			Result{Plan: pb.Plan_PLAN_PRO_MONTHLY, FullUntil: at(periodEnd), Renews: true}},
		{"chill and a lifetime is the lifetime", Facts{Enabled: true, TrialEndsAt: early, Chill: true, Lifetime: true},
			Result{Plan: pb.Plan_PLAN_LIFETIME}},
		{"chill with billing off is unlimited", Facts{Enabled: false, TrialEndsAt: early, Chill: true},
			Result{Plan: pb.Plan_PLAN_UNLIMITED}},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			got := Compute(tc.f)
			if got.Plan != tc.want.Plan || got.Renews != tc.want.Renews || got.PaymentFailed != tc.want.PaymentFailed ||
				!sameTime(got.AccessUntil, tc.want.AccessUntil) || !sameTime(got.FullUntil, tc.want.FullUntil) {
				t.Fatalf("Compute = %s, want %s", show(got), show(tc.want))
			}
		})
	}
}

func sameTime(a, b *time.Time) bool {
	if a == nil || b == nil {
		return a == nil && b == nil
	}
	return a.Equal(*b)
}

func show(r Result) string {
	until := "nil"
	if r.AccessUntil != nil {
		until = r.AccessUntil.Format(time.RFC3339)
	}
	return r.Plan.String() + " until " + until + map[bool]string{true: " renews", false: ""}[r.Renews] +
		map[bool]string{true: " payment_failed", false: ""}[r.PaymentFailed]
}

// The year pass chain (pay once spec §4, ADR 0088): each paid pass starts at the later of its payment and the end of
// the access paid before it, and lasts a calendar year; the trial's rest is never added.
func TestComputePasses(t *testing.T) {
	paid := time.Date(2026, 12, 7, 10, 0, 0, 0, time.UTC) // during the trial (trialEnd is 2026-12-18)
	year := func(t time.Time) time.Time { return t.AddDate(1, 0, 0) }
	tests := []struct {
		name string
		f    Facts
		want Result
	}{
		{"a pass bought in the trial starts at payment", Facts{Enabled: true, TrialEndsAt: trialEnd, Passes: []time.Time{paid}},
			Result{Plan: pb.Plan_PLAN_YEAR_PASS, AccessUntil: at(year(paid))}},
		{"two passes stack", Facts{Enabled: true, TrialEndsAt: trialEnd, Passes: []time.Time{paid, paid.Add(time.Hour)}},
			Result{Plan: pb.Plan_PLAN_YEAR_PASS, AccessUntil: at(year(year(paid)))}},
		{"passes in any order stack the same", Facts{Enabled: true, TrialEndsAt: trialEnd, Passes: []time.Time{paid.Add(time.Hour), paid}},
			Result{Plan: pb.Plan_PLAN_YEAR_PASS, AccessUntil: at(year(year(paid)))}},
		{"a pass after a lapse starts at its payment", Facts{Enabled: true, TrialEndsAt: trialEnd,
			Passes: []time.Time{paid, paid.AddDate(0, 18, 0)}},
			Result{Plan: pb.Plan_PLAN_YEAR_PASS, AccessUntil: at(year(paid.AddDate(0, 18, 0)))}},
		{"a pass starts where a cancelled subscription's paid time ends", Facts{Enabled: true, TrialEndsAt: beforeTrialEnd(),
			Subs:   []Sub{{Product: "pro-yearly", Status: "canceled", PeriodEndsAt: periodEnd, CancelAt: periodEnd}},
			Passes: []time.Time{paid}},
			Result{Plan: pb.Plan_PLAN_YEAR_PASS, AccessUntil: at(year(periodEnd))}},
		{"a pass starts where a scheduled-cancel subscription's period ends", Facts{Enabled: true, TrialEndsAt: trialEnd,
			Subs:   []Sub{{Product: "pro-monthly", Status: "active", PeriodEndsAt: periodEnd, ScheduledCancel: true}},
			Passes: []time.Time{paid}},
			Result{Plan: pb.Plan_PLAN_YEAR_PASS, AccessUntil: at(year(periodEnd))}},
		{"lifetime beats a pass", Facts{Enabled: true, TrialEndsAt: trialEnd, Lifetime: true, Passes: []time.Time{paid}},
			Result{Plan: pb.Plan_PLAN_LIFETIME}},
		{"billing off is unlimited with a pass", Facts{Enabled: false, TrialEndsAt: trialEnd, Passes: []time.Time{paid}},
			Result{Plan: pb.Plan_PLAN_UNLIMITED}},
		{"a pass on a leap day ends on the first of March", Facts{Enabled: true, TrialEndsAt: trialEnd,
			Passes: []time.Time{time.Date(2028, 2, 29, 10, 0, 0, 0, time.UTC)}},
			Result{Plan: pb.Plan_PLAN_YEAR_PASS, AccessUntil: at(time.Date(2029, 3, 1, 10, 0, 0, 0, time.UTC))}},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			got := Compute(tc.f)
			if got.Plan != tc.want.Plan || got.Renews != tc.want.Renews || got.PaymentFailed != tc.want.PaymentFailed ||
				!sameTime(got.AccessUntil, tc.want.AccessUntil) || !sameTime(got.FullUntil, tc.want.FullUntil) {
				t.Fatalf("Compute = %s, want %s", show(got), show(tc.want))
			}
		})
	}
}

func beforeTrialEnd() time.Time { return time.Date(2026, 12, 10, 10, 0, 0, 0, time.UTC) }
