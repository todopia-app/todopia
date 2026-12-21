package lifecycle

import (
	"testing"
	"time"

	"github.com/google/uuid"
)

var now = time.Date(2026, 12, 4, 10, 0, 0, 0, time.UTC)

// due is a candidate of kind that came due at, still holding its condition: a trial account that never activated.
func due(kind string, at time.Time) Candidate {
	if isPassNotice(kind) { // a year pass account whose access ends as the kind says
		return Candidate{UserID: uuid.New(), Kind: kind, DueAt: at, Email: "a@example.com", Plan: PlanYearPass,
			EndsAt: passEndFor(kind, at)}
	}
	return Candidate{UserID: uuid.New(), Kind: kind, DueAt: at, Email: "a@example.com", Plan: PlanTrial,
		TrialEndsAt: trialEndFor(kind, at), Activated: isQuiet(kind)}
}

// passEndFor keeps a pass candidate's end of access consistent with its due time.
func passEndFor(kind string, at time.Time) time.Time {
	if kind == KindPassEnding {
		return at.Add(PassEndingLead)
	}
	return at
}

// trialEndFor keeps a trial candidate's trial end consistent with its due time.
func trialEndFor(kind string, at time.Time) time.Time {
	switch kind {
	case KindTrialEnding:
		return at.Add(TrialEndingLead)
	case KindTrialEnded:
		return at
	}
	return now.Add(10 * 24 * time.Hour)
}

func TestDecideEachKindDue(t *testing.T) {
	for _, k := range Kinds {
		if got := Decide(due(k, now.Add(-time.Minute)), now, 0, 60); got != Send {
			t.Errorf("%s due a minute ago: %v, want Send", k, got)
		}
		if got := Decide(due(k, now), now, 0, 60); got != Send {
			t.Errorf("%s due now: %v, want Send", k, got)
		}
	}
}

func TestDecideEachKindNotDue(t *testing.T) {
	for _, k := range Kinds {
		c := due(k, now.Add(time.Minute))
		if k == KindTrialEnded {
			c.TrialEndsAt = now.Add(time.Minute)
		}
		if got := Decide(c, now, 0, 60); got != Wait {
			t.Errorf("%s due in a minute: %v, want Wait", k, got)
		}
	}
}

func TestDecideDay1DroppedOnceDay3IsDue(t *testing.T) {
	// Day 1 is due at sign-up + 24 h, day 3 at + 72 h: once day 3 is due, day 1 never goes (no two back to back
	// after an outage).
	gap := ActivationDay3After - ActivationDay1After
	if got := Decide(due(KindActivationDay1, now.Add(-gap+time.Second)), now, 0, 60); got != Send {
		t.Errorf("day 1 a second before day 3 is due: %v, want Send", got)
	}
	if got := Decide(due(KindActivationDay1, now.Add(-gap)), now, 0, 60); got != Drop {
		t.Errorf("day 1 when day 3 is due: %v, want Drop", got)
	}
}

func TestDecideLateDrop(t *testing.T) {
	for _, k := range Kinds {
		if k == KindActivationDay1 {
			continue // dropped earlier, once day 3 is due (TestDecideDay1DroppedOnceDay3IsDue)
		}
		if got := Decide(due(k, now.Add(-MaxLate)), now, 0, 60); got != Send {
			t.Errorf("%s exactly %v late: %v, want Send", k, MaxLate, got)
		}
		if got := Decide(due(k, now.Add(-MaxLate-time.Second)), now, 0, 60); got != Drop {
			t.Errorf("%s more than %v late: %v, want Drop", k, MaxLate, got)
		}
	}
}

func TestDecideConditionGone(t *testing.T) {
	at := now.Add(-time.Minute)
	cases := []struct {
		name   string
		kind   string
		change func(*Candidate)
	}{
		{"personal unsubscribed", KindPersonalHello, func(c *Candidate) { c.MailOff = true }},
		{"day 1 unsubscribed", KindActivationDay1, func(c *Candidate) { c.MailOff = true }},
		{"day 1 activated", KindActivationDay1, func(c *Candidate) { c.Activated = true }},
		{"day 3 activated", KindActivationDay3, func(c *Candidate) { c.Activated = true }},
		{"day 1 paid", KindActivationDay1, func(c *Candidate) { c.Plan = PlanLifetime }},
		{"day 3 paid", KindActivationDay3, func(c *Candidate) { c.Plan = PlanProMonthly }},
		{"day 3 yearly", KindActivationDay3, func(c *Candidate) { c.Plan = PlanProYearly }},
		{"trial ending paid", KindTrialEnding, func(c *Candidate) { c.Plan = PlanProYearly }},
		{"trial ending already ended", KindTrialEnding, func(c *Candidate) { c.TrialEndsAt = now }},
		{"trial ending unlimited", KindTrialEnding, func(c *Candidate) { c.Plan = PlanUnlimited }},
		{"trial ended lifetime", KindTrialEnded, func(c *Candidate) { c.Plan = PlanLifetime }},
		{"trial ended extended", KindTrialEnded, func(c *Candidate) { c.TrialEndsAt = now.Add(time.Hour) }},
		{"trial ended no row", KindTrialEnded, func(c *Candidate) { c.Plan = "" }},
		{"no address", KindPersonalHello, func(c *Candidate) { c.Email = "" }},
		{"attempts spent", KindActivationDay1, func(c *Candidate) { c.Attempts = MaxAttempts }},
		{"unknown kind", "newsletter", func(*Candidate) {}},
	}
	for _, tc := range cases {
		c := due(tc.kind, at)
		tc.change(&c)
		if got := Decide(c, now, 0, 60); got != Drop {
			t.Errorf("%s: %v, want Drop", tc.name, got)
		}
	}
	// The trial notices are about the account: an unsubscribe does not stop them.
	for _, k := range []string{KindTrialEnding, KindTrialEnded} {
		c := due(k, at)
		c.MailOff = true
		if got := Decide(c, now, 0, 60); got != Send {
			t.Errorf("%s unsubscribed: %v, want Send", k, got)
		}
	}
	// The personal mail does not ask about the plan or the activation.
	c := due(KindPersonalHello, at)
	c.Activated, c.Plan = true, PlanLifetime
	if got := Decide(c, now, 0, 60); got != Send {
		t.Errorf("personal for an activated paid account: %v, want Send", got)
	}
}

func TestDecideCap(t *testing.T) {
	at := now.Add(-time.Minute)
	if got := Decide(due(KindPersonalHello, at), now, 60, 60); got != Skip {
		t.Errorf("personal over the cap: %v, want Skip", got)
	}
	for _, k := range []string{KindActivationDay1, KindActivationDay3, KindTrialEnding, KindTrialEnded} {
		if got := Decide(due(k, at), now, 60, 60); got != Wait {
			t.Errorf("%s over the cap: %v, want Wait", k, got)
		}
		if got := Decide(due(k, at), now, 59, 60); got != Send {
			t.Errorf("%s under the cap: %v, want Send", k, got)
		}
	}
	// 0 = no cap.
	if got := Decide(due(KindPersonalHello, at), now, 1000, 0); got != Send {
		t.Errorf("personal with no cap: %v, want Send", got)
	}
	// A late mail is dropped before the cap is asked; a gone condition too.
	if got := Decide(due(KindActivationDay1, now.Add(-MaxLate-time.Hour)), now, 60, 60); got != Drop {
		t.Errorf("late over the cap: %v, want Drop", got)
	}
}

// quiet is a due quiet-day candidate that holds: activated, on the trial, last seen 48 h ago.
func quiet(kind string) Candidate {
	c := due(kind, now.Add(-time.Minute))
	c.LastSeen = now.Add(-QuietAfter)
	return c
}

func TestDecideQuiet(t *testing.T) {
	for _, tc := range []struct {
		name string
		edit func(*Candidate)
		want Action
	}{
		{"due, quiet 48 h, activated, trial", func(*Candidate) {}, Send},
		{"seen 47 h ago", func(c *Candidate) { c.LastSeen = now.Add(-QuietAfter + time.Hour) }, Drop},
		{"never seen counts as quiet", func(c *Candidate) { c.LastSeen = time.Time{} }, Send},
		{"not activated", func(c *Candidate) { c.Activated = false }, Drop},
		{"paid plan", func(c *Candidate) { c.Plan = PlanProMonthly }, Drop},
		{"no entitlement row", func(c *Candidate) { c.Plan = "" }, Drop},
		{"mail off", func(c *Candidate) { c.MailOff = true }, Drop},
		{"last quiet nudge 47 h ago", func(c *Candidate) { c.LastQuietSent = now.Add(-QuietGap + time.Hour) }, Wait},
		{"last quiet nudge 49 h ago", func(c *Candidate) { c.LastQuietSent = now.Add(-QuietGap - time.Hour) }, Send},
		{"due 49 h ago", func(c *Candidate) { c.DueAt = now.Add(-MaxLate - time.Hour) }, Drop},
	} {
		for _, k := range []string{KindQuietDay3, KindQuietDay6, KindQuietDay9} {
			c := quiet(k)
			tc.edit(&c)
			if got := Decide(c, now, 0, 60); got != tc.want {
				t.Errorf("%s, %s: %v, want %v", k, tc.name, got, tc.want)
			}
		}
	}
}

func TestDecideQuietNotDue(t *testing.T) {
	for _, k := range []string{KindQuietDay3, KindQuietDay6, KindQuietDay9} {
		c := quiet(k)
		c.DueAt = now.Add(time.Minute)
		if got := Decide(c, now, 0, 60); got != Wait {
			t.Errorf("%s due in a minute: %v, want Wait", k, got)
		}
	}
}

func TestQuietKindsOrder(t *testing.T) {
	want := []string{KindPersonalHello, KindActivationDay1, KindActivationDay3, KindQuietDay3, KindQuietDay6, KindQuietDay9,
		KindTrialEnding, KindTrialEnded, KindPassEnding, KindPassEnded}
	if len(Kinds) != len(want) {
		t.Fatalf("Kinds %v, want %v", Kinds, want)
	}
	for i := range want {
		if Kinds[i] != want[i] {
			t.Fatalf("Kinds %v, want %v", Kinds, want)
		}
	}
}

// No two retention mails within 24 hours (retention e-mail spec): the personal, activation and quiet mail wait while
// the weekly report went out less than RetentionGap ago; the trial notices are about the account and never wait.
func TestDecideWaitsAfterWeeklyReport(t *testing.T) {
	retention := []string{KindPersonalHello, KindActivationDay1, KindActivationDay3, KindQuietDay3, KindQuietDay6, KindQuietDay9}
	for _, k := range retention {
		c := quiet(k) // quiet's LastSeen holds for the quiet kinds; the others ignore it
		if !isQuiet(k) {
			c = due(k, now.Add(-time.Minute))
		}
		c.LastWeeklySent = now.Add(-RetentionGap + time.Minute)
		if got := Decide(c, now, 0, 60); got != Wait {
			t.Errorf("%s, weekly report 23h59m ago: %v, want Wait", k, got)
		}
		c.LastWeeklySent = now.Add(-RetentionGap)
		if got := Decide(c, now, 0, 60); got != Send {
			t.Errorf("%s, weekly report 24 h ago: %v, want Send", k, got)
		}
		// MaxLate still drops a mail the wait held too long.
		c.LastWeeklySent = now.Add(-time.Hour)
		c.DueAt = now.Add(-MaxLate - time.Minute)
		if got := Decide(c, now, 0, 60); got != Drop {
			t.Errorf("%s, weekly report an hour ago, past MaxLate: %v, want Drop", k, got)
		}
	}
	for _, k := range []string{KindTrialEnding, KindTrialEnded} {
		c := due(k, now.Add(-time.Minute))
		c.LastWeeklySent = now.Add(-time.Hour)
		if got := Decide(c, now, 0, 60); got != Send {
			t.Errorf("%s, weekly report an hour ago: %v, want Send", k, got)
		}
	}
}

// The year pass notices (pay once, ADR 0088): about the account, like the trial notices, so the opt-out does not stop
// them; only while the plan is still the year pass (a Lifetime bought since drops them).
func TestDecidePassNotices(t *testing.T) {
	for _, k := range []string{KindPassEnding, KindPassEnded} {
		c := due(k, now)
		c.MailOff = true
		if got := Decide(c, now, 0, 60); got != Send {
			t.Errorf("%s with the opt-out: %v, want Send", k, got)
		}
		c = due(k, now)
		c.LastWeeklySent = now.Add(-time.Hour)
		if got := Decide(c, now, 0, 60); got != Send {
			t.Errorf("%s an hour after the weekly report: %v, want Send (an account notice)", k, got)
		}
		for _, plan := range []string{PlanLifetime, PlanTrial, ""} {
			c = due(k, now)
			c.Plan = plan
			if got := Decide(c, now, 0, 60); got != Drop {
				t.Errorf("%s on plan %q: %v, want Drop", k, plan, got)
			}
		}
	}
	// "ending" once the end has passed (the tick came late) is dropped: "ended" says it.
	c := due(KindPassEnding, now.Add(-PassEndingLead-time.Hour))
	if got := Decide(c, now, 0, 60); got != Drop {
		t.Errorf("pass ending after the end: %v, want Drop", got)
	}
	// "ended" before the end (another year was bought: the end moved later) is not sent.
	c = due(KindPassEnded, now)
	c.EndsAt = now.Add(day)
	if got := Decide(c, now, 0, 60); got != Drop {
		t.Errorf("pass ended before its end: %v, want Drop", got)
	}
	// A year pass account is paid: no activation nudge.
	c = due(KindActivationDay3, now)
	c.Plan = PlanYearPass
	if got := Decide(c, now, 0, 60); got != Drop {
		t.Errorf("day 3 on a year pass: %v, want Drop", got)
	}
}

const day = 24 * time.Hour
