# features/billing/

**What it is:** Billing's screens (spec `docs/specs/2026-12-04-billing-design.md` §5.4, §5.5; ADR 0064, ADR 0065): the
top bar's trial chip, the expired banner, the account menu's plan row's words, the paywall with Paddle's inline
checkout, and Settings → Plan, the subscription page.
**Layer:** features/ — rank 6 in `scripts/layers.mjs` (`LAYERS`).
**May import:** core (`lazy`), sync (types, `Plan`), billing (the client, Paddle.js), ui, commands (types).
**Must not import:** app, any other feature, model, widgets. Every app action is `commands.run` (`billing.open`,
`billing.manage`, `data.export`, `nav.settingsSection`); the export and the portal are the commands'
(`commands/billing-step.ts`); a purchase, the switch, a cancel and a resume are the billing client's, inside the
paywall's and the Plan page's own flows.
**Invariants:**
- Two lazy chunks, never the shell's (`scripts/check-entry.mjs` `billingSources`):
  - `bar.ts` → `assets/billing-bar-[hash].js` (`vite.config.ts` group `billing-bar`: `bar.ts`, `TrialChip`,
    `ExpiredBanner`, `PaywallHost`, `plan-text.ts`), loaded by `app` once `access.current.billing` is true;
  - `index.ts` → `assets/billing-[hash].js` (`Paywall`, `PlanSection`, `Perks`, `SwitchConfirm`, `subscription.ts`);
    `billing-checkout.ts` → `assets/billing-checkout-[hash].js` (`CheckoutView`), loaded by the paywall's `buy()` beside
    Paddle.js (`Promise.all`; a failed load is the same "Couldn't load the checkout." as Paddle.js's), loaded by `PaywallHost` when the paywall opens
    and by `app/SettingsHost`'s Plan snippet (`app/plan-chunk.ts`).
- `plan-text.ts` holds every word computed from the access signal: `chipOf` ("Keep Pro · Nd" + `"N days left in your trial"` tooltip, emerald-mint accented throughout the trial, `billing.open`; "Update payment" with `paymentFailed`, `billing.manage`; none for Pro, Lifetime, billing off or
  an ended trial), `showsBanner` (billing on and `!canEdit`), `heldLine(n)`, `money`, `isPro`, `paidAccess`,
  `accountPlan` (the account menu's row: "Pro · monthly", "Pro · yearly", "Year pass", "Lifetime" with the "PRO" mark, "Trial · N
  days left", "Plan ended", Feather's award icon; none with billing off; `app/Shell` hands it to `AccountMenu`), and `planOf(raw)` (the landing's `?plan=`: `lifetime`, `year-pass`; the old `pro`, `pro-yearly`, `pro-monthly` links open the year pass: Pro is no longer sold, ADR 0088).
- `<TrialChip {access} {commands} />` (`[data-trial-chip]`); `<ExpiredBanner {access} {held} {commands} />` (a region
  named "Plan": `endedLine` — "Your trial has ended. …" on a trial, "Your year has ended. …" on a year pass, "Your access has ended. …" on any other plan (a
  lapsed Pro, a refunded Lifetime) — the held line, [Choose a plan] [Export]).
- `<PaywallHost {commands} {access} {plan} {dark} {onclose} {onfail} />` loads the paywall's chunk; a failed load calls
  `onfail("Couldn't open the plans. Check your connection and try again.")`. A bar chunk that cannot load while the
  paywall is asked for: `app/Shell` shows the same words and resets the overlay.
- `<Paywall {commands} {access} {plan?} {dark} {onclose} {api?} {paddle?} {slowMs?} {loadMs?} {mascotLoad?} />`
  (billing UI polish §5–6; pay once, ADR 0088; its look the owner's, 2026-12-21, on the stand): **the simple paywall**
  for everyone but a renewing subscriber and a Lifetime account — a `Dialog` with its own heading (`labelledby`,
  `size="sm"`, a sheet below 768 px, `[data-paywall]`, a close button of its own): the live 3D mascot
  (`PaywallMascot`), "Keep todopia", "Pay once. No subscription, ever.", then **one choice and one button**: two tiles
  in a `radiogroup` ("Plan"), each a `role="radio"` button with `data-plan` — Lifetime ("Best value" on its top edge,
  the ladder's price, "N left at this price / then $X"; gone when the ladder is closed) and 1 year (the offer's
  `pass.usd`, "Pro until <Mon YYYY> / then decide again": a year from today, or from the end of the access already paid
  for — a running pass, a scheduled cancel's period) — Lifetime chosen at first (the year when the ladder is closed);
  the chosen tile green with a tick in its corner; the one green button follows the choice ("Get Lifetime — $49" /
  "Get 1 year — $29"), lit under the pointer (its own hover: ui Button's primary hover would turn it the theme's
  colour); "30-day money back · Nothing renews by itself"; and the maker's note (a `figure`: "I built todopia for my
  own busy days. I hope it makes yours lighter." in quotes, a sentence never broken in its middle, signed with his
  photo `public/app/founder.webp` and "Dima"). The mascot hops when Lifetime is picked and nods for the year; while the
  pointer or the focus rests on the buy button it adores (`setAdoring`: the engine's `adore`, a soft glow, sparkling
  catchlights and a lean). A scheduled cancel also gets a ghost [Resume subscription
  instead]; no access, [Export my data]. No perks list, no tax line (Paddle's checkout shows tax), no subscription.
  **It opens at its full size**: it waits for the plans up to `SHOW_AFTER_MS` (500 ms), then shows "Loading…"; the plans
  of the last open in the page (`lastOffer`, module state) show at once while the fresh ones load, and stay when a
  reload fails. **`PaywallMascot`** (`{dark} {size} {cheer} {load}`): the landing's 3D mascot (`lib/mascot`, its lazy
  `mascot-core` chunk, `load` a fake in tests), silent, `idleStopMs` 2 s, low power; it fades in two frames after the
  engine's ready (never a picture swapped for it: that jumped); its picture framed as the 3D one is
  (`public/app/paywall-mascot-{dark,light}.webp`) shows only after `STILL_AFTER_MS` (400 ms) without it, without a GPU
  worth the name (`isSoftwareWebGL`) or when the engine fails (logged once, `console.warn`); `react("hop" | "nod")`;
  `setAdoring(on)`, kept until it shows; `cheer` celebrates once shown (the welcome). **A renewing subscriber or a Lifetime account** keeps the card layout
  (a `Dialog` titled "Keep planning with todopia", or "Your plan" for a Lifetime account): the Founding Lifetime card
  (`[data-plan="lifetime"]`, "Lifetime Pro", its price "once", a seat bar once this tier has a sale, "N seats left at
  this price, then $X", [Keep todopia forever — $N]; closed: "Lifetime Pro is closed: all its seats are taken.") beside
  the plan it is on: a renewing monthly one "$4 / month", "You're on monthly now." and [Switch to yearly — $48] (after
  `SwitchConfirm`, the prorated confirm Settings → Plan uses too); a renewing yearly one, or a past-due monthly one,
  "You're on Pro yearly." / "You're on Pro monthly." (+ " Your last payment failed.") with [Manage subscription]
  (`[data-current]`); the money-back line; a Lifetime account "You have Lifetime — thank you. There is nothing more to
  buy." with no plan. A refused checkout says why: `lifetime_closed` ("Lifetime Pro has just sold out.", the ladder
  closed), `has_subscription` / `payment_failed` (with [Manage subscription], which runs `nav.settingsSection
  {section: "plan"}` and closes the paywall), `plan_retired` ("This plan is no longer sold. Reload to see today's
  plans."), `pass_ahead` ("You already have more than a year ahead."), `has_pass` (a resume after a pass),
  `contact_support`. `plan` (the landing's `?plan=`) starts only a checkout the page offers (`offered`): Lifetime for a
  subscriber, the year only without a renewing subscription; anything else just opens the paywall.
  Phases: choose → opening (the server's transaction, Paddle.js) → checkout → activating ("Thank you — activating…", on
  `checkout.completed`; a buy or a switch outside "choose" starts nothing, so a double click makes one transaction) →
  done when the entitlement arrives through sync (`paidAccess`; another year on a running pass waits for its
  `accessUntil` to move later, `untilBefore`; a switch waits for `PRO_YEARLY`), or slow after
  `slowMs` (60 s: "Payment received — your plan will appear in a minute. You can close this."; after a resume, which takes no
  payment, "Your subscription continues — it will show here in a minute."). Done is a quiet
  welcome dialog named by its heading: the mascot celebrating (`PaywallMascot cheer`: a leap with a full turn, two
  bounces), "Welcome, founder" / "A year of Pro is yours" / "You're on Pro yearly", one line, [Start planning].
  **Checkout** (`CheckoutView.svelte`, a `Dialog` "Checkout", `lg`, a sheet below 768 px, `[data-checkout]`): our order
  summary on the left (a region "Order summary": [All plans] back, then everything from Paddle's `checkout.loaded` /
  `checkout.updated` data — the first item's name, the price (`total`, what the buyer pays, tax included; "once" / "a year" / "a month" from its
  interval), Subtotal / Discount / Tax / "Total today", `Intl` currency — and before it our name for the product and a
  placeholder bar instead of a price (the server prices the Lifetime when the transaction is made: the offer the
  paywall opened with may be out of date), "Tax is worked out from your address."; the money-back or "One-time payment.
  Nothing renews by itself." line), Paddle's form
  on the right in the element with the class `FRAME_TARGET` ("Loading the secure checkout…" until `checkout.loaded`; none within `loadMs`, 15 s: "Couldn't load the checkout."
  and [Try again], a new checkout of the same product). A scrim click keeps the dialog (`Dialog` `scrimCloses={false}`:
  typed card details would be lost); `Esc` and × close it. Focus is never moved into Paddle's frame (keys typed inside the
  cross-origin frame never reach the dialog: `Esc` would stop working); it stays on [All plans], and `iframe` is a Tab stop of the dialog's trap (ui `focus-trap`), and a sentinel after the
  frame (a Tab stop once loaded) sends Tab out of the frame's end back to [All plans] and Shift+Tab wrapping from the
  dialog's start into the frame: keys typed inside the cross-origin frame never reach the trap.
  The paywall renders the view, waits a `tick` so the target is in the page, then `paddle.open(p, txn, email, onEvent,
  {dark, locale: <html lang>})`; [All plans], `checkout.closed` and `checkout.error` ("Couldn't open the checkout. Try
  again in a minute.") return to the plans, and every way out of the view (back, completed, error, the paywall's
  destroy) calls `paddle.close` (Paddle.js removes its frame). A refused checkout says why (`lifetime_closed` also
  shows the ladder closed; `has_subscription` and `payment_failed` offer [Manage subscription]; `contact_support`
  names hello@todopia.app).
  **The checkout view's stylesheet sizes Paddle's inline frame** (`:global(iframe.paddle-frame-inline)`: block, 100 %
  wide, at least 312 px, no border, transparent; its scrollbar hidden), the values of `lib/billing` `FRAME_STYLE`: the
  CSP refuses Paddle.js's `setAttribute("style", frameStyle)` (deploy/AGENTS.md); the height is Paddle's `height`
  attribute (`frameInitialHeight`, then its size pings), never ours. A renamed class in a Paddle.js update leaves the
  frame at the browser's default width; the sandbox checkout is the check. Inline mode makes no overlay frame and no
  loader, so the overlay rules are gone.
- `<PlanSection {access} {commands} {now?} {api?} {waitMs?} />`, the subscription page (a section named "Your plan";
  billing UI polish, `docs/specs/2026-12-05-billing-ui-polish.md`): a card from `subscription.ts` `planCard(access,
  offer, now)` (the name, "Monthly" / "Yearly", the PRO mark for Pro, the year pass and Lifetime, the offer's price "$5.99 / month" or "$29 one-time",
  one status line — "Renews on 5 Jan 2027", "Pro until … — won't renew", "Until …" (a year pass), "Payment failed — update your card", "Ended on
  …", "Lifetime — thank you", "9 days left — ends on …" — and the perks, `<Perks label="Included" />`), the date always
  `accessUntil` (`dateOf`: the user's locale, short month). Actions per state: [Choose a plan] (`billing.open`: a
  trial, an ended plan, a scheduled cancel), [Add a year — $29] and [Get Lifetime — $X] (a year pass, running or ended:
  `billing.open` with `{plan: "year-pass"}` / `{plan: "lifetime"}`; the Lifetime only while its ladder is open), [Switch to yearly — save 33%] (a renewing monthly one, `yearlySaving(offer)`; a confirm
  dialog says it is prorated, then `api.switchPlan("pro-yearly")`), [Resume subscription] (a scheduled cancel,
  `api.resume()`), [Payment method & invoices] (`billing.manage`, any Pro: Paddle's portal in a new tab), [Cancel
  subscription] (renewing, not past due; a confirm dialog "You keep Pro until <date>. Your data stays.", then
  `api.cancel()`), [Export data] (always). A change says "Cancelling…" / "Resuming…" / "Switching to yearly…" (no
  actions meanwhile: one request per change) until the entitlement shows it (`renews` false / true, `PRO_YEARLY`),
  after `waitMs` (20 s) "Done — it will show here in a minute.", and `clearMs` (60 s) later the card and its actions again (the
  webhook may be lost; the server refuses what no longer applies); a refusal says why (`network`, `no_subscription`,
  `not_scheduled`, `has_lifetime`, `has_subscription` — another subscription renews already —, `payment_failed`,
  `rate_limited`, else a retry line). The switch's confirm is `SwitchConfirm`. The confirms are `Dialog`s
  inside the settings dialog (ui `Dialog` keeps Tab inside the inner one). A Lifetime account whose old subscription
  still runs to a scheduled cancel gets no portal: the entitlement (`plan` LIFETIME, `renews` false) does not say a
  subscription exists; showing it needs a synced field (a follow-up).
- Look: the theme's tokens only.
**Files:** `plan-text.ts` + `plan-text.test.ts` · `subscription.ts` + `subscription.test.ts` · `TrialChip.svelte`,
`ExpiredBanner.svelte` + `BillingBar.browser.test.ts` · `PlanSection.svelte` + `PlanSection.browser.test.ts` ·
`Perks.svelte`, `SwitchConfirm.svelte` · `Paywall.svelte`, `CheckoutView.svelte`, `billing-checkout.ts` +
`Paywall.browser.test.ts`
(prices from the offer, the seat bar, the period switch, a double click, the inline checkout and its summary from
Paddle's figures, the keyboard into the frame, the scrim, the retry, back, the resume,
activating, the welcome, slow, closed, error, refusals, export, switch, the options per plan, Paddle's inline frame sized
by the sheet) · `PaywallHost.svelte` + `PaywallHost.browser.test.ts` (a chunk that cannot load) · `bar.ts`, `index.ts`.
