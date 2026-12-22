# Pay once: a year pass and Lifetime, no subscriptions

- **Status:** draft for the owner's approval (2026-12-21).
- **Amends:** the billing spec (`2026-12-04-billing-design.md` §5.5 checkout, §5.7 the landing, §5.8 the mail), the
  landing's pricing (`web/src/landing/AGENTS.md` → Pricing). Keeps ADR 0064's mechanics (the server-owned
  `entitlement`, held mutations, read-only without access) unchanged. A new ADR (0088, "Pay once") records the
  decision.

## 1. Why

90% of buyers are ordinary people, not businesses: cold visitors from search and AI answers ("TickTick
alternative"), warmer ones from ads and the owner's videos. Today's pricing block reads like B2B: a seven-tier price
chart, a bar of 25 seats, the next price, "The maths" against competitors, a refund box, then a trial and two Pro
subscriptions under it — four ways to pay and a chart. Nobody understands it in a second.

The owner's reference (Marc Lou's indiepa.ge pricing): a list of what you get, two cards, both "One-time payment. No
subscription", one button each. Understood at a glance.

Decision (owner, 2026-12-21): **14 days free without a card, then pay once: one year for $29 or Lifetime (the ladder,
from $49). No subscriptions are sold any more.**

Why this sells to ordinary people:
- A cold visitor buys nothing on the landing; they need "starting costs nothing and risks nothing" and one number for
  later. They decide inside the app around day 10–14 of the trial.
- A warm visitor (videos) trusts the owner and converts on a simple, generous one-time offer: Lifetime.
- "No subscription, ever" is a hook in itself and matches todopia's subscription-fatigue position.
- The trial already plays the part a monthly plan plays ("try it for a little money").
- One-time cash now matters more than slow monthly revenue (runway); Paddle's fee (5% + $0.50) takes ~13% of $5.99.
- $29 a year is under TickTick Premium; Lifetime at $49 is 1.7× the year (Marc: 1.8×), so most buyers pick Lifetime
  and the hesitant one has a cheap door.

## 2. Goals, non-goals, anti-goals

**Goals**
- The landing's pricing understood in one second: two cards, both one-time.
- One-time purchases only: a year pass ($29) and Lifetime (the existing ladder).
- The paywall, Settings → Plan, the commands, the mail, the compare pages and the structured data tell the same story.

**Non-goals**
- Changing the trial (14 days, no card), the Lifetime ladder ($49, +$10 every 25 sales, cap $149, 500 founders) or
  what is included.
- Regional prices, coupons, teams, in-app purchases on the phones (the phones keep sending buyers to the web).
- Migrating existing subscribers: their subscriptions renew until they cancel.

**Anti-goals** (a failure even if it works)
- Anything that renews or charges by itself.
- A made-up crossed-out "was" price (the reference has one; we do not invent anchors).
- Losing a paid day: a year bought while access still runs starts when that access ends.
- Locking or deleting data when a pass ends: it ends exactly like a trial (readable, exportable, edits held).

## 3. Approaches (how the year pass is bought)

- **A. A one-time purchase, as Lifetime is (chosen by the owner).** A Paddle one-time catalog price of $29 on a new
  product; the server opens the transaction, `transaction.completed` stores a `billing_purchase`, the access
  computation gives a year from it. Paddle's checkout, receipt and mail say "one-time payment", as we promise.
- **B. A yearly Paddle subscription cancelled right after purchase.** Reuses the subscription path, but Paddle's
  checkout, receipt and mail say "subscription, renews yearly" — the opposite of the promise, at the last step.
  Rejected.
- **C. Reuse `PLAN_PRO_YEARLY` with `renews: false` for the pass.** No proto change, but every client would show the
  pass as a cancelled subscription with a "Resume" button. Rejected: a new plan value.

## 4. The model

| | Price | How | Ends |
|---|---|---|---|
| Trial | free | every new account, no card | 14 days after sign-up |
| Year pass | $29 USD | one-time payment | one calendar year after it starts |
| Lifetime | the ladder's price ($49 now) | one-time payment | never |

Taxes as today: "Prices in USD. Sales tax is added at checkout where it applies." The 30-day refund promise stays and
covers both.

**Rules (the owner's calls, 2026-12-21):**
- **A pass starts at the later of its payment and the end of the access already paid for** (earlier passes, a running
  subscription's paid period). Bought during the trial, it starts at payment (the trial's rest is not added).
- **Passes stack.** Buying another year while one runs adds a year to its end.
- **Lifetime during a pass:** the Lifetime's full current price, no credit for the year's rest. Lifetime wins.
- **A pass ends like a trial:** the account becomes read-only and exportable, edits are held (ADR 0064), the paywall
  offers Lifetime and another year.
- **Existing subscribers** keep their subscription, its Settings (cancel, resume, switch, portal) and their price
  until they cancel. Nobody can buy a new subscription. A subscriber buys a pass after cancelling; the pass starts
  where the paid period ends. (Amended 2026-12-22: nobody was on one, so the web app no longer shows these flows; the
  server keeps them.)

## 5. Server

- **Proto (additive):** `PLAN_YEAR_PASS = 6` in `enum Plan`. The entitlement of a pass: `plan = YEAR_PASS`,
  `access_until` = the stacked end, `renews = false`. A client that does not know the value still gates on
  `access_until` (a missing or unspecified plan reads as access, ADR 0064); its label falls back.
- **Paddle catalog:** a product "todopia Year Pass" with one one-time price $29 USD, quantity 1–1
  (`TP_PADDLE_PRICE_YEAR_PASS`, sandbox and live). Pro's prices are kept for the existing subscriptions'
  renewals and plan switches; no checkout opens on them any more.
- **Checkout** (`billing/checkout.go`): product `year_pass` at the catalog price, `custom_data {user_id, product}`,
  the account's Paddle customer as today. Refused: a Lifetime account (`ErrHasLifetime`); an account whose access
  already runs more than 12 months ahead (`ErrPassAhead`, a guard against paying twice by accident); an account with a
  subscription that renews (`ErrHasSubscription`, as Pro is refused today: the subscriber cancels first, and the pass
  then starts where the cancelled subscription's paid period ends — no double charge, no lost day). `pro_monthly` and
  `pro_yearly` are no longer accepted for a new checkout: refused with `409 plan_retired`, never silently turned into
  the $29 pass (an old cached client that shows "$5.99 / month" must not open a $29 checkout; it shows its generic
  error, and a reload brings the new paywall). The old `?plan=pro-yearly` / `?plan=pro-monthly` sign-up links (old
  pages, mail, bookmarks) open the year pass's checkout from the new client instead.
- **Resume** (Settings → Plan, `Resume`): refused once the account has an unrefunded pass (`ErrHasPass`), so a
  resumed subscription can never bill on top of a paid year. The portal's own resume is the same case as today's
  Lifetime: a paid pass's event cancels a renewing subscription at period end (below).
- **Events** (`billing/events.go`): `transaction.completed` with the year pass's price stores a `billing_purchase`
  of product `year_pass` (by the catalog id alone, as Pro is identified today); a full approved refund or chargeback
  marks it `refunded` and it grants nothing. As a safety net (checkout already refuses a renewing subscriber; a resume
  in Paddle's portal or a race could still meet one), every event of an account with a paid pass schedules a cancel at
  period end of its renewing subscriptions, as a paid Lifetime does today; the pass starts where that paid period
  ends.
- **Access** (`billing/access`, pure): unrefunded passes ordered by payment time; each starts at
  `max(paid_at, end of everything before it)` and ends a calendar year later (`AddDate(1, 0, 0)`, UTC). Priority:
  Lifetime / comp → a renewing subscription → year pass → trial. `access_until` is the last end of the chain.
- **Offer** (`GET /api/billing/offer`): adds `pass: {usd: 29}` (additive). `pro` stays in the body until no shipped
  client reads it, then goes.
- **Funnel:** `Checkout` / `Paid` / `Refunded` with product `year_pass`.

## 6. Mail (`billing/lifecycle`)

- New kinds **`pass_ending`** (the end of access − 7 days) and **`pass_ended`** (the end of access), where the end of
  access is the stacked chain's end (`access_until`), never an inner pass's end: a buyer with a second year queued gets
  no "your year ended". Sent only while the plan is still `YEAR_PASS` at that end (no Lifetime, no later pass), once
  per end of access (keyed on it: a renewed pass moves the end and gets its own pair next year), ignoring the opt-out like the trial notices (they are about the
  account). They offer Lifetime at the ladder's price at send time (as the trial notices do), then "another year for
  $29".
- The trial notices' "then Pro" lines become "or one year for $29". Every text in the owner's voice, through the voice
  kit's lint; the owner approves the copy.

## 7. Clients

- **Web paywall** (`features/billing`): two choices, Lifetime first (price, "N left at this price, then $X"), then
  "1 year — $29, one-time". No subscription choices.
- **Settings → Plan:** a pass shows "Year pass · until 21 Dec 2027", **[Add a year — $29]** and **[Get Lifetime —
  $X]**. A subscriber's view stays as today, with Lifetime offered; once their cancel is
  scheduled, the year pass too.
- **Expired pass:** the banner and the read-only state of an expired trial, worded "Your year ended".
- **Commands (`⌘K`):** "Choose a plan…" (`billing.open`) stays the one entry, its `plan` argument now `lifetime` or
  `year-pass` (there are no per-plan Pro commands today); its keywords gain "year", "pass", "once". The subscription
  management command stays for subscribers.
- **Android:** the plan label for `YEAR_PASS`; the read-only state already follows `access_until`. **iOS:** the
  regenerated enum; it ships later.

## 8. The landing's pricing block

```
              Free for 14 days. Then pay once.
              No card to start. No subscription, ever.

 ┌─ Everything included ────────┐ ┌──── 1 year ────┐ ┌── Lifetime ── POPULAR ┐
 │ ✓ Sync on every device       │ │      $29       │ │        $49            │
 │ ✓ Push reminders             │ │ one-time       │ │ one-time payment      │
 │ ✓ Google Calendar            │ │ payment        │ │                       │
 │ ✓ Photo covers               │ │ [ Start free ] │ │ [   Start free   ]    │
 │ ✓ 10 GB for files            │ │  or buy now    │ │   or buy now          │
 │ ✓ Nightly backups            │ └────────────────┘ │ $59 after 25 more     │
 │ ✓ Every future update        │                    └───────────────────────┘
 │ ○ Android · ○ iOS  (soon)    │
 └──────────────────────────────┘
        30-day money back, no questions · Prices in USD, tax added where it applies
```

- Both cards' main button is **Start free** (`/app/signup`, the trial); a small **or buy now** link under it goes to
  `/app/signup?plan=year-pass` / `?plan=lifetime` for the warm visitor who wants to pay at once (my call: the
  reference sends both to the free start; the link keeps the immediate path for video viewers).
- The ladder stays live (`founding-live.ts` fills price, next and seats left) but shows as **one line** under the
  Lifetime price ("$59 after 25 more sales"; at the cap nothing; closed: the Lifetime card says it is gone and the
  year card stands alone). The seat bar, the seven-tier chart, "The maths" and the refund box go; the refund promise
  becomes the footnote line.
- "Only what ships gets a tick" stays: the phones under an open mark until public.
- The hero's offer pill stays ("Lifetime Pro $49 · 25 left").
- The structured data's offers: the year pass (29) and the Lifetime `AggregateOffer`; no Pro offers. The FAQ's price
  answers, `/ai`, `/alternatives`, the `/vs/*` pages (generated by `web/scripts/compare/pages.mjs`), the README: the
  new model and numbers.
- The exact layout, type and colours are a design round with the owner on localhost (UX polish loop), not this spec.

## 9. Tests (what would fail without the change)

- `billing/access` (unit): stacking, a pass bought in the trial, after a lapse, during a subscription's paid period,
  a refunded pass, Lifetime over a pass, `AddDate` across a leap day.
- `billing` (integration): checkout of a pass (refusals: Lifetime, `ErrPassAhead`, a renewing subscription,
  `plan_retired` for Pro), Resume refused with a pass, the event path (purchase, refund, duplicate), a pass cancelling
  a renewing subscription at period end (the portal-resume case).
- `lifecycle` (unit + integration): `pass_ending` / `pass_ended` decisions on the chain's end, none at an inner
  pass's end, once per end of access, a second year's pair.
- Web: the paywall and Settings → Plan states (browser tests), `founding-markup.test.ts` / `founding-live.test.ts`
  for the new block, `e2e/landing.spec.ts` (launch, mid-ladder, cap, closed), the sign-up `?plan=` mapping.
- Android: the plan label (JVM test).
- `proto/`: `buf breaking` passes (an added enum value).

## 10. The owner's steps (Paddle; the server key may only read prices)

1. Sandbox, then live: product "todopia Year Pass", one-time price $29 USD, quantity minimum 1, maximum 1; the price
   ids to the agent (`TP_PADDLE_PRICE_YEAR_PASS`).
2. Pro's monthly and yearly prices stay active while subscriptions renew on them (whether an archived price keeps
   renewing is checked in Paddle's docs before anything is archived).
3. Copy approval: the landing block, the paywall, the mail.

## 11. Left to the builder

- The migration (widening `billing_purchase.product` and the lifecycle kinds; the per-pass-end key of the pass mail).
- Whether `PLAN_YEAR_PASS` needs a protocol version bump (proto `AGENTS.md` rules) and how the web and Android map an
  unknown plan.
- When the offer's `pro` field and the Pro commands' code can be removed (after no shipped client reads them).
- The ADR 0088 text.
