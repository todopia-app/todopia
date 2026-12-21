package lifecycle

import (
	"context"
	"fmt"
	"log/slog"
	"strconv"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/jackc/pgx/v5/pgxpool"

	"todopia/server/internal/billing"
	"todopia/server/internal/platform/config"
	"todopia/server/internal/platform/db/q"
	"todopia/server/internal/platform/mail"
)

// Defaults of Loop's zero fields.
const (
	// DefaultInterval is how often the loop looks for due mail.
	DefaultInterval = time.Minute
	// DefaultPace is the least time between two sends: Resend allows 2 requests a second, shared with the codes.
	DefaultPace = time.Second
	// DefaultLease is how long a claimed send holds its row: no other pass retries it meanwhile, and a crash between
	// the send and its mark is retried after it (well past the sender's 10 s timeout).
	DefaultLease = 2 * time.Minute
	// lookback is how far back the candidates reach: past MaxLate, so a late mail is seen and dropped for good.
	lookback = 7 * 24 * time.Hour
)

// Offers is the current offer (*billing.Service): the trial notices' Lifetime price.
type Offers interface {
	Offer(ctx context.Context) (billing.Offer, error)
}

// Loop sends the lifecycle mail that comes due (billing spec §5.8). A claim per send (ClaimLifecycleMail) holds
// the row for a lease, so two passes — two servers, or a pass while another's send is in flight — never send the
// same mail twice; Resend's Idempotency-Key covers a retry after a lost answer.
type Loop struct {
	Pool   *pgxpool.Pool
	Mail   mail.Sender
	Offers Offers
	// Envelope is the From and Reply-To of every lifecycle mail.
	Envelope Envelope
	// PublicOrigin roots the app's and the opt-out's links.
	PublicOrigin string
	// Key signs the opt-out tokens (Unsubscriber's key; printed only as set / unset).
	Key config.SecretKey
	// DailyCap is the most lifecycle mail sent a UTC day (TP_MAIL_LIFECYCLE_DAILY_CAP; 0 = no cap). Sign-up codes
	// do not count: they never go through the loop.
	DailyCap int
	Now      func() time.Time
	Log      *slog.Logger
	// Interval (1 min), Pace (1 s) and Lease (2 min): zero takes the default.
	Interval, Pace, Lease time.Duration
}

// Run passes at once, then every Interval, until ctx ends; a send in flight finishes first.
func (l *Loop) Run(ctx context.Context) error {
	interval := l.Interval
	if interval <= 0 {
		interval = DefaultInterval
	}
	t := time.NewTicker(interval)
	defer t.Stop()
	for {
		if _, err := l.Tick(ctx); err != nil && ctx.Err() == nil {
			l.log().ErrorContext(ctx, "lifecycle mail: pass failed", "err", err)
		}
		select {
		case <-ctx.Done():
			return nil
		case <-t.C:
		}
	}
}

// Tick is one pass: every due candidate decided, the dropped and skipped closed, the rest sent while under the
// day's cap; sent counts the mails the sender took. A failed send stays pending for a later tick until its
// attempts are spent; a database error ends the pass.
func (l *Loop) Tick(ctx context.Context) (sent int, err error) {
	now := l.Now()
	qs := q.New(l.Pool)
	rows, err := qs.LifecycleCandidates(ctx, q.LifecycleCandidatesParams{Now: pgTS(now), Since: pgTS(now.Add(-lookback))})
	if err != nil {
		return 0, fmt.Errorf("lifecycle candidates: %w", err)
	}
	if len(rows) == 0 {
		return 0, nil
	}
	day := now.UTC().Truncate(24 * time.Hour)
	n, err := qs.CountLifecycleSentSince(ctx, pgTS(day))
	if err != nil {
		return 0, fmt.Errorf("lifecycle sent today: %w", err)
	}
	sentToday := int(n)
	var offer *billing.Offer
	for _, r := range rows {
		if ctx.Err() != nil {
			return sent, nil
		}
		c := candidate(r)
		switch Decide(c, now, sentToday, l.DailyCap) {
		case Wait:
			continue
		case Drop:
			if err := l.close(ctx, c, "dropped"); err != nil {
				return sent, err
			}
			continue
		case Skip:
			if err := l.close(ctx, c, "skipped"); err != nil {
				return sent, err
			}
			continue
		case Send:
		}
		d := Data{To: c.Email, AppURL: l.PublicOrigin + "/app"}
		if isQuiet(c.Kind) {
			d.AppURL += NudgeUTM(c.Kind)
		}
		if Unsubscribable(c.Kind) {
			d.UnsubscribeURL = UnsubscribeURL(l.PublicOrigin, l.Key, c.UserID)
		} else {
			if offer == nil {
				o, err := l.Offers.Offer(ctx)
				if err != nil {
					// The trial notices wait for a tick that can price the Lifetime; nothing was claimed.
					l.log().ErrorContext(ctx, "lifecycle mail: offer", "err", err)
					continue
				}
				offer = &o
			}
			d.Lifetime, d.YearPass, d.EndsAt = offer.Lifetime, offer.YearPass, c.EndsAt
		}
		m, err := Compose(c.Kind, l.Envelope, d)
		if err != nil {
			return sent, err
		}
		m.IdempotencyKey = "lifecycle/" + c.UserID.String() + "/" + c.Kind
		if isPassNotice(c.Kind) { // once per end of access: next year's notice is another mail
			m.IdempotencyKey += "/" + strconv.FormatInt(c.EndsAt.Unix(), 10)
		}
		lease := l.Lease
		if lease <= 0 {
			lease = DefaultLease
		}
		claimed, err := qs.ClaimLifecycleMail(ctx, q.ClaimLifecycleMailParams{
			UserID: pgUUID(c.UserID), Kind: c.Kind, EndsAt: endsAt(c), DueAt: pgTS(c.DueAt), SeenAttempts: int32(c.Attempts),
			ClaimedUntil: pgTS(now.Add(lease)), Now: pgTS(now),
		})
		if err != nil {
			return sent, fmt.Errorf("claim lifecycle mail: %w", err)
		}
		if claimed == 0 {
			continue // another pass has it
		}
		if sent > 0 {
			l.wait(ctx)
		}
		attempt := c.Attempts + 1
		// The send finishes past a cancel (bounded by the sender's timeout), so its outcome is recorded.
		if err := l.Mail.Send(context.WithoutCancel(ctx), m); err != nil {
			l.log().WarnContext(ctx, "lifecycle mail: send failed", "user", c.UserID, "kind", c.Kind, "attempt", attempt, "err", err)
			if attempt >= MaxAttempts {
				if err := l.close(context.WithoutCancel(ctx), c, "dropped"); err != nil {
					return sent, err
				}
			}
			continue
		}
		sent++
		sentToday++
		if err := qs.MarkLifecycleMailSent(context.WithoutCancel(ctx), q.MarkLifecycleMailSentParams{
			SentAt: pgTS(l.Now()), UserID: pgUUID(c.UserID), Kind: c.Kind, EndsAt: endsAt(c),
		}); err != nil {
			return sent, fmt.Errorf("mark lifecycle mail sent: %w", err)
		}
		l.log().InfoContext(ctx, "lifecycle mail sent", "user", c.UserID, "kind", c.Kind)
	}
	return sent, nil
}

func (l *Loop) close(ctx context.Context, c Candidate, status string) error {
	if err := q.New(l.Pool).CloseLifecycleMail(ctx, q.CloseLifecycleMailParams{
		UserID: pgUUID(c.UserID), Kind: c.Kind, EndsAt: endsAt(c), Status: status, DueAt: pgTS(c.DueAt),
	}); err != nil {
		return fmt.Errorf("close lifecycle mail: %w", err)
	}
	l.log().InfoContext(ctx, "lifecycle mail "+status, "user", c.UserID, "kind", c.Kind)
	return nil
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

func candidate(r q.LifecycleCandidatesRow) Candidate {
	return Candidate{
		UserID: uuid.UUID(r.UserID.Bytes), Kind: r.Kind, DueAt: r.DueAt.Time, Email: r.Email,
		Attempts: int(r.Attempts), MailOff: r.LifecycleMailOff, Plan: r.Plan, TrialEndsAt: r.TrialEndsAt.Time, EndsAt: passEnd(r),
		Activated: r.Activated, LastSeen: r.LastActivityAt.Time, LastQuietSent: r.LastQuietSentAt.Time,
		LastWeeklySent: r.LastWeeklySentAt.Time,
	}
}

// epoch is lifecycle_mail.ends_at of every kind but the pass notices (migration 00058): each goes once per account.
var epoch = time.Unix(0, 0).UTC()

// passEnd is a pass notice's end of access; zero for the other kinds, whose row carries the epoch.
func passEnd(r q.LifecycleCandidatesRow) time.Time {
	if !isPassNotice(r.Kind) {
		return time.Time{}
	}
	return r.EndsAt.Time
}

// endsAt is the candidate's lifecycle_mail key part: its end of access for a pass notice, else the epoch.
func endsAt(c Candidate) pgtype.Timestamptz {
	if isPassNotice(c.Kind) {
		return pgTS(c.EndsAt)
	}
	return pgTS(epoch)
}

func pgUUID(u uuid.UUID) pgtype.UUID      { return pgtype.UUID{Bytes: u, Valid: true} }
func pgTS(t time.Time) pgtype.Timestamptz { return pgtype.Timestamptz{Time: t, Valid: true} }
