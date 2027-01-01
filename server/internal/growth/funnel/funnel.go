// Package funnel records the funnel's goals per channel (funnel analytics spec §5.2–§5.5):
// signup, activated, checkout, paid and refund, each sent to Umami with the channel the account
// signed up with, plus the browser events the /api/e collector forwards. Every method logs its
// failures and returns nil: analytics never fails a sign-up, a push or a webhook.
package funnel

import (
	"context"
	"encoding/json"
	"errors"
	"log/slog"
	"strings"
	"sync"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"

	"todopia/server/internal/identity/attribution"
	q "todopia/server/internal/platform/db/q"
	"todopia/server/internal/platform/umami"
)

// Goal names (spec §5.2). The browser may send only the names of ClientEvents.
const (
	GoalSignup    = "signup"
	GoalActivated = "activated"
	GoalCheckout  = "checkout"
	GoalPaid      = "paid"
	GoalRefund    = "refund"
	// GoalAssistant is an account's first connected AI assistant (AI assistants spec §5).
	GoalAssistant = "assistant"
)

// ClientEvents are the event names the /api/e collector accepts from a browser; a pageview has none.
var ClientEvents = map[string]bool{"demo": true}

// Recorder sends the goals. A Recorder with a nil sender (Umami off) still keeps activated_at.
type Recorder struct {
	db  q.DBTX
	s   *umami.Sender
	log *slog.Logger
	now func() time.Time

	// Hosts are the sites' hosts by app_user.site, so a goal is counted under the site its account was made on (ADR 0111);
	// nil, or a site that is not in it = the sender's own host.
	Hosts map[string]string

	// activated holds the workspaces whose owner is known to be activated, so Hook writes nothing
	// for them again.
	activated sync.Map
}

// New is a Recorder over the pool db, sending through s (nil = off).
func New(db q.DBTX, s *umami.Sender, log *slog.Logger, now func() time.Time) *Recorder {
	if log == nil {
		log = slog.Default()
	}
	if now == nil {
		now = time.Now
	}
	return &Recorder{db: db, s: s, log: log, now: now}
}

// SignedUp records that userID's account was just created (wired to identity/account's
// Deps.Created).
func (r *Recorder) SignedUp(ctx context.Context, userID uuid.UUID) error {
	r.goal(ctx, r.db, userID, GoalSignup, nil)
	return nil
}

// Activated marks userID activated if it was not yet (a TickTick import that created rows, spec
// §5.4) and records the goal only then.
func (r *Recorder) Activated(ctx context.Context, userID uuid.UUID) error {
	_, err := q.New(r.db).ActivateUser(ctx, q.ActivateUserParams{ID: pgID(userID), ActivatedAt: pgTime(r.now())})
	switch {
	case errors.Is(err, pgx.ErrNoRows): // already activated
	case err != nil:
		r.log.Warn("funnel: activate", "user", userID, "err", err)
	default:
		r.goal(ctx, r.db, userID, GoalActivated, nil)
	}
	return nil
}

// AssistantConnected records the goal `assistant` when userID connected an assistant for the first time (the token
// endpoint's first authorization_code exchange): once per account, kept in app_user.assistant_connected_at.
func (r *Recorder) AssistantConnected(ctx context.Context, userID uuid.UUID) error {
	_, err := q.New(r.db).MarkAssistantConnected(ctx, q.MarkAssistantConnectedParams{ID: pgID(userID), AssistantConnectedAt: pgTime(r.now())})
	switch {
	case errors.Is(err, pgx.ErrNoRows): // connected before
	case err != nil:
		r.log.Warn("funnel: assistant connected", "user", userID, "err", err)
	default:
		r.goal(ctx, r.db, userID, GoalAssistant, nil)
	}
	return nil
}

// Checkout records a checkout the server created for userID (billing's FunnelRecorder).
func (r *Recorder) Checkout(ctx context.Context, userID uuid.UUID, product string) error {
	r.goal(ctx, r.db, userID, GoalCheckout, map[string]any{"product": product})
	return nil
}

// Paid records a completed payment of amountMinor (minor units of currency) for product. Like Refunded it never carries
// the request's visitor: the request is Paddle's webhook, not the buyer's browser, and Umami's bot check drops an event
// with Paddle's User-Agent while answering 200.
func (r *Recorder) Paid(ctx context.Context, userID uuid.UUID, amountMinor int64, currency, product string) error {
	r.goal(WithVisitor(ctx, Visitor{}), r.db, userID, GoalPaid, revenue(amountMinor, currency, product))
	return nil
}

// Refunded records a refund or chargeback of amountMinor; its revenue is negative.
func (r *Recorder) Refunded(ctx context.Context, userID uuid.UUID, amountMinor int64, currency, product string) error {
	if amountMinor > 0 {
		amountMinor = -amountMinor
	}
	r.goal(WithVisitor(ctx, Visitor{}), r.db, userID, GoalRefund, revenue(amountMinor, currency, product))
	return nil
}

// Track forwards a browser event (the /api/e collector). With a signed-in userID the event carries
// that account's channel.
func (r *Recorder) Track(ctx context.Context, userID *uuid.UUID, e umami.Event) {
	if r.s == nil {
		return
	}
	if userID != nil {
		if acc, ok := r.account(ctx, r.db, *userID); ok {
			if e.Data == nil {
				e.Data = map[string]any{}
			}
			e.Data["channel"] = acc.channel
		}
	}
	r.s.Send(e)
}

// At is the recorder for the browsers of one site: their events are counted under its host, whoever is signed in.
func (r *Recorder) At(host string) *SiteTracker { return &SiteTracker{r, host} }

// SiteTracker is a Recorder's collector side on one site.
type SiteTracker struct {
	r    *Recorder
	host string
}

// Track forwards a browser event of the site.
func (t *SiteTracker) Track(ctx context.Context, userID *uuid.UUID, e umami.Event) {
	e.Hostname = t.host
	t.r.Track(ctx, userID, e)
}

type account struct {
	channel string
	site    string
	touch   attribution.Touch
}

func (r *Recorder) account(ctx context.Context, db q.DBTX, userID uuid.UUID) (account, bool) {
	row, err := q.New(db).FunnelAccount(ctx, pgID(userID))
	if err != nil {
		r.log.Warn("funnel: load account", "user", userID, "err", err)
		return account{}, false
	}
	a := account{channel: row.SignupChannel, site: row.Site}
	if len(row.SignupUtm) > 0 {
		if err := json.Unmarshal(row.SignupUtm, &a.touch); err != nil {
			r.log.Warn("funnel: decode signup_utm", "user", userID, "err", err)
		}
	}
	return a, true
}

// goal sends the named goal of userID: data plus the channel, the URL /app with the account's UTM
// tags (so Umami's UTM and attribution reports see it), and the request's visitor if any.
func (r *Recorder) goal(ctx context.Context, db q.DBTX, userID uuid.UUID, name string, data map[string]any) {
	if r.s == nil {
		return
	}
	acc, ok := r.account(ctx, db, userID)
	if !ok {
		return
	}
	if data == nil {
		data = map[string]any{}
	}
	data["channel"] = acc.channel
	u := "/app"
	if qs := acc.touch.Query(); len(qs) > 0 {
		u += "?" + qs.Encode()
	}
	e := umami.Event{Name: name, URL: u, Data: data, Hostname: r.Hosts[acc.site]}
	if v, ok := VisitorFrom(ctx); ok {
		e.IP, e.UserAgent = v.IP, v.UserAgent
	}
	r.s.Send(e)
}

// zeroDecimal are the ISO 4217 currencies without a minor unit among those Paddle sells in.
var zeroDecimal = map[string]bool{"JPY": true, "KRW": true, "VND": true, "CLP": true, "ISK": true}

// revenue is the event data of a payment: Umami's revenue (major units) and currency, and the product.
func revenue(amountMinor int64, currency, product string) map[string]any {
	cur := strings.ToUpper(currency)
	major := float64(amountMinor)
	if !zeroDecimal[cur] {
		major /= 100
	}
	return map[string]any{"revenue": major, "currency": cur, "product": product}
}

func pgID(id uuid.UUID) pgtype.UUID { return pgtype.UUID{Bytes: id, Valid: true} }

func pgTime(t time.Time) pgtype.Timestamptz { return pgtype.Timestamptz{Time: t, Valid: true} }
