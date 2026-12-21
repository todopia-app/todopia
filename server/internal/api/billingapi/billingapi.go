package billingapi

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"strconv"
	"time"

	"github.com/google/uuid"

	"todopia/server/internal/api/authapi"
	"todopia/server/internal/billing"
	"todopia/server/internal/billing/lifecycle"
	"todopia/server/internal/billing/paddle"
	"todopia/server/internal/identity/session"
	"todopia/server/internal/platform/ratelimit"
)

const (
	// maxWebhook bounds a webhook's body (Paddle's events are a few KB).
	maxWebhook = 1 << 20
	// maxRequest bounds a checkout or switch body ({"product": "..."}).
	maxRequest = 1 << 10
)

// Limits: the public offer per client address; the session routes per user.
var (
	offerRule    = ratelimit.Rule{Name: "billingapi.ip.offer", Burst: 120, Per: time.Minute}
	checkoutRule = ratelimit.Rule{Name: "billingapi.user.checkout", Burst: 30, Per: time.Hour}
	portalRule   = ratelimit.Rule{Name: "billingapi.user.portal", Burst: 30, Per: time.Hour}
	switchRule   = ratelimit.Rule{Name: "billingapi.user.switch", Burst: 10, Per: time.Hour}
	cancelRule   = ratelimit.Rule{Name: "billingapi.user.cancel", Burst: 10, Per: time.Hour}
	resumeRule   = ratelimit.Rule{Name: "billingapi.user.resume", Burst: 10, Per: time.Hour}
	// unsubscribeRule bounds token guessing per client address (a 128-bit MAC: a courtesy, not the defence).
	unsubscribeRule = ratelimit.Rule{Name: "billingapi.ip.unsubscribe", Burst: 30, Per: time.Minute}
)

// Service is what the routes call (*billing.Service).
type Service interface {
	Enabled() bool
	Offer(ctx context.Context) (billing.Offer, error)
	Checkout(ctx context.Context, userID uuid.UUID, product string) (billing.CheckoutSession, error)
	Portal(ctx context.Context, userID uuid.UUID) (string, error)
	Switch(ctx context.Context, userID uuid.UUID, product string) error
	Cancel(ctx context.Context, userID uuid.UUID) error
	Resume(ctx context.Context, userID uuid.UUID) error
	Process(ctx context.Context, e paddle.Event) error
}

// Deps are the collaborators of the billing routes.
type Deps struct {
	Billing Service
	// WebhookSecret is Paddle's notification secret (TP_PADDLE_WEBHOOK_SECRET).
	WebhookSecret string
	// Limits holds the buckets; nil disables the limits.
	Limits *ratelimit.Limiter
	// PublicOrigin is the only Origin accepted on the session POSTs.
	PublicOrigin string
	Log          *slog.Logger
	// Now is the webhook timestamp's clock (time.Now when nil).
	Now func() time.Time
	// Unsubscribe is the lifecycle mail's opt-out (*lifecycle.Unsubscriber); nil = the route is not mounted.
	Unsubscribe Unsubscriber
}

type api struct{ d Deps }

// Register mounts the billing routes (billing spec §5.5, §5.6) when billing is on; off, nothing is mounted and every
// /api/billing/* path answers 404 (spec §5.10). The lifecycle mail's opt-out (GET and the one-click POST
// /api/mail/unsubscribe?t=, spec §5.8) is mounted whenever Deps.Unsubscribe is set. Public: GET /api/billing/offer and Paddle's POST
// /api/billing/paddle/webhook; behind session.Require and the Origin guard: POST /api/billing/checkout, /portal,
// /switch, /cancel and /resume.
func Register(mux *http.ServeMux, d Deps) {
	if d.Log == nil {
		d.Log = slog.Default()
	}
	if d.Unsubscribe != nil {
		// Mounted whatever the billing switch: the links of mail already sent keep working.
		u := &api{d}
		mux.Handle("GET "+lifecycle.UnsubscribePath, u.limitedIP(u.unsubscribe, unsubscribeRule))
		mux.Handle("POST "+lifecycle.UnsubscribePath, u.limitedIP(u.unsubscribe, unsubscribeRule))
	}
	if d.Billing == nil || !d.Billing.Enabled() {
		return
	}
	if d.Now == nil {
		d.Now = time.Now
	}
	a := &api{d}
	write := func(h http.HandlerFunc, rule ratelimit.Rule) http.Handler {
		return noStore(session.Require(a.origin(a.limitedUser(h, rule))))
	}
	mux.Handle("GET /api/billing/offer", a.limitedIP(a.offer, offerRule))
	mux.Handle("POST /api/billing/paddle/webhook", noStore(http.HandlerFunc(a.webhook)))
	mux.Handle("POST /api/billing/checkout", write(a.checkout, checkoutRule))
	mux.Handle("POST /api/billing/portal", write(a.portal, portalRule))
	mux.Handle("POST /api/billing/switch", write(a.switchPlan, switchRule))
	mux.Handle("POST /api/billing/cancel", write(a.cancel, cancelRule))
	mux.Handle("POST /api/billing/resume", write(a.resume, resumeRule))
}

type lifetimeJSON struct {
	Open     bool `json:"open"`
	Price    int  `json:"price"`
	Next     *int `json:"next"`
	Left     int  `json:"left"`
	Founders int  `json:"founders"`
}

type proJSON struct {
	Monthly float64 `json:"monthly"`
	Yearly  float64 `json:"yearly"`
}

// passJSON is the one-time year pass (ADR 0088).
type passJSON struct {
	USD float64 `json:"usd"`
}

type offerJSON struct {
	Lifetime lifetimeJSON `json:"lifetime"`
	Pass     passJSON     `json:"pass"`
	// Pro stays for the subscriptions still renewing (their switch); it is no longer sold.
	Pro      proJSON `json:"pro"`
	Currency string  `json:"currency"`
}

// offer answers the public offer: the Founding Lifetime's ladder, the year pass's price and Pro's; caches may keep it a minute, as
// the server does.
func (a *api) offer(w http.ResponseWriter, r *http.Request) {
	o, err := a.d.Billing.Offer(r.Context())
	if err != nil {
		a.fail(w, r, uuid.Nil, "offer_failed", err)
		return
	}
	l := o.Lifetime
	body := offerJSON{
		Lifetime: lifetimeJSON{Open: !l.Closed, Price: l.Price, Next: l.Next, Left: l.Left, Founders: l.Founders},
		Pass:     passJSON{USD: o.YearPass},
		Pro:      proJSON{Monthly: o.ProMonthly, Yearly: o.ProYearly},
		Currency: o.Currency,
	}
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "public, max-age=60")
	_ = json.NewEncoder(w).Encode(body)
}

// webhook takes one Paddle notification: the raw body verified against Paddle-Signature (401 otherwise), the event
// processed idempotently (a redelivery is 200 with nothing done; a failure 500, so Paddle retries).
func (a *api) webhook(w http.ResponseWriter, r *http.Request) {
	body, err := io.ReadAll(http.MaxBytesReader(w, r.Body, maxWebhook))
	if err != nil {
		var mbe *http.MaxBytesError
		if errors.As(err, &mbe) {
			writeError(w, http.StatusRequestEntityTooLarge, "too_large")
			return
		}
		writeError(w, http.StatusBadRequest, "bad_request")
		return
	}
	if err := paddle.Verify(r.Header.Get("Paddle-Signature"), body, a.d.WebhookSecret, a.d.Now()); err != nil {
		a.d.Log.WarnContext(r.Context(), "billingapi: webhook refused", "err", err)
		writeError(w, http.StatusUnauthorized, "bad_signature")
		return
	}
	e, err := paddle.ParseEvent(body)
	if err != nil {
		a.d.Log.ErrorContext(r.Context(), "billingapi: signed webhook without an event", "err", err)
		writeError(w, http.StatusBadRequest, "bad_event")
		return
	}
	if err := a.d.Billing.Process(r.Context(), e); err != nil {
		if r.Context().Err() == nil {
			a.d.Log.ErrorContext(r.Context(), "billingapi: webhook failed", "event", e.ID, "type", e.Type, "error", err)
		}
		writeError(w, http.StatusInternalServerError, "webhook_failed")
		return
	}
	writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
}

type productBody struct {
	Product string `json:"product"`
}

// product decodes {"product": "..."}, or answers 400 bad_request.
func product(w http.ResponseWriter, r *http.Request) (string, bool) {
	var b productBody
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, maxRequest)).Decode(&b); err != nil {
		writeError(w, http.StatusBadRequest, "bad_request")
		return "", false
	}
	return b.Product, true
}

type checkoutJSON struct {
	TransactionID string `json:"transaction_id"`
	ClientToken   string `json:"client_token"`
	Environment   string `json:"environment"`
	Email         string `json:"email"`
}

// checkout creates the Paddle transaction Paddle.js opens.
func (a *api) checkout(w http.ResponseWriter, r *http.Request) {
	user, _ := session.UserID(r.Context())
	p, ok := product(w, r)
	if !ok {
		return
	}
	s, err := a.d.Billing.Checkout(r.Context(), user, p)
	if err != nil {
		a.refusal(w, r, user, "checkout_failed", err)
		return
	}
	writeJSON(w, http.StatusOK, checkoutJSON{TransactionID: s.TransactionID, ClientToken: s.ClientToken, Environment: s.Environment, Email: s.Email})
}

// portal answers a Paddle customer-portal session's URL.
func (a *api) portal(w http.ResponseWriter, r *http.Request) {
	user, _ := session.UserID(r.Context())
	u, err := a.d.Billing.Portal(r.Context(), user)
	if err != nil {
		a.refusal(w, r, user, "portal_failed", err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"url": u})
}

// switchPlan moves the running subscription between monthly and yearly; 204.
func (a *api) switchPlan(w http.ResponseWriter, r *http.Request) {
	user, _ := session.UserID(r.Context())
	p, ok := product(w, r)
	if !ok {
		return
	}
	if err := a.d.Billing.Switch(r.Context(), user, p); err != nil {
		a.refusal(w, r, user, "switch_failed", err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// cancel schedules the running subscription's cancel at its period's end; 204. The subscription's webhook event
// brings the entitlement's change.
func (a *api) cancel(w http.ResponseWriter, r *http.Request) {
	user, _ := session.UserID(r.Context())
	if err := a.d.Billing.Cancel(r.Context(), user); err != nil {
		a.refusal(w, r, user, "cancel_failed", err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// resume removes the subscription's scheduled cancel; 204. The subscription's webhook event brings the change.
func (a *api) resume(w http.ResponseWriter, r *http.Request) {
	user, _ := session.UserID(r.Context())
	if err := a.d.Billing.Resume(r.Context(), user); err != nil {
		a.refusal(w, r, user, "resume_failed", err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// refusal answers a billing error: the account's state as 409 (or 400 for an unknown product), anything else 500
// with code.
func (a *api) refusal(w http.ResponseWriter, r *http.Request, user uuid.UUID, code string, err error) {
	for _, c := range []struct {
		err    error
		status int
		code   string
	}{
		{billing.ErrUnknownProduct, http.StatusBadRequest, "bad_product"},
		{billing.ErrHasLifetime, http.StatusConflict, "has_lifetime"},
		{billing.ErrHasSubscription, http.StatusConflict, "has_subscription"},
		{billing.ErrLifetimeClosed, http.StatusConflict, "lifetime_closed"},
		{billing.ErrNoCustomer, http.StatusConflict, "no_customer"},
		{billing.ErrNoSubscription, http.StatusConflict, "no_subscription"},
		{billing.ErrSamePlan, http.StatusConflict, "same_plan"},
		{billing.ErrPaymentFailed, http.StatusConflict, "payment_failed"},
		{billing.ErrNotScheduled, http.StatusConflict, "not_scheduled"},
		{billing.ErrCustomerTaken, http.StatusConflict, "contact_support"},
		{billing.ErrPlanRetired, http.StatusConflict, "plan_retired"},
		{billing.ErrPassAhead, http.StatusConflict, "pass_ahead"},
		{billing.ErrHasPass, http.StatusConflict, "has_pass"},
	} {
		if errors.Is(err, c.err) {
			writeError(w, c.status, c.code)
			return
		}
	}
	a.fail(w, r, user, code, err)
}

// origin guards a state-changing route: the Origin must be the public origin.
func (a *api) origin(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Origin") != a.d.PublicOrigin {
			writeError(w, http.StatusForbidden, "forbidden_origin")
			return
		}
		next.ServeHTTP(w, r)
	})
}

// limitedUser spends a token of the rule's bucket for the session's user.
func (a *api) limitedUser(next http.HandlerFunc, rule ratelimit.Rule) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		user, _ := session.UserID(r.Context())
		a.limited(w, r, next, rule, user.String())
	}
}

// limitedIP spends a token of the rule's bucket for the client's address.
func (a *api) limitedIP(next http.HandlerFunc, rule ratelimit.Rule) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		a.limited(w, r, next, rule, authapi.ClientIP(r))
	}
}

func (a *api) limited(w http.ResponseWriter, r *http.Request, next http.HandlerFunc, rule ratelimit.Rule, key string) {
	if a.d.Limits != nil {
		if ok, wait := a.d.Limits.Allow(ratelimit.Check{Rule: rule, Key: key}); !ok {
			secs := max(int64((wait+time.Second-1)/time.Second), 1)
			w.Header().Set("Retry-After", strconv.FormatInt(secs, 10))
			writeError(w, http.StatusTooManyRequests, "rate_limited")
			return
		}
	}
	next(w, r)
}

// fail logs an unexpected error with the user (ids only; never an address or a Paddle secret) and answers 500 with
// code.
func (a *api) fail(w http.ResponseWriter, r *http.Request, user uuid.UUID, code string, err error) {
	if r.Context().Err() == nil {
		a.d.Log.ErrorContext(r.Context(), "billingapi: "+code, "user", user, "error", err)
	}
	writeError(w, http.StatusInternalServerError, code)
}

// noStore marks every answer no-store: session.Require's 401 / 503 included.
func noStore(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")
		next.ServeHTTP(w, r)
	})
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}

// writeError writes exactly {"error":"<code>"}.
func writeError(w http.ResponseWriter, status int, code string) {
	writeJSON(w, status, map[string]string{"error": code})
}
