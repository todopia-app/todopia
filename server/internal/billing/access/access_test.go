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
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			got := Compute(tc.f)
			if got.Plan != tc.want.Plan || got.Renews != tc.want.Renews || got.PaymentFailed != tc.want.PaymentFailed ||
				!sameTime(got.AccessUntil, tc.want.AccessUntil) {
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
