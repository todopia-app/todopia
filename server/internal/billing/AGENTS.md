# billing

- **What:** billing (spec `docs/specs/2026-12-04-billing-design.md`, ADR 0064): an account's access is the synced
  `entitlement` row (kind `ENTITY_KIND_ENTITLEMENT`), computed by `billing/access` from the account's billing facts
  (the trial, a lifetime, Paddle's subscriptions) and written only through the sync engine; the server-only facts live
  in `billing_account`, `billing_subscription`, `billing_purchase` (migration `00041_billing.sql`). Billing is on iff
  `config.Config.Billing` is set (the three Paddle secrets); off (self-host) every account is `UNLIMITED`.
- **Layer:** 5, beside `notify`, `imports` and `calendars`.
- **May import:** platform, identity, planner, sync.
- **Must not import:** api, notify, imports, calendars.
- **Invariants:** the entitlement is written only by the server: a new account's row is provisioned in its creation
  transaction (`StartTx` → `engine.ProvisionTx`, the workspace's next sync id, so the first snapshot has it); every
  later write goes through `engine.ApplySystemFn`, and only when the computed row differs from the stored one (no
  empty change, no delta). Expired is derived, never stored: no job flips a row when a trial or a period ends; the
  server's write gate compares `access_until` with its clock. A missing row reads as access, on the server and on the
  clients. **Levels (ADR 0110):** a paid Chill makes the end of whatever gives the full version `full_until` instead of
  `access_until`; the level is derived (`engine.HasFull`), never stored. `access` and `ladder` are pure (no I/O, no clock). Logs carry ids and counts, never an e-mail address or a
  Paddle secret.
- **Two tills (ADR 0113):** the site decides who is paid. Shared by both: `orderOf` (may it be bought, for how much),
  `paidEffects` (what a payment gives), `backEffects` (what money back takes), `guest.go`, `process` (one event once).
  Paddle's own: `Checkout`, `BuyFirst`, `effectsOf`, the subscriptions. Dodo's own: `dodo.go`. Every row names its
  `provider`; a query without it is a bug. A new rule goes into the shared part, and its test runs at both tills (`eachTill`).
- **Packages:** `billing` (the service), `billing/access`, `billing/ladder`, `billing/paddle`, `billing/dodo`, `billing/lifecycle`
  (the lifecycle mail, its own `AGENTS.md`). The HTTP routes are `api/billingapi` (in `api`).

## billing (the service)

- **What:** `New(Deps{Pool, Engine, Config *config.Billing (nil = off), Now, Log, Paddle *paddle.Client, Funnel})` →
  `*Service`; `Enabled()`. `PaddleClient(cfg)` is the client of `cfg.APIBase` when set (a fake Paddle in tests and
  e2e), else of `cfg.Env`'s API (ruling R3). `Funnel` nil = `NopFunnel`.
  - `StartTx(ctx, tx, user, ws)`: inside identity's account-creation transaction, right after the engine's
    `CreatePersonalWorkspaceTx` (`cmd/server` wires both into `account.Deps.CreateWorkspace`). On: a `billing_account`
    (source `signup`, `trial_ends_at` = now + `TrialDays`) and the `TRIAL` row until then; off: the `UNLIMITED` row
    alone (no `billing_account`, ruling R5). The row goes through `engine.ProvisionTx` (change sync id 3, after the
    Inbox and the settings).
  - `Recompute(ctx, user)`: one `ApplySystemFn` on the account's workspace (its entitlement's, else its personal
    workspace): on, the `billing_account` made when missing (source `reconcile`, the trial from now; an `ON CONFLICT DO
    NOTHING` insert), the facts read in the transaction (comp or a paid unrefunded Lifetime purchase, the
    subscriptions, the paid unrefunded year passes' payment times: `PaidPassTimes`), `access.Compute`, then a CREATE (no row yet) or an UPDATE whose mask names only the changed
    fields, or nothing. The trial's end rides along while on; off clears it.
  - `Reconcile(ctx)` (at every start, `cmd/server`): on, every account without a `billing_account`, without an
    entitlement or with an `UNLIMITED` one (an off period's) is recomputed, so existing accounts get a trial until the
    first billing-on start + `TrialDays` and a switch off → on gives the stored trials back; off, every account without
    a row or with any plan but `UNLIMITED` becomes `UNLIMITED` (the billing rows stay). Idempotent: a second run
    writes nothing. An account's failure stops the run and is returned.
  - `GrantLifetime(ctx, email)` (`worker billing-grant --email <addr> --lifetime`): the address trimmed and
    lower-cased, `comp_lifetime` set (the `billing_account` made first when missing), then the recompute in the same
    transaction. `ErrBillingOff` when off, `ErrUnknownUser` for an unknown address.
  - `DevSetAccess(ctx, email, until *time.Time)` (`worker dev-billing-set`, dev and e2e only, ruling R9): the account's
    row written as given, past its facts and billing on or off: `TRIAL` with `access_until` = `trial_ends_at` = until,
    or for nil `LIFETIME` without an end; one `ApplySystemFn` (`write`, shared with the recompute: one mutation of what
    differs, or nothing). The next recompute (a webhook, a start's reconcile of a row the switch disagrees with: a
    billing-off start makes it `UNLIMITED` again) computes the row from the facts. `ErrUnknownUser` for an unknown
    address.
  - `Reconcile` resolves each listed account's workspace through `workspaceOf` (its entitlement's first), as
    `Recompute` does, never the list query's personal workspace (`TestReconcileUsesTheEntitlementsWorkspace`).
  - `FunnelRecorder` (`Checkout`, `Paid`, `Refunded`; amounts in minor units): `cmd/server` and `worker
    billing-events` pass `growth/funnel`'s `*Recorder` (Umami off: it sends nothing); `NopFunnel` records nothing
    (tests, `billing-grant`, `dev-billing-set`). A
    recorder's error is logged at Warn and never fails a payment. The calls run after the commit, so a process that
    dies in between loses them: accepted for analytics.
  - **`Process(ctx, paddle.Event)`** (`events.go`, spec §5.6; the webhook and `worker billing-events`): the account
    is read first (custom_data's `user_id` when it is an account, else the `billing_account` with the event's Paddle
    customer; an adjustment's purchase's account first). An event never binds a customer to an account: the customer
    in a webhook may be one typed into Paddle's checkout, another person's (and their portal). Known: one
    `recompute` whose `before` inserts the event into `billing_event` (`ON CONFLICT DO NOTHING`; a duplicate rolls
    the whole transaction back and is `nil`) and applies the facts, all in the entitlement's transaction, so the event, the facts and the entitlement commit together and a
    failure leaves nothing for Paddle's retry to skip. `transaction.completed` inserts a `billing_purchase` (product
    by the catalog's ids alone: `TP_PADDLE_PRICE_MONTHLY` / `_YEARLY` / `_YEAR_PASS` (product `year-pass`, ADR 0088;
    `created_at` is the event's `occurred_at`, so a pass replayed late still starts at its payment), or an item's `price.product_id` =
    `TP_PADDLE_LIFETIME_PRODUCT`; never custom_data's `product`, which a client-side Paddle.js checkout may set over
    any price; a Lifetime only for a transaction in `billing_lifetime_checkout` for the resolved account — anything
    else on the Lifetime product, such as Paddle.js opened by hand on a catalog price with the public client token,
    is stored with `lifetime transaction not opened by the server`, logged at Error, acknowledged and grants nothing,
    no purchase, no funnel, so a manual Lifetime sale is a comp (`worker billing-grant`); the amount is `details.totals.total`; one purchase, one entitlement and one seat whatever the product's item's `quantity` (more than one unit of it is logged at Warn after the commit, once: the checkout should not have allowed it); recorded `refunded`, granting nothing, when an approved full
    refund or chargeback of the transaction, or one covering its amount, was stored first; such a refund whose
    account could not be resolved when it arrived never reaches the funnel as `Refunded`: accepted); `subscription.created / activated / trialing / updated / past_due / paused / resumed /
    canceled` upserts the subscription unless the stored row's `last_event_at` is later (`cancel_at` from a
    scheduled cancel's `effective_at`, else `canceled_at`; `period_ends_at` from `current_billing_period`); an
    approved `refund` or `chargeback` adjustment of a Lifetime or year pass purchase that is `full` (or covers its amount) sets it
    `refunded` (the seat returns). Anything else is stored and ignored. Unknown account, an unknown product or
    undecodable data: stored with the reason in `error`, logged at Error with the event id, acknowledged (`nil`).
    After the commit: the offer's cache is dropped on a Lifetime sale or refund; the funnel's `Paid` once per
    inserted purchase (product + `-renewal` for origin `subscription_recurring`) and `Refunded` once per approved
    adjustment (an earlier stored event of the same adjustment marks it done). Then, for every event of a known
    account, duplicates included, an account with a paid Lifetime or year pass (`cancelSubsOfPaid`) has each `active` / `trialing` / `past_due`
    subscription without a scheduled cancel cancelled at its period's end (`CancelAtPeriodEnd`, then
    `scheduled_cancel` set until Paddle's event says so); a comped Lifetime (`worker billing-grant`) leaves
    subscriptions alone. Paddle's refusal (a 4xx `*paddle.APIError` other than 429) is logged at Error and
    acknowledged (a retry would be refused too; the owner cancels by hand); a transient failure (429, 5xx, network)
    is returned (the webhook
    answers 500, Paddle's redelivery is a duplicate that tries the cancel again).
  - **Cancels of deleted accounts** (`cancels.go`): `DrainCancels(ctx)` claims due rows of `billing_cancel_outbox`
    (identity's account deletion enqueues the billed subscriptions in its transaction; a 5-minute lease, `FOR UPDATE
    SKIP LOCKED`) and cancels each at Paddle at once (`paddle.CancelNow`, `effective_from: immediately`): a success or
    Paddle's refusal (a 4xx but 429, logged at Error) removes the row, a transient failure (429, 5xx, the network)
    counts the attempt and retries after a doubling backoff from 2 minutes capped at 6 hours, logged at Error from the
    fifth attempt. `RunCancels(ctx)` drains at once and every minute (`cmd/server`, billing on). A Lifetime needs
    nothing. Tests: `TestDrainCancelsCancelsImmediately`, `TestDrainCancelsDropsRefusal`,
    `TestDrainCancelsRetriesTransient` (5xx and 429).
  - **Checkout** (`checkout.go`, spec §5.5): `Offer(ctx)` → the ladder of the paid-Lifetime count (cached
    `offerTTL` = 60 s on the clock) and Pro's display prices `ProMonthlyUSD` 5.99 / `ProYearlyUSD` 48 (the subscriptions still renewing) and the year pass's `YearPassUSD` 29, USD.
    `Checkout(ctx, user, product)` → `CheckoutSession{TransactionID, ClientToken, Environment, Email}`: a Lifetime
    account (comp or paid) is `ErrHasLifetime`; `pro-monthly` / `pro-yearly` are `ErrPlanRetired` (no longer sold, ADR 0088); the year pass while a subscription runs (or is paused) without a scheduled
    cancel is `ErrHasSubscription` (a Lifetime is allowed: it cancels the subscription when paid), while the entitlement's `access_until` is more than `passAhead` (12) months ahead `ErrPassAhead`, else at `TP_PADDLE_PRICE_YEAR_PASS`; the Lifetime at
    the ladder's price of a fresh count (non-catalog price on `LifetimeProduct`, `ErrLifetimeClosed` when sold out),
    recorded after Paddle answers in `billing_lifetime_checkout` (transaction id, account, amount, time; kept with
    `user_id` NULL when the account is deleted), the year pass at its catalog price; custom_data `{user_id, product}`; always `customer_id`: the account's remembered
    Paddle customer, else (`customerOf`, after the refusals) Paddle's customer of the account's own address
    (`paddle.CustomerFor`: `GET /customers?email=&status=active,archived`, an archived one unarchived by `PATCH
    /customers/{id}` and reused, else `POST /customers`, a conflict answered by a second lookup, never by parsing the
    error's detail), remembered on `billing_account` (never replaced, never taken from another account: a customer
    bound to another of our accounts is `ErrCustomerTaken`, logged at Error with the user id, answered `409
    contact_support`); the only place a customer is bound. A manual Paddle sale (made outside the app) needs its
    customer bound to the account by hand (`billing_account.paddle_customer_id`). The answer keeps the e-mail. The funnel's `Checkout` after the transaction. `Portal(ctx, user)` → a
    customer-portal URL (`ErrNoCustomer` before the first checkout). `Switch(ctx, user, product)` → the running
    subscription's price (`ErrNoSubscription`, `ErrSamePlan`, `ErrPaymentFailed` while `past_due`: Paddle refuses
    to update it, `ErrUnknownProduct`), prorated immediately; the subscription's event brings the change.
    `Cancel(ctx, user)` (Settings → Plan, `docs/specs/2026-12-05-billing-ui-polish.md`) → `CancelAtPeriodEnd` of the
    first running subscription without a scheduled cancel (`ErrNoSubscription` without one); `Resume(ctx, user)` →
    `RemoveScheduledChange` of the first running subscription with a scheduled cancel (`ErrHasLifetime` for a Lifetime
    account: its subscription was cancelled so it is not billed twice; `ErrHasPass` for an account with a paid year pass,
    likewise; `ErrNoSubscription` without a running one;
    `ErrNotScheduled` when none has a scheduled cancel; `ErrHasSubscription` when another subscription renews or is paused —
    one bought after the cancel: `access.Compute` shows the old one's longer paid time, `renews` false, and resuming it
    would bill twice). Neither writes anything: Paddle's `subscription.updated`
    brings `scheduled_cancel` and the entitlement's `renews` through `Process`.
  - **Chill and the upgrade** (ADR 0110): `ProductChill` at `TP_PADDLE_PRICE_CHILL` (empty = `ErrUnknownProduct`, and the
    offer has no price for it), `ErrHasChill` for an account that owns it. `UpgradeOf(ctx, user)` and the Lifetime's
    checkout share `upgradeOf`: the ladder's price now less what Chill was paid, at most `chillMinor`, exactly that in
    another currency than USD; the checkout row keeps the Chill transaction (`chill_transaction_id`). A refund of the
    upgrade leaves Chill; a Chill refunded under a paid upgrade is logged at Error and takes nothing away. Tests:
    `chill_integration_test.go`.
  - **Pay first** (`guest.go`, ADR 0111, spec 2027-01-01 §3): Chill bought before there is an account. `BuyFirst(claim)`
    opens a transaction without a customer and keeps it in `billing_guest_purchase` (`open` → `waiting` → `taken`, or
    `refunded`) with the hash of the browser's cookie. Its `transaction.completed` asks Paddle for the customer's address
    (`CustomerEmail`): an account with it gets Chill, else the purchase waits. `start` (a new account's transaction) takes
    what waits under its address; `Claim(user, cookie)` what this browser paid for, under whatever address. Nothing here signs
    anybody in. **`LockBillingEmail`** makes a payment's event and a sign-up with the same address see each other, and
    `errMoved` makes `Process` look again. `recordChill` is the one place a Chill payment becomes a purchase: one for what
    the account has (or a second one for a waiting address) goes to `billing_refund_outbox`, which `DrainRefunds` empties at
    Paddle. `DrainGuestMails` sends the one mail of a purchase that still waits after `guestMailDelay`. Tests, a case each:
    `guest_integration_test.go`.
  - **Dodo** (`dodo.go`, `billing/dodo`): `CheckoutDodo`, `BuyFirstDodo` write a `billing_dodo_checkout` and then open the
    session; `ReceiveDodo` verifies and processes a webhook; `ReadDodoPayment`, `DodoPaidSince` apply a payment whose event
    never came. A payment gets its id at Dodo only when it is paid, so `billing_guest_purchase` and
    `billing_lifetime_checkout` hold our checkout's id until `ownDodoPayment` puts the payment's there. Less paid than asked,
    another currency or product: noted, logged at Error, nothing granted. Money back is stored in the shape of Paddle's
    adjustments (`adjustment.*`, which the queries read), without anything of the buyer; a payment of another product of
    the business is not stored. `CheckDodo` (at start) shuts the till when a product there is not what we sell.
    `Receipts`, `PortalDodo`: the latter only when the payment's address is the account's. Tests: `dodo_integration_test.go`
    (a fake Dodo, `fakedodo_test.go`).
  - **Paddle permissions of the server key** (`TP_PADDLE_API_KEY`, spec §5.12, `deploy/prod.env.example`):
    Transactions read+write, Customers read+write, Customer portal sessions write, Subscriptions read+write, Events read, Prices read, Products read, and Adjustments write for the refunds of second payments (the plan's owner step 3; the same list in HANDOFF, spec §5.12 and `deploy/prod.env.example`).
- **`cmd/server`'s start:** the reconcile runs after every `OnApply` hook is registered, before serving. A failure
  against a live database (a ping answers) is fatal; with the database unreachable the server starts degraded, as it
  does without billing, and retries every 10 s until it succeeds (a missing row reads as access meanwhile), until a
  retry fails against a live database (logged at Error, no more retries: the next start is fatal) or until shutdown,
  which waits for the retry before the pool closes (`reconcile_test.go`). The billing routes are mounted only with
  billing on (`billingDeps`).
- **Tests:** `billing_integration_test.go` (dbtest): `TestSignUpStartsTrial` (the first snapshot, sync id 3, the
  pull), `TestSignUpOffIsUnlimited`, `TestReconcileExistingAccounts` (no rows, an off period's rows, a sign-up's
  trial kept, idempotent), `TestReconcileOffMakesUnlimited` (and back on), `TestRecomputeWritesOnlyOnChange`,
  `TestGrantLifetime`, `TestReconcileUsesTheEntitlementsWorkspace`; `events_integration_test.go` (a fake Paddle on
  httptest, a funnel recorder, fixtures from `paddle/testdata`): `TestCreateTransactionLifetimeBody` ("4900" at 0
  sold, "5900" at 25, sold out), `TestSubscriptionLifecycle` (spec §5.1's subscription rows, the funnel's payment and
  renewal), `TestLifetimeRefundRevokes` (and the ladder's count drops; a partial refund keeps it),
  `TestLifetimeCancelsRunningSub` (a failed cancel retried by the redelivery), `TestCheckoutRefusesLifetimeAccount`,
  `TestCheckoutRefusesSecondSubscription`, `TestSwitchAndPortal` (and `past_due`), `TestCancelAndResume` (Paddle's
  calls, the entitlement only from the events, a resume beside a renewing subscription and a Lifetime refused), `TestOfferCached`,
  `TestUnknownPriceGrantsNothing` (custom_data saying lifetime / Pro over another price), `TestCheckoutBindsCustomer`,
  `TestWebhookDoesNotRebindCustomer`, `TestRefundBeforePurchase`, `TestLifetimeCancelRefusedIsAcked`,
  `TestCompDoesNotCancelSub`, `TestLifetimeCancelRateLimitedRetries`, `TestCheckoutReusesArchivedCustomer`,
  `TestCheckoutCustomerTaken`, `TestLifetimeOnlyFromServerOpenedTransaction` (a catalog transaction and another
  account's grant nothing, the checkout's own does); `api/billingapi`'s webhook tests; `cmd/worker`'s `TestBillingGrant`, `TestDevBillingSet` and `TestBillingEvents`.

## billing/access

- **What:** `Compute(Facts{Enabled, TrialEndsAt, Lifetime, Subs, Passes, Chill})` → `Result{Plan, AccessUntil, FullUntil,
  Renews, PaymentFailed}` (spec §5.1). With `Chill` an end becomes `FullUntil` and `AccessUntil` is nil; a trial's plan
  becomes `CHILL`. Off → `UNLIMITED`, no end. A lifetime → `LIFETIME`, no end. Else the access that lasts
  longest of the trial (`TRIAL` until `TrialEndsAt`) and each subscription: `active` / `trialing` / `past_due` last to
  the period's end (+ `PastDueGrace` = 72 h while `past_due`, which also sets `PaymentFailed`) and renew unless a
  cancel is scheduled; `canceled` lasts to `cancel_at` (else the period's end) and does not renew; `paused`, any other
  status, a product other than `pro-monthly` / `pro-yearly` or a missing end give nothing. A subscription wins a tie
  with the trial; between subscriptions the first listed (the query orders them by id).
- **Tests:** `access_test.go`, one case per row of spec §5.1.

## billing/ladder

- **What:** the Founding Lifetime's price ladder (spec `2026-12-01-founding-ladder-design`): `StateOf(sold)` →
  `State{Closed, Tier, Price, Next (nil at the cap), Left, Founders}`, the Go port of the landing's `ladderState`
  (`web/src/landing/founding-ladder.ts`): $49, +$10 every 25 sales, capped at $149, 500 seats, then closed. A negative
  count reads as none. The checkout charges this price, never the page's.
- **Tests:** `ladder_test.go` runs the shared corpus `proto/testdata/founding-ladder/cases.json` (the bars are the
  page's alone).

## billing/paddle

- **What:** the client of Paddle Billing's API and the webhook's check. `New(env, key, c)` (`production` → `LiveBase`
  `https://api.paddle.com`, else `SandboxBase` `https://sandbox-api.paddle.com`), `NewAt(base, key, c)` (a fake
  Paddle); nil `c` = a client that follows no redirect; every call has a 15 s timeout and `Authorization: Bearer
  <key>`. `CreateTransaction(ctx, TxRequest{PriceID | Custom *CustomPrice{ProductID, AmountMinor, Description},
  CustomerID, CustomData})` → the transaction id (a custom price: `items[{quantity:1, price:{product_id, description,
  unit_price:{amount:"4900", currency_code:"USD"}, tax_mode:"account_setting", quantity:{minimum:1, maximum:1}}}]`:
  Paddle's default 1–100 would show the overlay's quantity stepper; the Pro catalog prices get 1–1 in the dashboard,
  an owner step); `PortalURL(ctx, customer,
  subIDs)` → `urls.general.overview` of `POST /customers/{id}/portal-sessions`; `CancelAtPeriodEnd(ctx, sub)`
  (`effective_from: next_billing_period`); `RemoveScheduledChange(ctx, sub)` (`PATCH /subscriptions/{id}`
  `{"scheduled_change": null}`, allowed on a `past_due` one too); `SwitchPrice(ctx, sub, price)` (`PATCH /subscriptions/{id}`,
  `proration_billing_mode: prorated_immediately`); `CustomerByEmail(ctx, email)` (`GET
  /customers?email=&status=active,archived` → the id, "" when none, and whether it is archived; an active one wins),
  `ActivateCustomer(ctx, id)` (`PATCH /customers/{id}` `{"status":"active"}`), `CreateCustomer(ctx, email)` (`POST
  /customers`), `CustomerFor(ctx, email)` (the lookup, an archived customer unarchived, else the creation; a `409`
  answered by a second lookup); `ListEvents(ctx, after)` → one page (`order_by=id[ASC]`, 50) and
  the next cursor (the page's last id while `has_more`, else ""). A non-2xx answer is `*APIError{Method, Path,
  Status, Code, RequestID}`: never the key, never the body's `detail` (it may echo customer data).
  `Verify(header, body, secret, now)`: `ts=…;h1=…` (several `h1` while a secret rotates; any may match), HMAC-SHA256
  of `ts + ":" + body`, `hmac.Equal` on every `h1`, `|now − ts| ≤ MaxSkew` (5 min); `ErrMalformedSignature`,
  `ErrStaleSignature`, `ErrBadSignature`. `Event{ID (event_id), Type (event_type), OccurredAt, Data}`,
  `ParseEvent(body)` (id, type, time and data required); the typed decoders `Event.Transaction()`,
  `Event.Subscription()`, `Event.Adjustment()` (`TransactionData`, `SubscriptionData`, `AdjustmentData`, spec §5.6's
  fields); `CustomData.String(key)`; `Totals.TotalMinor()`.
- **Layer:** 5 (inside billing). **May import:** the standard library only.
- **Tests:** `webhook_test.go` (`TestVerify{Good,BadSig,Stale,Malformed,RotatedSecondH1}`, the decoders on each
  handled type), `client_test.go` (httptest: every call's method, path and body, the events' cursor, the error's
  text); real-shaped fixtures with `{{PLACEHOLDER}}`s in `testdata/` (obviously fake ids and secrets), shared with
  the billing and billingapi integration tests.
