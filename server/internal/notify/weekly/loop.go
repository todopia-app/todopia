package weekly

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net/url"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/jackc/pgx/v5/pgxpool"

	"todopia/server/internal/platform/config"
	"todopia/server/internal/platform/db/q"
	"todopia/server/internal/platform/mail"
	"todopia/server/internal/platform/mailtoken"
)

// The report's one-click opt-out (the unsubscribe route in api reads the same three).
const (
	// UnsubscribeDomain separates the report's tokens from the lifecycle mail's: one never opens the other.
	UnsubscribeDomain = "todopia weekly unsubscribe v1\x00"
	// UnsubscribeKeyName names the stored key in server_secret when TP_MAIL_UNSUBSCRIBE_KEY is unset (self-host).
	UnsubscribeKeyName = "weekly_unsubscribe"
	// UnsubscribePath is the opt-out link's path; the token is its t parameter.
	UnsubscribePath = "/api/mail/weekly/unsubscribe"
)

// Defaults of Loop's zero fields, and the sends a week gets.
const (
	// DefaultEvery is how often the loop looks for due reports.
	DefaultEvery = 5 * time.Minute
	// DefaultPace is the least time between two sends: Resend allows 2 requests a second, shared with the codes and
	// the lifecycle loop (1 s); at 2 s the two loops together leave the codes half of it.
	DefaultPace = 2 * time.Second
	// DefaultLease is how long a claimed send holds its row (well past the sender's 10 s timeout).
	DefaultLease = 2 * time.Minute
	// MaxAttempts is the sends a week's report gets before it is dropped.
	MaxAttempts = 3
	// RetentionGap is the least time between two retention mails to one user (retention e-mail spec): a user who got
	// a lifecycle mail (billing/lifecycle's personal, activation or quiet mail; not the trial notices, which are
	// account notices) less than this ago is held for the tick; billing/lifecycle keeps the same gap from the report.
	RetentionGap = 24 * time.Hour
)

// UnsubscribeURL is the report's opt-out link for user under origin.
func UnsubscribeURL(origin string, key config.SecretKey, user uuid.UUID) string {
	return origin + UnsubscribePath + "?t=" + url.QueryEscape(mailtoken.Token(key, UnsubscribeDomain, user))
}

// Loop sends the weekly report on Monday between 09:00 and 12:00 in each user's zone (retention-email spec, Part 2).
// A claim per (user, week) (ClaimWeeklyReport) holds the row for a lease, so two passes — two servers, or a pass while
// another's send is in flight — never send one week twice; Resend's Idempotency-Key covers a retry after a lost answer.
// Tick and SendOne are not meant to run concurrently on one Loop (two Loops may).
type Loop struct {
	Pool *pgxpool.Pool
	Mail mail.Sender
	// Voice is who the report speaks as (hosted: the personal From and Reply-To; self-host: the instance's).
	Voice Voice
	// PublicOrigin roots the app's and the opt-out's links.
	PublicOrigin string
	// Key is TP_MAIL_UNSUBSCRIBE_KEY; unset, the key stored under UnsubscribeKeyName signs the opt-out links.
	Key config.SecretKey
	// DailyCap is the most reports sent a UTC day (TP_MAIL_WEEKLY_DAILY_CAP; 0 = no cap); over it the rest of the
	// day's reports are skipped for that week.
	DailyCap int
	// Pace (2 s), Lease (2 min) and Every (5 min): zero takes the default.
	Pace, Lease, Every time.Duration
	Now                func() time.Time
	Log                *slog.Logger

	key       config.SecretKey      // the signing key, resolved once
	statsFail func(uuid.UUID) error // a test seam (export_test.go): the numbers fail for a user
}

// NewLoop is the loop cfg configures, sending through sender: hosted (TP_MAIL_PERSONAL_FROM set) in the personal voice
// with its Reply-To, self-host from the sender's default (TP_MAIL_FROM); TP_MAIL_UNSUBSCRIBE_KEY (or the stored key)
// signs the opt-out links; TP_MAIL_WEEKLY_DAILY_CAP caps it. Whether it runs is the caller's.
func NewLoop(cfg config.Config, pool *pgxpool.Pool, sender mail.Sender, log *slog.Logger) *Loop {
	var voice Voice
	if cfg.MailPersonalFrom != "" {
		voice = Voice{Personal: true, From: cfg.MailPersonalFrom, ReplyTo: cfg.MailReplyTo}
	}
	return &Loop{Pool: pool, Mail: sender, Voice: voice, PublicOrigin: cfg.PublicOrigin, Key: cfg.MailUnsubscribeKey,
		DailyCap: cfg.MailWeeklyDailyCap, Now: time.Now, Log: log}
}

// Run passes at once, then every Every, until ctx ends; a send in flight finishes first.
func (l *Loop) Run(ctx context.Context) error {
	t := time.NewTicker(l.every())
	defer t.Stop()
	for {
		if _, err := l.Tick(ctx); err != nil && ctx.Err() == nil {
			l.log().ErrorContext(ctx, "weekly report: pass failed", "err", err)
		}
		select {
		case <-ctx.Done():
			return nil
		case <-t.C:
		}
	}
}

// Tick is one pass: every candidate due now in its zone, not paused and not held by a retention mail of the last
// RetentionGap gets its week's report, while under the day's cap (over it the week is skipped); sent counts the mails
// the sender took. A held user writes no row: a later tick in the window sends the week once the gap has passed, and
// a hold that outlasts the window leaves the week unsent (logged on the window's last tick). A failed send stays
// pending for a later tick until its attempts are spent; a database error ends the pass.
func (l *Loop) Tick(ctx context.Context) (sent int, err error) {
	now := l.Now()
	if !MayBeDue(now) {
		return 0, nil // no zone has Monday 09:00–12:00 now: nothing to read
	}
	qs := q.New(l.Pool)
	rows, err := qs.WeeklyCandidates(ctx, pgTS(now))
	if err != nil {
		return 0, fmt.Errorf("weekly candidates: %w", err)
	}
	type candidate struct {
		q.WeeklyCandidatesRow
		loc *time.Location
	}
	var due []candidate
	for _, r := range rows {
		loc := ResolveZone(r.SettingsTz, r.LastTimedTz)
		if !Due(now, loc) || paused(r, loc) {
			continue
		}
		if r.LastNudgeSentAt.Valid && now.Sub(r.LastNudgeSentAt.Time) < RetentionGap {
			if !Due(now.Add(l.every()), loc) {
				start, _ := WeekOf(now, loc)
				l.log().InfoContext(ctx, "weekly report: not sent this week, a retention mail went out within 24 hours",
					"user", uuid.UUID(r.UserID.Bytes), "week", start.Format(time.DateOnly))
			}
			continue
		}
		due = append(due, candidate{r, loc})
	}
	if len(due) == 0 {
		return 0, nil
	}
	key, err := l.signingKey(ctx, qs)
	if err != nil {
		return 0, err
	}
	n, err := qs.CountWeeklySentSince(ctx, pgTS(now.UTC().Truncate(24*time.Hour)))
	if err != nil {
		return 0, fmt.Errorf("weekly sent today: %w", err)
	}
	sentToday, skipped, tried := int(n), 0, 0
	defer func() {
		if skipped > 0 {
			l.log().WarnContext(ctx, "weekly report: over the daily cap, skipped for the week", "skipped", skipped, "cap", l.DailyCap)
		}
	}()
	for _, c := range due {
		if ctx.Err() != nil {
			return sent, nil
		}
		r, loc := c.WeeklyCandidatesRow, c.loc
		start, _ := WeekOf(now, loc)
		user := uuid.UUID(r.UserID.Bytes)
		st, err := qs.WeeklyReportState(ctx, q.WeeklyReportStateParams{UserID: r.UserID, WeekStart: pgDate(start)})
		if err != nil {
			return sent, fmt.Errorf("weekly report state: %w", err)
		}
		if st.Status != "" && st.Status != "pending" {
			continue // sent or closed
		}
		if l.DailyCap > 0 && sentToday >= l.DailyCap {
			if err := l.close(ctx, qs, user, start, "skipped"); err != nil {
				return sent, err
			}
			skipped++
			continue
		}
		ok, attempted, err := l.send(ctx, qs, key, r, loc, start, int(st.Attempts), tried > 0)
		if attempted {
			tried++
		}
		if ok {
			sent++
			sentToday++
		}
		if err != nil {
			return sent, err
		}
	}
	return sent, nil
}

// SendOne sends user's report of the week now is in (the week that ended at its last Monday), ignoring the window
// and the cap; it still claims and records the week's row, so the Monday loop never sends that week again. An
// account that takes no report (opted out, under 3 days old, gone, paused after three quiet reports) or a week
// already sent or closed is an error.
func (l *Loop) SendOne(ctx context.Context, user uuid.UUID) error {
	now := l.Now()
	qs := q.New(l.Pool)
	rows, err := qs.WeeklyCandidates(ctx, pgTS(now))
	if err != nil {
		return fmt.Errorf("weekly candidates: %w", err)
	}
	for _, r := range rows {
		if uuid.UUID(r.UserID.Bytes) != user {
			continue
		}
		loc := ResolveZone(r.SettingsTz, r.LastTimedTz)
		if paused(r, loc) {
			return errors.New("weekly report: paused after three quiet reports until the user completes a task")
		}
		key, err := l.signingKey(ctx, qs)
		if err != nil {
			return err
		}
		start, _ := WeekOf(now, loc)
		st, err := qs.WeeklyReportState(ctx, q.WeeklyReportStateParams{UserID: r.UserID, WeekStart: pgDate(start)})
		if err != nil {
			return fmt.Errorf("weekly report state: %w", err)
		}
		if st.Status != "" && st.Status != "pending" {
			return fmt.Errorf("weekly report: the week of %s is already %s", start.Format(time.DateOnly), st.Status)
		}
		ok, _, err := l.send(ctx, qs, key, r, loc, start, int(st.Attempts), false)
		if err != nil {
			return err
		}
		if !ok {
			return fmt.Errorf("weekly report: the week of %s was not sent (see the log)", start.Format(time.DateOnly))
		}
		return nil
	}
	return errors.New("weekly report: no such account takes the report (opted out, under 3 days old or gone)")
}

// send claims r's week, reads its numbers, renders and sends it, and records the outcome. pace waits a Pace first
// (before the claim, so the claim's lease covers only the work). sent is whether the sender took it, tried whether the
// sender was called. Nothing claimed or a claim lost before the send (another pass holds the week, or the account is
// gone) is not an error, nor are numbers or a mail that fail for this user: logged, retried by a later tick past the
// lease, and dropped once its attempts are spent, so one user never blocks the others.
func (l *Loop) send(ctx context.Context, qs *q.Queries, key config.SecretKey, r q.WeeklyCandidatesRow, loc *time.Location,
	start time.Time, attempts int, pace bool) (sent, tried bool, err error) {
	user := uuid.UUID(r.UserID.Bytes)
	week := start.Format(time.DateOnly)
	lease := l.Lease
	if lease <= 0 {
		lease = DefaultLease
	}
	if pace {
		l.wait(ctx)
	}
	now := l.Now()
	claimed, err := qs.ClaimWeeklyReport(ctx, q.ClaimWeeklyReportParams{
		UserID: r.UserID, WeekStart: pgDate(start), ClaimedUntil: pgTS(now.Add(lease)), SeenAttempts: int32(attempts), Now: pgTS(now),
	})
	if gone(err) {
		l.log().InfoContext(ctx, "weekly report: account gone", "user", user, "week", week)
		return false, false, nil
	}
	if err != nil {
		return false, false, fmt.Errorf("claim weekly report: %w", err)
	}
	if claimed == 0 {
		return false, false, nil // another pass has it
	}
	attempt := attempts + 1
	// failed ends this attempt unsent (tried: the sender was called); the week is dropped once its attempts are spent.
	failed := func(what string, cause error, tried bool) (bool, bool, error) {
		l.log().WarnContext(ctx, "weekly report: "+what, "user", user, "week", week, "attempt", attempt, "err", cause)
		if attempt >= MaxAttempts {
			if err := l.close(context.WithoutCancel(ctx), qs, user, start, "dropped"); err != nil {
				return false, tried, err
			}
		}
		return false, tried, nil
	}
	s, err := l.stats(ctx, qs, user, r.WorkspaceID, start, loc)
	if err != nil {
		return failed("the numbers failed", err, false)
	}
	m, err := Render(s, l.Voice, start, l.PublicOrigin+"/app", UnsubscribeURL(l.PublicOrigin, key, user))
	if err != nil {
		return failed("render failed", err, false)
	}
	m.To = r.Email
	m.IdempotencyKey = "weekly/" + user.String() + "/" + week
	held, err := qs.WeeklyReportHeld(ctx, q.WeeklyReportHeldParams{UserID: r.UserID, WeekStart: pgDate(start), Now: pgTS(l.Now())})
	if err != nil {
		return false, false, fmt.Errorf("weekly report held: %w", err)
	}
	if !held {
		l.log().InfoContext(ctx, "weekly report: claim lost before the send (account gone or lease over)", "user", user, "week", week)
		return false, false, nil
	}
	// The send finishes past a cancel (bounded by the sender's timeout), so its outcome is recorded.
	if err := l.Mail.Send(context.WithoutCancel(ctx), m); err != nil {
		return failed("send failed", err, true)
	}
	if err := qs.MarkWeeklyReportSent(context.WithoutCancel(ctx), q.MarkWeeklyReportSentParams{
		SentAt: pgTS(l.Now()), Quiet: s.Quiet, UserID: r.UserID, WeekStart: pgDate(start),
	}); err != nil {
		return true, true, fmt.Errorf("mark weekly report sent: %w", err)
	}
	l.log().InfoContext(ctx, "weekly report sent", "user", user, "week", week, "quiet", s.Quiet)
	return true, true, nil
}

// stats reads the numbers of the week starting at start (a local Monday midnight in loc) for a workspace: this and
// last week's done tasks, every completion, and the tasks planned in the coming week.
func (l *Loop) stats(ctx context.Context, qs *q.Queries, user uuid.UUID, ws pgtype.UUID, start time.Time, loc *time.Location) (Stats, error) {
	if l.statsFail != nil {
		if err := l.statsFail(user); err != nil {
			return Stats{}, err
		}
	}
	prevStart, end := start.AddDate(0, 0, -7), start.AddDate(0, 0, 7)
	nextEnd := end.AddDate(0, 0, 7)
	week, err := l.done(ctx, qs, ws, start, end)
	if err != nil {
		return Stats{}, err
	}
	prev, err := l.done(ctx, qs, ws, prevStart, start)
	if err != nil {
		return Stats{}, err
	}
	all, err := qs.WeeklyDoneDates(ctx, ws)
	if err != nil {
		return Stats{}, fmt.Errorf("weekly done dates: %w", err)
	}
	dates := make([]time.Time, len(all))
	for i, d := range all {
		dates[i] = d.Time
	}
	planned, err := qs.WeeklyPlanned(ctx, q.WeeklyPlannedParams{
		WorkspaceID: ws, FromAt: pgTS(end), ToAt: pgTS(nextEnd), FromDate: pgDate(end), ToDate: pgDate(nextEnd),
	})
	if err != nil {
		return Stats{}, fmt.Errorf("weekly planned: %w", err)
	}
	next := make([]Planned, 0, len(planned))
	for _, p := range planned {
		// A timed task falls on its start's day in the user's zone (not its own tz); an all-day task on its date.
		var d time.Time
		switch {
		case p.ScheduleKind == "timed" && p.StartAt.Valid:
			t := p.StartAt.Time.In(loc)
			d = time.Date(t.Year(), t.Month(), t.Day(), 0, 0, 0, 0, loc)
		case p.StartDate.Valid:
			t := p.StartDate.Time
			d = time.Date(t.Year(), t.Month(), t.Day(), 0, 0, 0, 0, loc)
		default:
			continue
		}
		next = append(next, Planned{Day: d})
	}
	return Compute(week, prev, dates, next, start, loc), nil
}

func (l *Loop) done(ctx context.Context, qs *q.Queries, ws pgtype.UUID, from, to time.Time) ([]Done, error) {
	rows, err := qs.WeeklyDone(ctx, q.WeeklyDoneParams{WorkspaceID: ws, FromAt: pgTS(from), ToAt: pgTS(to)})
	if err != nil {
		return nil, fmt.Errorf("weekly done: %w", err)
	}
	out := make([]Done, len(rows))
	for i, r := range rows {
		out[i] = Done{ID: r.ID.Bytes, CompletedAt: r.CompletedAt.Time, Title: r.Title, ListColor: r.Color, ListName: r.Name}
	}
	return out, nil
}

func (l *Loop) close(ctx context.Context, qs *q.Queries, user uuid.UUID, start time.Time, status string) error {
	err := qs.CloseWeeklyReport(ctx, q.CloseWeeklyReportParams{UserID: pgUUID(user), WeekStart: pgDate(start), Status: status})
	if gone(err) {
		return nil
	}
	if err != nil {
		return fmt.Errorf("close weekly report: %w", err)
	}
	l.log().InfoContext(ctx, "weekly report "+status, "user", user, "week", start.Format(time.DateOnly))
	return nil
}

// signingKey is the opt-out links' key: Key when set, else the stored one (created on first use), read once.
func (l *Loop) signingKey(ctx context.Context, qs *q.Queries) (config.SecretKey, error) {
	if l.key == nil {
		k, err := mailtoken.Key(ctx, qs, l.Key, UnsubscribeKeyName)
		if err != nil {
			return nil, fmt.Errorf("weekly unsubscribe key: %w", err)
		}
		l.key = k
	}
	return l.key, nil
}

func (l *Loop) every() time.Duration {
	if l.Every <= 0 {
		return DefaultEvery
	}
	return l.Every
}

func (l *Loop) wait(ctx context.Context) {
	pace := l.Pace
	if pace <= 0 {
		pace = DefaultPace
	}
	t := time.NewTimer(pace)
	defer t.Stop()
	select {
	case <-ctx.Done():
	case <-t.C:
	}
}

func (l *Loop) log() *slog.Logger {
	if l.Log == nil {
		return slog.Default()
	}
	return l.Log
}

// paused is a user whose last three sent reports were quiet and who has completed nothing after the week the newest of
// them covered (its end, the Monday 00:00 in loc): no report until they complete a task again. A Monday-morning
// completion before the send resumes that Monday's report (still quiet: it covers the week before), and counts in the
// NEXT report, the week it lies in; no row is written, so a completion later in the window still counts.
func paused(r q.WeeklyCandidatesRow, loc *time.Location) bool {
	w := r.LastQuietWeekStart.Time
	end := time.Date(w.Year(), w.Month(), w.Day()+7, 0, 0, 0, 0, loc) // the newest quiet week's end, local midnight
	resumed := r.LastCompletedAt.Valid && !r.LastCompletedAt.Time.Before(end)
	return r.LastThreeQuiet && !resumed
}

// gone is the foreign-key violation of a row for an account deleted since the candidates were read.
func gone(err error) bool {
	var pg *pgconn.PgError
	return errors.As(err, &pg) && pg.Code == "23503"
}

func pgUUID(u uuid.UUID) pgtype.UUID      { return pgtype.UUID{Bytes: u, Valid: true} }
func pgTS(t time.Time) pgtype.Timestamptz { return pgtype.Timestamptz{Time: t, Valid: true} }

// pgDate is the calendar date of a local midnight.
func pgDate(t time.Time) pgtype.Date {
	return pgtype.Date{Time: time.Date(t.Year(), t.Month(), t.Day(), 0, 0, 0, 0, time.UTC), Valid: true}
}
