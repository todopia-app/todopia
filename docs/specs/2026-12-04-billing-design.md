# Billing — the 14-day trial, Paddle checkout, the read-only expired state and the trial e-mails

Status: draft for the owner's review (2026-12-04). Brainstorm with the owner, in Russian, 2026-12-04. Implements the
growth strategy's week-1 critical path item 1 ([growth strategy](2026-12-04-growth-strategy-design.md) §5.1, §5.3,
§5.4, §5.6, §8) and the launch plan's Track C ([launch plan](2026-12-01-launch-plan-design.md) §4.2, §5.3), whose
"Pro gating of features" is superseded: the cloud has no free plan any more, so nothing is gated per feature.
Decision record: [ADR 0064](../adr/0064-access-and-billing.md).

## 1. Intent and the why

No launch wave may run before the live site can take money. So the cloud becomes a **14-day trial without a card, then
Pro ($5.99 a month / $48 a year) or the Founding Lifetime** (the ladder, $49 + $10 every 25 sales, capped at $149,
500 seats). Self-hosting stays free. When a trial ends **nothing is deleted**: the data stays readable and exportable
on the device and on the server; editing and sync of edits pause until the user pays.

todopia is local-first: the UI writes the store and the sync engine sends mutations later, possibly days later from
an offline device. Today a server reject rolls the client's edit back. Enforcing the end of a trial with a plain
reject would silently undo edits a user made offline, which breaks the product's first rule (never lose a user's
data). Getting this right for offline clients is the main design problem of this spec.

## 2. Goals, non-goals, anti-goals

**Goals**

- A new cloud account gets 14 days of everything, with no card. Soft-launch accounts get their 14 days from the day
  billing ships.
- Buying Pro (monthly, yearly) or Lifetime through Paddle works from the landing ("Get Pro", the Lifetime button),
  from an in-app paywall and from Settings; the plan reaches web and Android by sync within seconds of the webhook.
- The server is the authority on access, and the Lifetime price is the server's.
- An expired account reads, searches and exports everything on every device and from a fresh sign-in; it cannot
  change data; an edit already queued on a device is kept, never dropped, and syncs after payment.
- The trial converts on mail: "ends in 3 days" (with the Lifetime offer), "trial ended — your data is safe", an
  activation series (day 1, day 3) for sign-ups who never placed a task, and a personal plain-text e-mail from
  "Dima from todopia" 30 minutes after sign-up. Sign-up codes always go out first.
- "How did you hear about us?" is an optional line at sign-up, stored with the account.
- New prices ($48 / $5.99) and the new pitch (Pro = cloud convenience) ship in one release: Paddle catalog, landing
  with its JSON-LD, server.
- Self-host (no Paddle keys) has no trial, no paywall, no checkout: every account unrestricted.

**Non-goals**

- iOS (unreleased; follow-up §12). Purchases inside the Android app (Android sells nothing: launch plan §5.3).
- Per-feature Pro gating (no free plan exists, so there is nothing to gate).
- Analytics (the funnel session builds Umami; billing only calls its recorder, §8.4).
- Affiliates and discount codes (strategy §5.5: Paddle discount codes, by hand, later).
- Taxes and invoices: Paddle is the merchant of record.

**Anti-goals (a failure even if it technically works)**

- A user's edit lost because their trial ended, while offline or online.
- A buyer who paid and stays locked, or a Lifetime lost to a billing bug.
- A client that can be patched (devtools, a modified APK) to write without paying.
- A self-hosted server that shows a trial or a paywall; a production server that silently becomes free because a key
  went missing.
- Anything deleted because a trial ended: not data, not trash, not attachments.
- A sign-up code not sent because lifecycle mail used the day's quota.
- A price on the page different from the price at checkout.

## 3. Constraints

- **Paddle Billing** (live account verified, site approved for checkout and Apple Pay, payouts set). The catalog's
  ids reach the server as `TP_PADDLE_PRICE_MONTHLY`, `TP_PADDLE_PRICE_YEARLY` and `TP_PADDLE_LIFETIME_PRODUCT`; the
  server sells the Lifetime only with its own non-catalog prices (the ladder). The catalog key is
  never put on the server; the server gets its own key with only the permissions it uses. A sandbox account is for development.
- **Google Play:** the Android app shows no purchase button and no link or directions to an outside checkout.
- **Sync protocol:** old clients exist (web tabs left open; Android installs at protocol 7). A reject code an old
  client does not know is a rollback there. Adding an entity kind changes the client's snapshot shape and makes new
  clients re-bootstrap once; old clients skip changes of kinds they do not know (ADR 0045 §6).
- **Mail:** Resend free (100 a day) until SES is live; the existing `platform/mail` `Sender` (Resend, SES). Sign-up,
  reset and deletion codes come first.
- **Layering:** a new server block sits at layer 5 (beside `notify`, `imports`, `calendars`) and writes synced rows
  only through the engine's system apply (ADR 0045's seam); `sync` (layer 4) cannot import it.
- **Budgets:** the web shell is at 194.x of 194.5 KB gz (ADR 0061). The paywall, checkout, export and plan settings
  live in lazy chunks; the shell gets only the access signal and a small banner.
- **Calendar:** soft launch since 2026-12-01; billing in production by 2026-12-10, with the owner's yes to deploy.

## 4. Approaches

### 4.1 How the end of a trial is enforced (the main question)

| Approach | What it is | Verdict |
|---|---|---|
| **A. Server gate + client hold (picked)** | Access is a server-written synced row. The server refuses data mutations of an account without access with a new code, `PAYMENT_REQUIRED`; new clients keep such a mutation queued (held, not rolled back) and refuse new edits up front by the device clock; old clients are told to upgrade instead of receiving the code. Reads, pulls and snapshots are never gated. | Lossless offline, not patchable (the server decides), reading works everywhere. Costs a proto change (a kind, a code), a hold path in two sync engines, protocol 9. |
| B. Client-only gate | The apps lock themselves; the server accepts everything. | Bypassed in a minute with devtools; the cloud would be free for anyone who looks. Rejected. |
| C. Server-only gate with the existing reject | The server rejects; clients roll back. | Offline edits vanish on reconnect: the anti-goal itself. Rejected. |
| D. Cut sync off when expired | The server refuses the connection of an expired account. | A new device or browser cannot even read; "readable on the server" fails; a paid user's held edits have no path. Rejected. |

The owner agreed (2026-12-04) and decided that **push reminders and Google Calendar sync pause** with editing
(Android's local reminders too, so every device behaves the same).

### 4.2 Where the price comes from at checkout

| Approach | Verdict |
|---|---|
| **Server-created transaction (picked):** the app asks the server for a checkout; the server creates a Paddle transaction with the catalog price (Pro) or a non-catalog price at the ladder's current tier (Lifetime) and `custom_data` naming the account; Paddle.js opens it by `transactionId`. | The browser never chooses a price or the account the purchase lands on; one catalog product serves every ladder tier. |
| Client-side `Paddle.Checkout.open({items})` with catalog price ids and `customData` | The page could be edited to buy the $49 tier forever or to credit another account. Rejected. |
| Eleven catalog prices, one per tier, archived as tiers sell out | Works, but needs the owner in the dashboard at every tier and still trusts the browser. Rejected. |

### 4.3 How the client learns its access

| Approach | Verdict |
|---|---|
| **A new server-owned entity kind `entitlement` (picked)** | Follows ADR 0045's read-only kinds: in the snapshot and in deltas, kept offline, one row per account. Clean ownership: no client can write it. |
| Fields on `UserSettings` | Fewer client changes, but `UserSettings` is client-writable, and "settings mutations stay allowed when expired" (§5.3) would need per-field exceptions. Rejected. |
| An HTTP `GET /api/billing/me` | Not available offline; a second source of truth beside the store. Rejected (the plan screen may still fetch details such as the portal link). |

## 5. The design

### 5.1 The access model

One pure function, `billing/access.Compute`, server-side, from the account's billing facts:

- `trial_ends_at` (set once: sign-up + 14 days; for accounts existing when billing ships, first billing-on start +
  14 days);
- `lifetime` (a paid, unrefunded Lifetime purchase, or a comp granted by `worker billing-grant`);
- the account's subscriptions (status, current period end, scheduled cancel).

Result (the `entitlement` row):

| `plan` | When | `access_until` | `renews` |
|---|---|---|---|
| `UNLIMITED` | billing off (self-host) | none (forever) | — |
| `LIFETIME` | a lifetime purchase or comp | none | — |
| `PRO_YEARLY` / `PRO_MONTHLY` | a subscription `active`, `trialing` or `past_due` | the current period's end (+ 3 days of grace while `past_due`, so a failed card is not a lock-out at the renewal hour) | true unless a cancel is scheduled |
| `PRO_*` | a subscription `canceled` | the cancel's effective time (normally the paid period's end) | false |
| `TRIAL` | none of the above | `trial_ends_at` | false |

The highest access wins (a lifetime beats a subscription; a subscription that outlasts the trial beats it). A
`payment_failed` flag marks `past_due` so the client can say "update your card" (the portal link). **Expired is
derived, never stored:** `access_until` in the past. No job flips accounts at the hour a trial ends; the server
compares with its clock on every write, a client with its own clock for the UI.

### 5.2 The `entitlement` entity (proto, protocol 9)

```proto
// ENTITY_KIND_ENTITLEMENT = 10: one row per account, written only by the server (ADR 0064).
message Entitlement {
  string id = 1;              // the user id
  string workspace_id = 2;    // the account's personal workspace
  string user_id = 3;
  Plan plan = 4;
  google.protobuf.Timestamp access_until = 5;  // unset = no end (LIFETIME, UNLIMITED)
  bool renews = 6;
  bool payment_failed = 7;
  google.protobuf.Timestamp trial_ends_at = 8;
  google.protobuf.Timestamp updated_at = 9;
}
enum Plan { PLAN_UNSPECIFIED = 0; PLAN_TRIAL = 1; PLAN_PRO_MONTHLY = 2; PLAN_PRO_YEARLY = 3; PLAN_LIFETIME = 4; PLAN_UNLIMITED = 5; }
enum RejectCode { ...; REJECT_CODE_PAYMENT_REQUIRED = 10; }
```

- Written through `Engine.ApplySystemFn` (change-logged, delivered as deltas). Every client mutation of the kind is
  refused (`FORBIDDEN`).
- Created with the workspace: `cmd/server` wires identity's `CreateWorkspace` hook to the engine's
  `CreatePersonalWorkspaceTx` followed by billing's `StartTx` (the row in the same transaction, so the first
  snapshot has it).
- Existing accounts: on start, billing's reconcile creates the missing rows (billing on: `TRIAL` until now + 14 days;
  off: `UNLIMITED`) and, with billing off, turns any other row into `UNLIMITED`. Adding the kind changes the clients'
  snapshot shape, so every new client re-bootstraps once and receives its row.
- **A client reads a missing row or `PLAN_UNSPECIFIED` as "can edit".** The server is the guard; a client bug or a
  pre-billing cache never locks anyone out on its own.

### 5.3 What the server enforces

**Writes through sync.** The engine's apply reads the workspace's entitlement once per push (one primary-key lookup
inside the transaction that already locks the workspace row). With no access:

- `user_settings` mutations are applied as usual (display preferences are not data; a theme change must not open a
  paywall);
- every other mutation gets `REJECT_CODE_PAYMENT_REQUIRED`, nothing written, nothing logged;
- the connection's protocol matters: a client below protocol 9 does not know the code and would roll back, so the
  sync API answers its push with `UpgradeRequired{min: 9}` (WebSocket) or 426 (HTTP fallback) instead of a push
  result. Its outbox stays intact (both engines halt and keep it on upgrade-required). A web tab already open on
  the deployed build has no handler for it today (`onUpgradeRequired` is not wired in `model/account.svelte.ts`), so
  it goes quietly offline and keeps queueing edits locally; they are held, not lost, once the tab reloads. This
  release wires `onUpgradeRequired` on the web to a notice ("todopia was updated — reload to continue", reload on
  click, automatic when the tab is hidden), so every later bump reaches open tabs. An old Android build waits for the
  store update. Accounts with access are unaffected: old clients keep syncing.

**Writes through HTTP** answer `402 {"error":"payment_required"}` with no access: an import (preview is allowed, the
import and its undo are not), an attachment upload's presign, a calendar connect. Account deletion, sign-out,
password change, push subscription and every read (archive pages, attachment and preview GETs, covers, weather,
export) stay open.

**Background work pauses for an account without access:**

- reminders: the loop skips due reminders of such workspaces (marked skipped, so they do not fire late after
  payment; future ones fire normally once access returns);
- Google Calendar: the job loop takes no job for such accounts; it resumes on payment (an expired sync token falls
  back to a full sync, as today);
- `trash-purge` and the 30-day unreferenced-attachment purge skip such workspaces: a user who cannot restore must
  not lose the trash to the clock ("nothing is deleted");
- storage quota: 1 GB during the trial, 10 GB with Pro or Lifetime (the landing's number). `worker storage-quota`
  overrides stay above both.

### 5.4 What the clients do

**The access signal** (web `lib/sync` derived signal; Android `:sync`): `{ plan, accessUntil, renews, paymentFailed,
canEdit }`, where `canEdit = row missing || plan unspecified || accessUntil unset || now < accessUntil`, re-evaluated
by a timer at `accessUntil` (no reload needed at the trial's last second).

**Commands refuse up front.** The command runner (web `commands/runner`, Android's port) refuses any command whose
result holds a mutation of a kind other than `user_settings` while `!canEdit`: nothing applied, no undo entry, the
outcome `"paywall"`, and the paywall opens (web; Android shows its notice). One check in the runner covers every
command, shortcut, menu, gesture and palette entry. Entry points that would open an input check `canEdit` first, so
nobody types into a dead end (anti-goal: never lose a capture): new task (`c`, "+ Add task", drawing on the
calendar, drafts), the editors (title, description, subtasks become read-only; TipTap `editable: false`), calendar
gestures (no ghost starts), drops. Clicks that open, select, search, scroll, the palette and the settings work.

**Held mutations (the engine).** On a `PAYMENT_REQUIRED` result the engine does **not** roll the mutation back: it
stays in the outbox (persisted, in order) and in the overlay, marked held. The pump skips held entries (only
`user_settings` mutations can pass, and none depends on a data mutation). When the entitlement row changes so that
`canEdit` is true, held marks are cleared and the outbox is sent in order. A new link resends held entries once (a
stale row could say "can edit"; the server decides again). The engine exposes `held` (a count) for the banner.

**The expired screen (web).**

- A banner at the top of the main view: "Your trial has ended. Your data is safe — everything stays readable and
  exportable. Choose a plan to keep editing." [Choose a plan] [Export]. With held edits: "N changes on this device
  are waiting and will sync when you subscribe."
- During the trial a quiet chip in the top bar ("Trial · 9 days"), accented in the last 3 days, opening the paywall.
  None with Pro, Lifetime or `UNLIMITED`. `payment_failed`: the chip reads "Update payment" and opens the portal.
- The paywall (a lazy dialog): the Founding Lifetime first (the ladder's current price, seats left, "the price goes
  up $10 every 25 sales", the 30-day money-back line), then Pro yearly ($48, "$4 a month") and monthly ($5.99), the
  convenience list (sync everywhere, Android and iOS apps, push reminders, Google Calendar, covers, backups), and
  "Export my data" while expired.
- Settings → **Plan** (a lazy section): the plan, its date (trial end, renewal or access end, "Lifetime — thank
  you"), [Choose a plan] / [Manage subscription] (the Paddle customer portal) / [Export data].
- Commands (invariant 2): `billing.open` "Choose a plan…", `billing.manage` "Manage subscription", `data.export`
  "Export data", in `⌘K`; billing commands are hidden with billing off (`UNLIMITED`).

**Export (web, every account, any time).** `data.export` writes `todopia-export-YYYY-MM-DD.json`: every list, task
(with the device archive's old done tasks fetched page by page from `/sync/archive`), tag, link, setting and
attachment's metadata (name, type, size, id), schema-versioned. It reads the store and the archive, so it works
offline for what the device holds and from any fresh sign-in for everything. Attachment bytes stay downloadable one
by one from the editor (a zip of originals is a follow-up if users ask).

**Android.** It ports the kind (Wire), the access signal, the runner's refusal, the held outbox (test-for-test with
the web's engine tests) and protocol 9. Expired, it shows a notice in place of the input it refused and a strip at
the top: "Your trial has ended. Your data is safe and stays readable here. Editing is paused on this account." No
purchase button, no link, no directions to a checkout (Play). Local reminders are not scheduled while `!canEdit` and
are rescheduled when access returns. Lock-screen capture and the Quick add widget keep working as they are: the
capture window only appends to `CaptureQueue` (it never sees the store), and the queue's drain refuses while
`!canEdit` and leaves the captures queued, so nothing typed is lost; the app shows "N captures are saved on this phone
and will be added when editing resumes". Sign-out with captures still queued asks first (today `AppGraph` clears the
queue on sign-out).

### 5.5 Checkout

> **Amended 2026-12-21** by [pay once](2026-12-21-pay-once-pricing-design.md) (ADR 0088): no subscription is sold any more; a $29 one-time year pass and the Lifetime ladder replace Pro monthly and yearly. Existing subscriptions keep renewing.

**Flows**

- Landing "Get Pro" → `/app/signup?plan=pro-yearly` (or `pro-monthly`), the Lifetime button →
  `/app/signup?plan=lifetime`. A signed-in visitor lands in the app with the paywall's checkout for that plan open;
  a new visitor signs up (the plan survives sign-up and OAuth through the URL and the OAuth state) and the checkout
  opens after the first load. Their trial starts anyway; buying ends it.
- In the app: the paywall, the trial chip, Settings → Plan, `⌘K`.

**Server** (`api/billingapi` over the `billing` block):

- `GET /api/billing/offer` (public): `{ lifetime: {open, price, next, left, founders}, pro: {monthly: 5.99, yearly:
  48}, currency }`, from the server's ladder (Go port of `founding-ladder.ts`, bound by
  `proto/testdata/founding-ladder`) and its config. Cached 60 s. The landing fills its founding block from it
  (replacing the launch state), and so does the paywall.
- `POST /api/billing/checkout {product}` (session): refuses a lifetime account; refuses a second subscription
  (`409`, the paywall offers the portal instead); otherwise creates a Paddle transaction: Pro with the catalog price
  id, Lifetime with a non-catalog price on the Lifetime product at the ladder's current price; `custom_data:
  {user_id, product}`; the account's Paddle customer when known, else the e-mail prefilled. Returns
  `{transaction_id, client_token, environment}`. Calls the funnel's `Checkout` (§8.4). A Lifetime transaction is
  recorded (`billing_lifetime_checkout`: id, account, amount, time); only a recorded one, for its account, grants the
  Lifetime — any other Lifetime-product transaction (Paddle.js opened by hand on a catalog price with the public
  client token) is stored, acknowledged, logged at Error and grants nothing.
- `POST /api/billing/portal` (session): a Paddle customer-portal session for the account's customer; returns its URL
  (cancel, payment method, invoices).
- `POST /api/billing/switch {product}` (session): moves a running subscription between monthly and yearly by
  updating its item (Paddle subscription update, prorated immediately), since the portal has no plan change; the
  paywall shows "Switch to yearly — $48" to a monthly subscriber. A subscription whose cancel is scheduled may be
  replaced by a new checkout (no 409).
- Lifetime price at the boundary: the price is fixed when the transaction is created; two buyers of the last seat of a
  tier both pay the old price. Accepted (honest in the buyer's favour); the count is completed purchases.

**Tax and currency:** USD only. Prices follow the catalog's tax mode, `location` (inclusive where the law expects it,
such as the EU and UK; sales tax added at checkout in the US and Canada); the server's non-catalog Lifetime price uses
the account setting too. The landing and the paywall add one small line: "Prices in USD. Sales tax is added at
checkout where it applies."

**Web:** Paddle.js v2 is loaded lazily from `cdn.paddle.com` when a checkout opens (CSP for `/app`: `script-src`,
`frame-src` and `connect-src` for Paddle's checkout hosts, sandbox hosts on dev stands only). On `checkout.completed`
the dialog shows "Thank you — activating…" until the entitlement delta arrives (typically seconds); after 60 s
"Payment received — your plan will appear in a minute. You can close this."

**Buying Lifetime with a running subscription** schedules the subscription's cancel at its period end through
Paddle's API (no double charge; the remaining paid days are not refunded automatically — the 30-day refund policy
covers anyone who asks).

### 5.6 Webhooks

- `POST /api/billing/paddle/webhook`: the raw body is verified against `Paddle-Signature` (`ts=…;h1=…`, HMAC-SHA256
  of `ts:body` with the notification secret, timestamp within 5 minutes, constant-time compare); otherwise `401`.
- **Idempotent:** the event is inserted into `billing_event` by its `event_id` (unique); a duplicate is acknowledged
  with `200` and nothing else. Processing runs in the same database transaction as the insert; on error the
  transaction rolls back and `500` makes Paddle retry.
- **Ordering:** a subscription row keeps the `occurred_at` of the event that last wrote it; an older event does not
  overwrite it.
- **Events:** `transaction.completed` (records a purchase: Lifetime grants lifetime, a subscription's first payment
  or renewal is recorded for the funnel); `subscription.created / activated / updated / past_due / paused / resumed
  / canceled` (upsert the subscription row from the payload); `adjustment.created / updated` with action `refund`
  or `chargeback` and status `approved` (a Lifetime purchase fully refunded or charged back is revoked, the seat
  returns to the ladder; a subscription's access follows its own status events). Everything else is stored and
  ignored.
- The account is found by `custom_data.user_id` (set by our checkout), else by the stored Paddle customer id; an
  event for no known account is stored, logged as an error and acknowledged.
- After the facts change, `access.Compute` runs and, if the row differs, the new `entitlement` is written through
  `ApplySystemFn` (one change, delivered to every device), after the billing transaction commits.
- **Missed webhooks:** `worker billing-events [--since]` pages Paddle's events API and feeds each event through the
  same processing (idempotent by `event_id`). It is how a dev stand without a public URL receives sandbox events, and
  a safety net in production (run by hand, or by a timer if a miss is ever seen).

### 5.7 Prices and the landing

> **Amended 2026-12-21** by [pay once](2026-12-21-pay-once-pricing-design.md) (ADR 0088): no subscription is sold any more; a $29 one-time year pass and the Lifetime ladder replace Pro monthly and yearly. Existing subscriptions keep renewing.

- Pro **$48 a year ($4 a month) / $5.99 a month**; Lifetime ladder unchanged. The server's prices are config
  (`TP_PADDLE_PRICE_MONTHLY`, `TP_PADDLE_PRICE_YEARLY`, the Lifetime product id) and its display numbers; the
  owner creates the two new catalog prices and archives the old ones, and archives every catalog price on the
  Lifetime product (exact steps in the plan).
- The landing: "Free forever" and "The free plan never loses a feature. Pro only adds." go. The hero promise reads
  "Free for 14 days, no card." The pricing section keeps the Founding Lifetime first; the row under it becomes the
  trial ("14 days free, no card — everything included") and Pro ($48 a year, or $5.99 monthly). Pro's list is cloud
  convenience: sync on every device, the Android and iOS apps, push reminders, Google Calendar, photo covers,
  backups, 10 GB for files. Not themes. The FAQ's free-plan answers become "Is there a free plan?" (the cloud is a
  14-day trial without a card; nothing is deleted when it ends) and "What happens when the trial ends?" (readable
  and exportable, editing pauses). The JSON-LD `Offer`s follow (Pro yearly 48, monthly 5.99, Lifetime
  `AggregateOffer` 49–149, no free offer). "The maths" uses $240 for five years of Pro yearly. The founding CTA reads
  "Get lifetime — $49" (the price filled from `/api/billing/offer`). Self-host is not mentioned until the
  open-source release ships its page.
- **Amended 2026-12-09 (owner; wave 1 sells Lifetime Pro first):** the convenience list (here, the landing, the
  paywall) ticks only what ships: nightly backups (kept 30 days) stand for "backups", and the Android and iOS apps
  are listed as coming, included when they ship (Android in closed testing, public in late December; iOS after
  Android). The hero's pill names the offer ("Lifetime Pro $49 · 25 left · then $59"), and the trial notices (§5.8)
  call it Lifetime Pro with the seats left at its price and the next price.

### 5.8 E-mails

> **Amended 2026-12-21** by [pay once](2026-12-21-pay-once-pricing-design.md) (ADR 0088): no subscription is sold any more; a $29 one-time year pass and the Lifetime ladder replace Pro monthly and yearly. Existing subscriptions keep renewing.

**Kinds** (one row per account and kind in `lifecycle_mail`, so each goes at most once):

| Kind | Due | Sent only if | From |
|---|---|---|---|
| `personal_hello` | sign-up + 30 min | the account was created after billing shipped | "Dima from todopia" |
| `activation_day1` | sign-up + 24 h | never activated (no scheduled task, no import) and no paid plan | "Dima from todopia" |
| `activation_day3` | sign-up + 72 h | same | "Dima from todopia" |
| `quiet_day3` / `quiet_day6` / `quiet_day9` | sign-up + 3 / 6 / 9 days | activated, still `TRIAL`, not opened for ≥ 48 h, no other nudge in 48 h (spec `2026-12-11-retention-email-design.md` Part 1) | "Dima from todopia" |
| `trial_ending` | `trial_ends_at` − 3 days | still `TRIAL` | "Dima from todopia" |
| `trial_ended` | `trial_ends_at` | still `TRIAL` (expired) | "Dima from todopia" |

- All plain text, short, from the owner's voice, `From: Dima from todopia <…>` (the owner's own address, `TP_MAIL_PERSONAL_FROM`), `Reply-To:
  hello@todopia.app`. Never noreply. The personal one is the strategy's text: "Hi, I'm Dima, I made todopia. Can I
  help you get started?", then the honesty line: the mail is automated, a reply reaches him (retention spec Part 1).
  The quiet nudges are one idea each, their app link tagged `?utm_source=email&utm_medium=nudge&utm_campaign=<kind>`. `trial_ending` carries the Lifetime offer at its current price; `trial_ended` says the data
  is safe, readable and exportable, and how to keep editing.
- "Activated" follows the funnel's definition (the first task given a schedule, or a TickTick import that created
  rows): billing reads the funnel's `app_user.activated_at` (set once, never cleared).
- A job loop in `cmd/server` wakes every minute, finds due mail with one query, claims one send per row and sends.
  The claim (`INSERT … ON CONFLICT`, a retry by the attempt count it saw) holds the row for a 2-minute lease
  (`lifecycle_mail.claimed_until`, migration 00042), as the reminder loop's: no other pass — a second server, or a
  pass while another's send is in flight — sends it meanwhile, and a crash between the send and its mark is
  retried after the lease. Every send carries Resend's `Idempotency-Key: lifecycle/<user>/<kind>`, so a retry after
  a lost answer is not a second mail (SES ignores it). A failed send is retried after its lease, up to 3 attempts.
  "Day 1" is dropped once "day 3" is due, so the two never go back to back after an outage. A mail more than 2 days late is dropped (a "day 1" mail on day 4 is noise); a trial mail whose condition
  no longer holds is dropped.
- **Capacity:** `TP_MAIL_LIFECYCLE_DAILY_CAP` (UTC day; default 60, leaving 40 of Resend's 100 for codes; 0 = no cap
  once SES sends). Over the cap: `personal_hello` is skipped for good (strategy §5.6), the others wait for the next
  day. Codes never count against the cap and are never delayed by it.
- **Opting out:** activation, quiet and personal mail end with one line and a signed link (also as `List-Unsubscribe` with
  `List-Unsubscribe-Post: List-Unsubscribe=One-Click`): an HMAC-SHA256 of the user id under
  `TP_MAIL_UNSUBSCRIBE_KEY`, compared in constant time. Opening the link (GET, HEAD) changes nothing, because
  corporate link scanners fetch mail links: it shows a confirm button. Only a POST (the button, or a mail client's
  RFC 8058 one-click) sets `app_user.lifecycle_mail_off`. The two trial notices are about the account and are
  always sent.

### 5.9 "How did you hear about us?"

One optional line on the sign-up screen above both the e-mail form and the provider buttons ("How did you hear
about todopia? (optional)"), up to 200 characters, trimmed; sent with the e-mail sign-up and carried through the
OAuth start into its state; stored once in `app_user.signup_source` (nullable) when the account is created. Read by
the funnel's weekly report.

**2026-12-22:** the web's sign-up no longer asks it (ADR 0092: the form is the shortest way in). The server still accepts
a `source`.

### 5.10 Billing off (self-host)

Billing is on only when `TP_PADDLE_API_KEY`, `TP_PADDLE_WEBHOOK_SECRET` and `TP_PADDLE_CLIENT_TOKEN` are all set;
none set means off; some set is a startup error. Off: every entitlement is `UNLIMITED`, `/api/billing/*` answers
404, no lifecycle mail is sent (the trial notices have no trial; the personal and activation mail go only to
sign-ups with a `billing_account`, which billing off does not make, so they stay off even with
`TP_MAIL_PERSONAL_FROM` set; the opt-out link of mail already sent still answers), the clients show no chip, banner, paywall or billing command. **Production must not
silently run free:** `TP_ENV=prod` refuses to start with billing off unless `TP_BILLING=off` is set
explicitly (the self-host compose sets it), and `deploy/release.sh`'s health check asserts `GET /api/billing/offer`
answers on todopia.app.

### 5.11 Data model (migrations 00041+; 00040 is the funnel's — whichever branch merges second renumbers its files)

- `entitlement` (the synced kind's table: id = user id, workspace_id, user_id, plan, access_until, renews,
  payment_failed, trial_ends_at, created_at, updated_at).
- `billing_account` (user_id PK, trial_ends_at, comp_lifetime, paddle_customer_id unique).
- `billing_subscription` (paddle_subscription_id PK, user_id, product, status, period_ends_at, cancel_at,
  scheduled_cancel, last_event_at).
- `billing_purchase` (paddle_transaction_id PK, user_id, product, amount_minor, currency, origin, status
  `paid | refunded`, created_at): the ladder's count is the paid Lifetime rows.
- `billing_event` (event_id PK, type, occurred_at, received_at, payload jsonb, processed_at, error).
- `lifecycle_mail` (user_id, kind, PK both; status, attempts, due_at, sent_at; claimed_until, the claim's lease, migration 00042).
- `billing_lifetime_checkout` (paddle_transaction_id PK, user_id `ON DELETE SET NULL`, amount_minor, created_at;
  00042): the Lifetime transactions Checkout opened; only these grant the Lifetime.
- `billing_cancel_outbox` (paddle_subscription_id PK, attempts, not_before, created_at; 00042, no FK): an account
  deletion enqueues its billed subscriptions in its transaction; billing cancels them at Paddle at once (effective
  immediately) after the commit, dropping Paddle's 4xx refusals (logged at Error) and retrying transient failures with
  a capped backoff. A Lifetime needs nothing.
- `app_user.signup_source text`, `app_user.lifecycle_mail_off boolean not null default false`.

### 5.12 Configuration and secrets

`TP_PADDLE_ENV` (`sandbox | production`), `TP_PADDLE_API_KEY` (server key: Transactions read+write, Customers read+write, Customer portal sessions write, Subscriptions read+write, Events read, Prices read, Products read;
rotatable, long expiry with a
renewal reminder), `TP_PADDLE_WEBHOOK_SECRET`, `TP_PADDLE_CLIENT_TOKEN`, `TP_PADDLE_PRICE_MONTHLY`,
`TP_PADDLE_PRICE_YEARLY`, `TP_PADDLE_LIFETIME_PRODUCT`, `TP_TRIAL_DAYS` (14), `TP_MAIL_PERSONAL_FROM`,
`TP_MAIL_REPLY_TO`, `TP_MAIL_LIFECYCLE_DAILY_CAP`, `TP_MAIL_UNSUBSCRIBE_KEY` (the opt-out links' HMAC key: at least
32 random bytes in base64, `openssl rand -base64 32`; required with `TP_MAIL_PERSONAL_FROM`; rotating it voids the
links already sent). In `.env` (sandbox) and `/etc/todopia/prod.env` (live), listed in
`deploy/prod.env.example`.

## 6. Tests (AGENTS.md: every piece, with a failing test first for each rule)

- Unit: `access.Compute` (each row of §5.1, the grace, max of several), the ladder's Go port on the shared corpus,
  webhook signature verification (good, bad, stale, malformed), event parsing for each handled type, the mail
  schedule's due / drop / cap rules, the client access signal and timer, the runner's refusal, the export's shape.
- Integration (server + Postgres): the push gate (data refused, settings applied, protocol-8 connection gets
  upgrade-required, access restored accepts the held mutations), the HTTP 402s, webhook idempotency (a duplicate
  event, an out-of-order subscription event), a Lifetime purchase then refund, reconcile on start (on and off), the
  paused loops (reminders, calendars, purges), the mail loop with a fake sender.
- Client sync: held mutations survive a reload and sync after access returns (web engine tests, ported
  test-for-test to Android's), `make test-android-sync` against the real server.
- e2e (web): a trial account edits; an expired account reads, opens a task read-only, exports, sees the banner, is
  refused at `c` with the paywall; checkout opens a (faked) Paddle overlay and the plan arrives by a simulated
  webhook; the landing's prices, JSON-LD and founding block from `/api/billing/offer`; the sign-up's source line.
- Android: JVM tests of the access signal, runner refusal and held outbox; the device smoke suite gains an expired
  account scenario.
- End to end on a dev stand with Paddle sandbox (Pro monthly, yearly, Lifetime, a refund) and then in production on
  the owner's yes (a real purchase by the owner, refunded from the dashboard).

## 7. Rollout

1. Owner: Paddle sandbox account and its catalog (same products, the new prices), a sandbox server key, client
   token and notification destination; the live catalog's two new prices; the live server key, client token and
   notification destination (exact steps in the plan).
2. Dev stand: everything on sandbox, events through `worker billing-events`; Android against the stand.
3. On the owner's yes: production deploy with live keys. The start reconciles every soft-launch account to a 14-day
   trial from that day. The owner buys and refunds on the live site; the plan reaches web and Android.
4. The owner's own account gets a comp lifetime by `worker billing-grant --email … --lifetime`, after the end-to-end
   test (or a second account is used for the test).

## 8. Decided

1. The cloud is a 14-day trial without a card, then Pro or Lifetime; self-host is free (owner, 2026-12-04).
2. Expired: nothing deleted, read and export only, editing and sync of edits pause (owner, 2026-12-04).
3. **Push reminders and Google Calendar sync pause with editing, Android's local reminders too** (owner, 2026-12-04).
4. Pro $48 / $5.99 in one release (owner, 2026-12-04). The funnel's recorder: `Checkout`, `Paid`, `Refunded` on a
   billing-owned interface wired by `cmd/server`, agreed with the funnel session (2026-12-04).
5. Enforcement approach A (§4.1) — the agent's design, presented to the owner 2026-12-04.

## 9. The agent's calls (the owner may overrule any)

- Display preferences (`user_settings`) stay editable while expired.
- A missing or unknown entitlement reads as "can edit" on clients; the server is the only guard.
- Three days of grace after a failed renewal (`past_due`).
- Trash and unreferenced attachments are not purged while an account has no access.
- 1 GB of storage in the trial, 10 GB with a paid plan.
- Buying Lifetime schedules a running subscription's cancel at its period end.
- Activation and personal mail can be unsubscribed; trial notices cannot.
- A late lifecycle mail (more than 2 days) is dropped; `personal_hello` over the cap is skipped.
- The owner's account gets a comp lifetime after the end-to-end test.
- Export is JSON (metadata of attachments, not their bytes).
- USD only, the catalog's `location` tax mode, a "sales tax added at checkout where it applies" line.
- Monthly ↔ yearly switching in-app (`/api/billing/switch`, prorated immediately).
- Old web tabs of expired accounts go offline and hold their edits until reloaded; the web gains an upgrade notice.
- Android capture: accepted and queued while expired, drained after payment; sign-out asks before clearing captures.
- Billing reads the funnel's `activated_at` (both branches are in; an undone import still counts, the funnel's rule).

## 10. Left to the builder

Copy of the banner, paywall and mails within the lines above; the paywall's layout (the landing's founding card is
the reference); the chunk boundaries; the exact Paddle checkout hosts in the CSP (from Paddle's docs at build time);
the query shapes and indexes; the order of work in the plan.

## 11. Open

None of the owner's calls remain open (2026-12-04).

## 12. Follow-ups (not in this branch)

- iOS: port the kind, the access signal, the runner's refusal and the held outbox before the App Store release.
- A zip export with attachment originals, if users ask.
- A periodic `billing-events` timer, if a missed webhook is ever seen.
- When an account changes its e-mail address, update its bound Paddle customer's e-mail (`PATCH /customers/{id}`).
- Cancel stale server-opened Lifetime transactions by TTL (they are recorded in this branch, and only they grant the
  Lifetime); every completed one is honoured meanwhile (opened at an old tier, or before the ladder closed).
- Referral months (strategy §5.5), affiliate codes by hand.
