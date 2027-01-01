# features/billing/

**What it is:** Billing's screens (spec `docs/specs/2026-12-04-billing-design.md` §5.4, §5.5; ADR 0064, ADR 0065): the
top bar's trial chip, the expired banner, the account menu's plan row's words, the paywall with Paddle's inline
checkout, and Settings → Plan, the subscription page.
**Layer:** features/ — rank 6 in `scripts/layers.mjs` (`LAYERS`).
**May import:** core (`lazy`), sync (types, `Plan`), billing (the client, Paddle.js), ui, commands (types).
**Must not import:** app, any other feature, model, widgets. Every app action is `commands.run` (`billing.open`,
`data.export`); the export is the command's (`commands/billing-step.ts`); a purchase is the billing client's, inside the
paywall's own flow.
**Invariants:**
- **Chill (ADR 0110):** `Access.level` is `chill` once `fullUntilMs` has passed. Such an account has no chip and no banner;
  the menu's row and Settings → Plan say "Chill", with the upgrade at the server's difference; the paywall sells it the
  Lifetime at that difference. Where the server sells Chill the paywall has one line for it under the two plans; on a site that
  sells it first (`first`, ADR 0111) it is a tile of its own, chosen. There nobody had a trial, and the banner and the card do
  not say so.
  `purchase.ts` `arrivedWith(product, before)` says when a purchase is in. The line beside a feature is
  `widgets/FullVersion`, shown while `billing.upgrade` is available.
- Two lazy chunks, never the shell's (`scripts/check-entry.mjs` `billingSources`):
  - `bar.ts` → `assets/billing-bar-[hash].js` (`vite.config.ts` group `billing-bar`: `bar.ts`, `TrialChip`,
    `ExpiredBanner`, `PaywallHost`, `OfferHost`, `plan-text.ts`), loaded by `app` once `access.current.billing` is true;
  - `index.ts` → `assets/billing-[hash].js` (`Paywall`, `PlanSection`, `Perks`, `subscription.ts`);
    `billing-checkout.ts` → `assets/billing-checkout-[hash].js` (`CheckoutView`), loaded by the paywall's `buy()` beside
    Paddle.js (`Promise.all`; a failed load is the same "Couldn't load the checkout." as Paddle.js's), loaded by `PaywallHost` when the paywall opens
    and by `app/SettingsHost`'s Plan snippet (`app/plan-chunk.ts`).
  - `LifetimeOffer.svelte` → `assets/billing-offer-[hash].js` (with `offer-rule.ts`; its style is `LifetimeOffer-[hash].css`),
    loaded by `OfferHost` only for an account that has not seen the offer; `purchase.ts` (`money`, `paidAccess`: the lazy
    screens' only) sits in the billing client's chunk, so the bar does not carry it (`.size-limit.json` "billing bar" is
    nearly full: ADR 0093).
- `LifetimeOffer` is the Lifetime offer (owner 2026-12-23), mounted by the shell for a running trial only (`chipOf`, as the
  chip): one card, once per account. It is due when the account comes back (`offer-rule.ts` `cameBack`: a later day than the
  settings row's `created_at` in the settings' zone, the device's until it is known, and a task not in Trash), judged when it
  mounts and at each return to the tab, never at midnight by itself; and right after the first import, on any day
  (`billing.offer`, run by the Import section, sets the shell's `due`). It waits for the first catch-up (another device may
  have shown it) and for a calm moment (the shell not `blocked`, no dialog, popover, menu or focused field in the page, no
  pointer down, the tab visible), and shows the server's price and seats, never anything without them. As it shows it runs
  `billing.offerShown`, which sets the synced `user_settings.lifetime_offer_seen`: no device shows it again. See Lifetime
  (the chip's green, `--pro`) runs `billing.open`; both ways out are final.
- `plan-text.ts` holds every word computed from the access signal: `chipOf` ("Keep Pro · Nd", on a phone its `days` alone, "Nd", the whole label its accessible name + `"N days left in your trial"` tooltip, emerald-mint accented throughout the trial, `billing.open`; none for a year pass, Lifetime, billing off or
  an ended trial), `showsBanner` (billing on and `!canEdit`), `heldLine(n)`, `money` and `paidAccess` (`purchase.ts`),
  `accountPlan` (the account menu's row: "Trial · N days left" with Feather's clock, "Year pass" with its award, "Lifetime"
  with Lucide's infinity, "Plan ended" with Feather's pause-circle, an icon per state, owner 2026-12-22; the "PRO" mark for the year pass and Lifetime; none with billing off; `app/Shell` hands it to `AccountMenu`), and `planOf(raw)` (the landing's `?plan=`: `lifetime`, `year-pass`; the old `pro`, `pro-yearly`, `pro-monthly` links open the year pass: Pro is no longer sold, ADR 0088).
- `<TrialChip {access} {commands} />` (`[data-trial-chip]`); `<ExpiredBanner {access} {held} {commands} />` (a region
  named "Plan": `endedLine` — "Your trial has ended. …" on a trial, "Your year has ended. …" on a year pass, "Your access has ended. …" on any other plan (a
  refunded Lifetime) — the held line, [Choose a plan] [Export]).
- `<PaywallHost {commands} {access} {plan} {dark} {onclose} {onfail} />` loads the paywall's chunk; a failed load calls
  `onfail("Couldn't open the plans. Check your connection and try again.")`. A bar chunk that cannot load while the
  paywall is asked for: `app/Shell` shows the same words and resets the overlay.
- `<Paywall {commands} {access} {plan?} {dark} {onclose} {api?} {paddle?} {slowMs?} {loadMs?} {mascotLoad?} />`
  (billing UI polish §5–6; pay once, ADR 0088; its look the owner's, 2026-12-21, on the stand): **the simple paywall**
  for everyone but a Lifetime account — a `Dialog` with its own heading (`labelledby`,
  `size="sm"`, a sheet below 768 px, `[data-paywall]`, a close button of its own): the live 3D mascot
  (`PaywallMascot`), "Keep todopia", "Pay once. No subscription, ever.", then **one choice and one button**: two tiles
  in a `radiogroup` ("Plan"), each a `role="radio"` button with `data-plan` — Lifetime ("Best value" on its top edge,
  the ladder's price, "N left at this price / then $X"; gone when the ladder is closed) and 1 year (the offer's
  `pass.usd`, "Pro until <Mon YYYY> / then decide again": a year from today, or from a running pass's end) — Lifetime chosen at first (the year when the ladder is closed);
  the chosen tile green with a tick in its corner; the one green button follows the choice ("Get Lifetime — $49" /
  "Get 1 year — $29"), lit under the pointer (its own hover: ui Button's primary hover would turn it the theme's
  colour); "30-day money back · Nothing renews by itself"; and the maker's note (a `figure`: "I built todopia for my
  own busy days. I hope it makes yours lighter." in quotes, a sentence never broken in its middle, signed with his
  photo `public/app/founder.webp` and "Dima"). The mascot hops when Lifetime is picked and nods for the year; while the
  pointer or the focus rests on the buy button it adores (`setAdoring`: the engine's `adore`, a soft glow, sparkling
  catchlights and a lean). Without access, [Export my data]. No perks list, no tax line (Paddle's checkout shows tax), no subscription.
  **It opens at its full size**: it waits for the plans up to `SHOW_AFTER_MS` (500 ms), then shows "Loading…"; the plans
  of the last open in the page (`lastOffer`, module state) show at once while the fresh ones load, and stay when a
  reload fails. **`PaywallMascot`** (`{dark} {size} {cheer} {load} {mark}`; on a site with a mark of its own that picture alone, and no engine is fetched, ADR 0111): the landing's 3D mascot (`lib/mascot`, its lazy
  `mascot-core` chunk, `load` a fake in tests), silent, `idleStopMs` 2 s, low power; it fades in two frames after the
  engine's ready (never a picture swapped for it: that jumped); its picture framed as the 3D one is
  (`public/app/paywall-mascot-{dark,light}.webp`) shows only after `STILL_AFTER_MS` (400 ms) without it, without a GPU
  worth the name (`isSoftwareWebGL`) or when the engine fails (logged once, `console.warn`); `react("hop" | "nod")`;
  `setAdoring(on)`, kept until it shows; `cheer` celebrates once shown (the welcome). **A Lifetime account** gets a small dialog
  "Your plan": "You have Lifetime — thank you. There is nothing more to buy." A refused checkout says why: `lifetime_closed` ("Lifetime Pro has just sold out.", the ladder
  closed), `has_subscription` ("An old subscription on this account still renews. Write to
  hello@todopia.app.": the subscriptions sold before ADR 0088 have no screen in the app, owner 2026-12-22), `plan_retired` ("This plan is no longer sold. Reload to see today's
  plans."), `pass_ahead` ("You already have more than a year ahead."), `contact_support`. `plan` (the landing's `?plan=`) starts its checkout, except for a Lifetime account.
  Phases: choose → opening (the server's transaction, Paddle.js) → checkout → activating ("Thank you — activating…", on
  `checkout.completed`; a buy outside "choose" starts nothing, so a double click makes one transaction) →
  done when the entitlement arrives through sync (`paidAccess`; another year on a running pass waits for its
  `accessUntil` to move later, `untilBefore`), or slow after
  `slowMs` (60 s: "Payment received — your plan will appear in a minute. You can close this."). Done is a quiet
  welcome dialog named by its heading: the mascot celebrating (`PaywallMascot cheer`: a leap with a full turn, two
  bounces), "Welcome, founder" / "A year of Pro is yours", one line, [Start planning].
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
  destroy) calls `paddle.close` (Paddle.js removes its frame). A refused checkout says why (above; `lifetime_closed` also shows the ladder closed).
  **The checkout view's stylesheet sizes Paddle's inline frame** (`:global(iframe.paddle-frame-inline)`: block, 100 %
  wide, at least 312 px, no border, transparent; its scrollbar hidden), the values of `lib/billing` `FRAME_STYLE`: the
  CSP refuses Paddle.js's `setAttribute("style", frameStyle)` (deploy/AGENTS.md); the height is Paddle's `height`
  attribute (`frameInitialHeight`, then its size pings), never ours. A renamed class in a Paddle.js update leaves the
  frame at the browser's default width; the sandbox checkout is the check. Inline mode makes no overlay frame and no
  loader, so the overlay rules are gone.
- **Two tills (ADR 0113):** the server's answer to a checkout says whose form opens in the frame (`paddle` or `dodo`, both
  injectable); the view, "activating" and the welcome are the same. `declined` shows the refused card, which Dodo's form
  does not say. [Receipts] in Settings → Plan goes to the page of the till that was paid, each named when there are two.
- `<PlanSection {access} {commands} {now?} {api?} />`, Settings → Plan (a section named "Your plan"; billing UI polish,
  `docs/specs/2026-12-05-billing-ui-polish.md`; pay once, ADR 0088): a card from `subscription.ts` `planCard(access,
  offer, now)` (the name, the PRO mark for the year pass and Lifetime, the year's price "$29 one-time", one status line —
  "9 days left — ends on …", "Until …", "Ended on …", "Lifetime — thank you" — and the perks, `<Perks label="Included"
  />`), the date always `accessUntil` (`dateOf`: the user's locale, short month). Actions per state: [Choose a plan]
  (`billing.open`: a trial, running or ended), [Add a year — $29] and [Get Lifetime — $X] (a year pass, running or
  ended: `billing.open` with `{plan: "year-pass"}` / `{plan: "lifetime"}`; the Lifetime only while its ladder is open),
  [Export data] (always). Nothing renews, so nothing here cancels, resumes, switches or opens Paddle's portal: the old
  Pro subscriptions' flows went on 2026-12-22 (nobody was on one). `Plan.PRO_MONTHLY` / `PRO_YEARLY` stay in `proto/`
  (additive only) and the server still handles their webhooks.
- Look: the theme's tokens only.
**Files:** `plan-text.ts` + `plan-text.test.ts` · `subscription.ts` + `subscription.test.ts` · `TrialChip.svelte`,
`ExpiredBanner.svelte` + `BillingBar.browser.test.ts` · `PlanSection.svelte` + `PlanSection.browser.test.ts` ·
`Perks.svelte` · `Paywall.svelte`, `CheckoutView.svelte`, `billing-checkout.ts` +
`Paywall.browser.test.ts`
(prices from the offer, a double click, the inline checkout and its summary from
Paddle's figures, the keyboard into the frame, the scrim, the retry, back,
activating, the welcome, slow, closed, error, refusals, export, the options per plan, Paddle's inline frame sized
by the sheet) · `PaywallHost.svelte` + `PaywallHost.browser.test.ts` (a chunk that cannot load) · `bar.ts`, `index.ts`.
