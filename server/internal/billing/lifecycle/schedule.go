package lifecycle

import (
	"time"

	"github.com/google/uuid"
)

// The kinds (billing spec §5.8), as lifecycle_mail.kind stores them.
const (
	KindPersonalHello  = "personal_hello"
	KindActivationDay1 = "activation_day1"
	KindActivationDay3 = "activation_day3"
	KindQuietDay3      = "quiet_day3"
	KindQuietDay6      = "quiet_day6"
	KindQuietDay9      = "quiet_day9"
	KindTrialEnding    = "trial_ending"
	KindTrialEnded     = "trial_ended"
	// The year pass notices (pay once, ADR 0088): before and at the end of access, once per end.
	KindPassEnding = "pass_ending"
	KindPassEnded  = "pass_ended"
)

// Kinds are every kind, in the order a day's mail goes out.
var Kinds = []string{KindPersonalHello, KindActivationDay1, KindActivationDay3, KindQuietDay3, KindQuietDay6, KindQuietDay9, KindTrialEnding, KindTrialEnded,
	KindPassEnding, KindPassEnded}

// The entitlement plans the conditions read (entitlement.plan).
const (
	PlanTrial      = "trial"
	PlanProMonthly = "pro_monthly"
	PlanProYearly  = "pro_yearly"
	PlanLifetime   = "lifetime"
	PlanUnlimited  = "unlimited"
	PlanYearPass   = "year_pass"
	PlanChill      = "chill"
)

// The schedule (billing spec §5.8): when each kind is due after the sign-up or before the trial's end, how late a
// mail may still go, and how many sends are tried.
const (
	PersonalHelloAfter  = 30 * time.Minute
	ActivationDay1After = 24 * time.Hour
	ActivationDay3After = 72 * time.Hour
	QuietDay3After      = 3 * 24 * time.Hour
	QuietDay6After      = 6 * 24 * time.Hour
	QuietDay9After      = 9 * 24 * time.Hour
	TrialEndingLead     = 3 * 24 * time.Hour
	// PassEndingLead is how long before the end of a year pass's access its first notice goes.
	PassEndingLead = 7 * 24 * time.Hour
	// QuietAfter is how long an activated trial user has not opened the app for a quiet nudge to go.
	QuietAfter = 48 * time.Hour
	// QuietGap is the least time between two quiet nudges to one account.
	QuietGap = 48 * time.Hour
	// RetentionGap is the least time between two retention mails to one account (retention e-mail spec): the
	// personal, activation and quiet mail wait while the weekly report (notify/weekly, which keeps the same gap from
	// these) went out less than this ago. The trial notices are account notices and never wait.
	RetentionGap = 24 * time.Hour
	// MaxLate drops a mail more than two days late (a "day 1" mail on day 4 is noise).
	MaxLate = 48 * time.Hour
	// MaxAttempts is how many sends a mail gets; a failed one is tried again on a later tick.
	MaxAttempts = 3
)

// Candidate is one account's mail of one kind that is due or nearly so, with the facts its condition reads.
type Candidate struct {
	UserID uuid.UUID
	Kind   string
	DueAt  time.Time
	Email  string
	// Attempts are the sends tried so far (0 = never).
	Attempts int
	// MailOff is app_user.lifecycle_mail_off (the one-click opt-out).
	MailOff bool
	// Plan is the entitlement's plan ("" = no row).
	Plan        string
	TrialEndsAt time.Time
	// EndsAt is the end of access a pass notice is about (the entitlement's access_until); zero for every other kind.
	EndsAt time.Time
	// Activated: the funnel's app_user.activated_at is set (a scheduled task or an import that created rows).
	Activated bool
	// LastSeen is the account's last activity: the later of its sessions' last_seen_at and its latest client push
	// (applied_mutation; the server's own changes do not count) (zero = never seen).
	LastSeen time.Time
	// LastQuietSent is when the account's latest quiet nudge was sent (zero = none).
	LastQuietSent time.Time
	// LastWeeklySent is when the account's latest weekly report (notify/weekly) was sent (zero = none).
	LastWeeklySent time.Time
}

// Action is what to do with a candidate now.
type Action int

const (
	// Send it now.
	Send Action = iota
	// Wait: not due yet, or over the day's cap; asked again on a later tick.
	Wait
	// Drop it for good: its condition no longer holds or it is too late.
	Drop
	// Skip it for good: the personal mail over the day's cap (strategy §5.6).
	Skip
)

func (a Action) String() string {
	switch a {
	case Send:
		return "send"
	case Wait:
		return "wait"
	case Drop:
		return "drop"
	case Skip:
		return "skip"
	}
	return "unknown"
}

// Decide is what to do with c at now, after sentToday lifecycle mails this UTC day under a daily cap (0 = no cap).
// Not due waits; a gone condition, more than MaxLate late, or day 1 once day 3 is due drops; a quiet nudge inside
// QuietGap of the last one, or any mail but the account notices inside RetentionGap of the weekly report, waits; over
// the cap the personal mail is skipped and the others wait for the next day.
func Decide(c Candidate, now time.Time, sentToday, dailyCap int) Action {
	if now.Before(c.DueAt) {
		return Wait
	}
	if !holds(c, now) || now.Sub(c.DueAt) > MaxLate {
		return Drop
	}
	// Two quiet nudges never go back to back after an outage.
	if isQuiet(c.Kind) && !c.LastQuietSent.IsZero() && now.Sub(c.LastQuietSent) < QuietGap {
		return Wait
	}
	// Once day 3 is due, day 1 never goes: no two nudges back to back after an outage.
	if c.Kind == KindActivationDay1 && now.Sub(c.DueAt) >= ActivationDay3After-ActivationDay1After {
		return Drop
	}
	// No two retention mails within RetentionGap: the weekly report went out less than a day ago.
	if !isTrialNotice(c.Kind) && !isPassNotice(c.Kind) && !c.LastWeeklySent.IsZero() && now.Sub(c.LastWeeklySent) < RetentionGap {
		return Wait
	}
	if dailyCap > 0 && sentToday >= dailyCap {
		if c.Kind == KindPersonalHello {
			return Skip
		}
		return Wait
	}
	return Send
}

// holds reports whether c's condition (billing spec §5.8's "sent only if") still holds at now. The personal and
// activation mail stop at the opt-out; the trial and pass notices are about the account and always go.
func holds(c Candidate, now time.Time) bool {
	if c.Email == "" || c.Attempts >= MaxAttempts {
		return false
	}
	switch c.Kind {
	case KindPersonalHello:
		return !c.MailOff
	case KindActivationDay1, KindActivationDay3:
		return !c.MailOff && !c.Activated && !paid(c.Plan)
	case KindQuietDay3, KindQuietDay6, KindQuietDay9:
		return !c.MailOff && c.Activated && c.Plan == PlanTrial && (c.LastSeen.IsZero() || now.Sub(c.LastSeen) >= QuietAfter)
	case KindTrialEnding:
		return c.Plan == PlanTrial && now.Before(c.TrialEndsAt)
	case KindTrialEnded:
		return c.Plan == PlanTrial && !now.Before(c.TrialEndsAt)
	case KindPassEnding:
		return c.Plan == PlanYearPass && now.Before(c.EndsAt)
	case KindPassEnded:
		return c.Plan == PlanYearPass && !now.Before(c.EndsAt)
	}
	return false
}

func paid(plan string) bool {
	return plan == PlanProMonthly || plan == PlanProYearly || plan == PlanLifetime || plan == PlanYearPass || plan == PlanChill
}

func isQuiet(kind string) bool {
	return kind == KindQuietDay3 || kind == KindQuietDay6 || kind == KindQuietDay9
}

func isTrialNotice(kind string) bool {
	return kind == KindTrialEnding || kind == KindTrialEnded
}

func isPassNotice(kind string) bool {
	return kind == KindPassEnding || kind == KindPassEnded
}
