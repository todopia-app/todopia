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
- `plan-text.ts` holds every word computed from the access signal: `chipOf` ("Get Pro · Nd" + `"N days left in your trial"` tooltip, emerald-mint accented throughout the trial, `billing.open`; "Update payment" with `paymentFailed`, `billing.manage`; none for Pro, Lifetime, billing off or
  an ended trial), `showsBanner` (billing on and `!canEdit`), `heldLine(n)`, `money`, `isPro`, `paidAccess`,
  `accountPlan` (the account menu's row: "Pro · monthly", "Pro · yearly", "Year pass", "Lifetime" with the "PRO" mark, "Trial · N
  days left", "Plan ended", Feather's award icon; none with billing off; `app/Shell` hands it to `AccountMenu`), and `planOf(raw)` (the landing's `?plan=`: `lifetime`, `year-pass`; the old `pro`, `pro-yearly`, `pro-monthly` links open the year pass: Pro is no longer sold, ADR 0088).
- `<TrialChip {access} {commands} />` (`[data-trial-chip]`); `<ExpiredBanner {access} {held} {commands} />` (a region
  named "Plan": `endedLine` — "Your trial has ended. …" on a trial, "Your year has ended. …" on a year pass, "Your access has ended. …" on any other plan (a
  lapsed Pro, a refunded Lifetime) — the held line, [Choose a plan] [Export]).
- `<PaywallHost {commands} {access} {plan} {dark} {onclose} {onfail} />` loads the paywall's chunk; a failed load calls
  `onfail("Couldn't open the plans. Check your connection and try again.")`. A bar chunk that cannot load while the
  paywall is asked for: `app/Shell` shows the same words and resets the overlay.
- `<Paywall {commands} {access} {plan?} {dark} {onclose} {api?} {paddle?} {slowMs?} />` (billing UI polish §5–6,
  `docs/specs/2026-12-05-billing-ui-polish.md`): a `Dialog` ("Choose your plan", `size="lg"`, a sheet below 768 px,
  `[data-paywall]`) with two cards (one column below 640 px), each with one primary button at its foot: the Founding
  Lifetime, headed "Lifetime Pro" as on the landing and in the trial notices (owner 2026-12-09; the code keeps its
  `lifetime` / founding identifiers, and so does the checkout summary's label) (`[data-plan="lifetime"]`, the highlighted card: the theme's `--primary` edge and `--shadow-md`) — the server's
  price "once", a slim bar of this tier's sales (`--sold` = sold / (sold + left), sold = `founders % 25`, or every
  founder at the cap), "N seats left at this price, then $X" (no "then" at the cap; the bar only once this tier has a sale: an empty one
  reads as broken), a "Best value" mark on its top edge and "Less than two years of the yearly pass, and yours
  forever." while its price is under two years', [Keep todopia forever — $N] in the trial chip's green (the dialog's one
  accented action); closed: "Lifetime Pro is closed: all its seats are taken." — and one year, once (pay once, ADR
  0088; `[data-plan="year-pass"]`, a region "1 year"): the offer's `pass.usd` "once", "One-time payment. No
  subscription.", "Buy another year whenever you like." (after a scheduled cancel: "Starts when your Pro ends, <date>."),
  [Get a year — $29] (a quiet secondary button); no subscription is sold. Above the cards the context: "N days left in
  your trial. Your tasks and lists stay yours, whichever you choose." (a running trial) or "Your tasks and lists are
  safe. Pick a plan to keep editing." (no access); under them, for both, a shield and "30-day money back, no questions.
  Nothing renews by itself."; then the perks
  (`<Perks label="Every plan" soon={false} />` under "Every plan includes": only what ships today, no "as they ship"
  line), the maker's line (the owner's photo `public/app/founder.webp`, 96 px, and "Hi, I'm Dima. I build todopia on my
  own, and your purchase keeps it going."; owner 2026-12-21), the tax line (`--text-12`) and [Export my data] while
  `!canEdit`. Only what the server's checkout sells (409 `has_subscription` while a subscription renews, past due
  included; `payment_failed` for a past-due switch; `has_lifetime` for a Lifetime; `plan_retired` for an old Pro request,
  "This plan is no longer sold. Reload to see today's plans."; `pass_ahead`, "You already have more than a year
  ahead."; `has_pass` for a resume after a pass): a renewing monthly subscriber's Pro
  card is "$4 / month", "You're on monthly now." and [Switch to yearly — $48] (after `SwitchConfirm`, the prorated
  confirm Settings → Plan uses too); a renewing yearly one, or a past-due
  monthly one, gets the Lifetime and a Pro card "You're on Pro yearly." / "You're on Pro monthly." (+ " Your last
  payment failed.") with [Manage subscription] (`[data-current]`); a scheduled cancel with access left (`renews` false, `canEdit`) the
  Lifetime and the year card with a ghost [Resume subscription] (`api.resume()`, activating until
  `renews`, then "Pro continues"; a refusal says why — `has_subscription` when another subscription renews already);
  an ended plan (a trial, a pass, a lapsed Pro) the Lifetime and the year; a Lifetime account "Your plan" and "You have Lifetime — thank you. There is nothing more to buy."
  with no plan. [Manage subscription] (here and after a `has_subscription` / `payment_failed` refusal) runs
  `nav.settingsSection {section: "plan"}` and closes the paywall. `plan` (the landing's `?plan=`) starts only a checkout
  the page offers (`offered`): Lifetime for a subscriber, the year only without a renewing subscription; anything else
  just opens the paywall (a renewing subscriber's `year-pass` lands on its plan, never switched without a click).
  Phases: choose → opening (the server's transaction, Paddle.js) → checkout → activating ("Thank you — activating…", on
  `checkout.completed`; a buy or a switch outside "choose" starts nothing, so a double click makes one transaction) →
  done when the entitlement arrives through sync (`paidAccess`; another year on a running pass waits for its
  `accessUntil` to move later, `untilBefore`; a switch waits for `PRO_YEARLY`), or slow after
  `slowMs` (60 s: "Payment received — your plan will appear in a minute. You can close this."; after a resume, which takes no
  payment, "Your subscription continues — it will show here in a minute."). Done is a quiet
  welcome dialog named by its heading: the theme's completion moment on an inert, `aria-hidden` checked `Checkbox`
  (`flash`), "Welcome, founder" / "A year of Pro is yours" / "You're on Pro yearly", one line, [Start planning].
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
