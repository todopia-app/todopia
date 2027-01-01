# api/billingapi

- **Pay first** (`guest.go`, ADR 0111), mounted only for a site with `Deps.PayFirst`: `POST /api/billing/buy` (the checkout of Chill, without an account or the signed-in one's own), `GET /api/billing/purchase` (`{state, email}`, the address masked, for the browser with the cookie) and `POST /api/billing/purchase/claim` (signed in). The cookie `tp_purchase` is HttpOnly, its path `/api/billing`; it is no session.
- **Two tills** (ADR 0113): `Deps.Till` is the site's. At Dodo the offer is `OfferDodo` (`404 not_sold` while that till is shut), and the checkout and `buy` answer `{"provider":"dodo","checkout_url","environment":"test"|"live",…}`; their bodies may say the page's `language`, for Dodo's form. `POST /api/billing/dodo/webhook` (`Deps.DodoWebhook`, on every site) is checked by the Standard Webhooks signature, with Paddle's answers. `GET /api/billing/receipts` → `{"tills":["dodo","paddle"]}`, the latest first, and `POST /api/billing/portal {"till":"dodo"}` (no body = Paddle) work on both sites: the receipts are where the money went. Tests: `guest_integration_test.go`, `cmd/server/sites_integration_test.go` `TestTheSiteDecidesTheTill`.
- **What:** the HTTP surface of billing (spec `docs/specs/2026-12-04-billing-design.md` §5.3, §5.5, §5.6, ADR 0064).
  - `access.go`: the write gate the other API packages share, `Writable(ctx, qs, ws, now)` and
    `PaymentRequired(w)` (`402 {"error":"payment_required"}`); see `api/AGENTS.md`.
  - `billingapi.go`: `Register(mux, Deps{Billing, WebhookSecret, Limits, PublicOrigin, Log, Now})`; `router.New`
    mounts it when `Deps.Billing` is set, and `Register` mounts nothing when `Billing` is nil or not `Enabled()`
    (billing off: every `/api/billing/*` path is 404, spec §5.10; `cmd/server` passes nil then). Public:
    `GET /api/billing/offer` → `{"lifetime":{"open","price","next"(null at the cap),"left","founders"},
    "pass":{"usd":29},"pro":{"monthly":5.99,"yearly":48},"currency":"USD"}` (`pass`: the one-time year pass, ADR 0088;
    `pro`: the subscriptions still renewing, no longer sold) (`Cache-Control: public, max-age=60`; the server caches
    the count 60 s too) and Paddle's `POST /api/billing/paddle/webhook`. Behind `session.Require`: `POST
    /api/billing/checkout {"product":"lifetime"|"year-pass"}` → `{"transaction_id","client_token",
    "environment","email"}` (`"pro-yearly"` / `"pro-monthly"` → `409 plan_retired`; `409 pass_ahead`, `409 has_pass`
    for a resume with a paid pass), `POST /api/billing/portal` → `{"url"}`, `POST /api/billing/switch {"product"}` → `204`, `POST /api/billing/cancel`
    and `POST /api/billing/resume` (no body; Settings → Plan, `docs/specs/2026-12-05-billing-ui-polish.md`) → `204`:
    the subscription's webhook event brings the entitlement's change.
  - `unsubscribe.go`: the lifecycle mail's opt-out (spec §5.8) at `/api/mail/unsubscribe?t=<token>`, mounted
    whenever `Deps.Unsubscribe` is set (billing on or off: `cmd/server` passes it while `TP_MAIL_PERSONAL_FROM` is
    set). **`GET` (and `HEAD`, which ServeMux routes to it) changes nothing** — corporate link scanners fetch mail
    links: a good token gets a confirm page whose `<form method="post" action="?t=…">` button posts back, a bad one
    the "not valid" page (`400`). **Only `POST` unsubscribes** (the button, or a mail client's one-click, RFC 8058
    `List-Unsubscribe-Post`): `200` and a small page, a bad token `400` with nothing changed, a failure `500`,
    logged. The pages are plain semantic HTML with a viewport meta and no inline style (Caddy's CSP). `Cache-Control: no-store`, `Referrer-Policy:
    no-referrer` (the token is in the URL); no session, no Origin check; `billingapi.ip.unsubscribe` 30 a minute per
    client address.
- **Layer:** 6 (api).
- **May import:** `billing` (the service's types and errors), `billing/lifecycle` (`ErrBadToken`,
  `UnsubscribePath`), `billing/paddle` (`Verify`, `ParseEvent`, `Event`),
  `api/authapi` (`ClientIP` for the offer's limit), `identity/session`, `platform/ratelimit`, `platform/db/q` (the
  gate). `Service` is an interface (`*billing.Service` satisfies it). Tests also import `api/router`, `sync/engine`,
  `sync/entity`, `platform/config` and `platform/db/*`.
- **Must not import:** nothing imports it except `api/router`, `cmd/server` and the API packages that use the gate.
  No SQL and no business rules beyond the gate: the billing block owns them.
- **Invariants:**
  - **Webhook:** the raw body (at most 1 MiB, else `413 too_large`) is verified by `paddle.Verify` against
    `Paddle-Signature` with `Deps.WebhookSecret` and `Deps.Now` before anything is parsed: a missing, malformed,
    stale or wrong signature is `401 bad_signature` and nothing is stored (logged at Warn without the secret). A
    signed body that is no event is `400 bad_event`. `Billing.Process` failing is `500 webhook_failed` (logged with
    the event id and type) so Paddle retries; success, a redelivery and an event for no known account are all `200
    {"ok":true}`. No session, no Origin check, no rate limit (Paddle's retries must get through).
  - **Session routes:** `Cache-Control: no-store` first, `session.Require` (`401`), `Origin == Deps.PublicOrigin`
    exactly (`403 forbidden_origin`; the checkout is the web's alone, Android shows none), the per-user limit, then
    the body (`{"product"}` at most 1 KB, else `400 bad_request`).
  - **Errors** (always exactly `{"error": code}`): `ErrUnknownProduct` → `400 bad_product`; `ErrHasLifetime` →
    `409 has_lifetime`; `ErrHasSubscription` → `409 has_subscription`; `ErrLifetimeClosed` → `409 lifetime_closed`;
    `ErrNoCustomer` (portal before the account's first checkout, which binds its Paddle customer) → `409 no_customer`; `ErrNoSubscription` → `409
    no_subscription`; `ErrSamePlan` → `409 same_plan`; `ErrPaymentFailed` (a `past_due` subscription, which Paddle
    will not update; the portal fixes the card) → `409 payment_failed`; `ErrNotScheduled` (a resume of a renewing
    subscription) → `409 not_scheduled` (a resume beside another renewing subscription is `409 has_subscription`); `ErrCustomerTaken` (the address's Paddle customer is bound to another
    of our accounts; logged at Error by billing with the user id) → `409 contact_support`; anything else `500` `offer_failed` / `checkout_failed` /
    `portal_failed` / `switch_failed` / `cancel_failed` / `resume_failed`, logged with the user id (never an address or a Paddle secret) unless the
    request was cancelled.
  - **Rate limits** (`Deps.Limits == nil` disables them; over: `429 rate_limited` with `Retry-After` in whole
    seconds): `billingapi.ip.offer` 120 a minute per `authapi.ClientIP`; per user `billingapi.user.checkout` 30 an
    hour, `billingapi.user.portal` 30 an hour, `billingapi.user.switch`, `billingapi.user.cancel` and `billingapi.user.resume`
    10 an hour each.
- **Tests:** `billingapi_integration_test.go` (dbtest, a fake Paddle on httptest, signed fixtures from
  `billing/paddle/testdata`): `TestWebhookLifetimeGrants` (and the offer's exact JSON), `TestWebhookDuplicateEvent`
  (one event row, one purchase, no extra change, the funnel's payment and refund once), `TestWebhookOlderEventIgnored`,
  `TestWebhookUnknownAccountAcked`, `TestWebhookRefusesBadSignatures`, `TestCheckoutRoutes` (the exact JSON and every
  refusal, cancel and resume), `TestCheckoutContactSupport`, `TestBillingOffRoutes404`; `unsubscribe_integration_test.go`: `TestUnsubscribe` (bad tokens, GET and HEAD
  change nothing and GET shows the form, POST unsubscribes, twice), `TestUnsubscribeMountedWithBillingOff`.
