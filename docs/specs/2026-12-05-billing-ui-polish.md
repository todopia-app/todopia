# Billing UI polish — the plan visible, a subscription page, a calmer paywall, an inline checkout

- **Status:** Accepted (2026-12-05). The owner's feedback after the first live purchase: the paywall's design, "I can't
  tell I'm on Pro", "a page to manage and cancel my subscription", "the checkout should look like ours". The owner left
  the design to the agent ("do it yourself"); these are its decisions. Amends billing spec
  [§5.4–5.5](2026-12-04-billing-design.md); ADR 0065 amended for the lazy budgets.

## Decisions

1. **The plan is visible.** The account menu (the top bar's avatar) gets a row under the card: "Pro · monthly",
   "Pro · yearly", "Lifetime", "Trial · N days left" or "Plan ended", with Feather's award icon; Pro and Lifetime carry
   a tiny "PRO" pill (the welcome tour's amber mark, the theme's control corner). The row runs
   `nav.settingsSection {section: "plan"}`. Its words, mark and icon come from the billing bar's chunk
   (`plan-text.ts` `accountPlan`), so billing off (`UNLIMITED`) and the demo show nothing and the shell holds only the
   menu's `label` / `hint` / `pill` passthrough. The trial chip stays as it is.
2. **Settings → Plan is the subscription page** (the lazy `billing` chunk). A plan card: the name, the price and period
   (from the offer), one status line ("Renews on 5 Jan 2027", "Pro until 5 Jan 2027 — won't renew", "Payment failed —
   update your card", "Lifetime — thank you", the trial's end) and the perks, compact. Actions by state:
   - Pro monthly, renewing: [Switch to yearly — save 33%] (the saving from the offer) with a confirm that says the
     change is prorated;
   - Pro renewing: [Cancel subscription] with a confirm ("You keep Pro until <date>. Your data stays.");
   - a scheduled cancel: [Resume subscription];
   - Pro (any): [Payment method & invoices], Paddle's customer portal in a new tab;
   - a trial or an ended plan: [Choose a plan]; every account: [Export data].
   While a cancel, resume or switch waits for its entitlement delta the card says "Cancelling…" / "Resuming…" /
   "Switching…"; after 20 s without it, "Done — it will show here in a minute." The date is `accessUntil` (the period's
   end for Pro).
3. **Server.** `POST /api/billing/cancel` (Paddle `POST /subscriptions/{id}/cancel`, `effective_from:
   next_billing_period`) and `POST /api/billing/resume` (Paddle `PATCH /subscriptions/{id}` `{"scheduled_change":
   null}`, https://developer.paddle.com/api-reference/subscriptions/update-subscription): a session, the Origin check,
   10 an hour per user, `204`; `409 no_subscription` without a running subscription (a cancel: none without a
   scheduled cancel), `409 not_scheduled` for a resume of a renewing one, `409 has_lifetime` for a resume on a Lifetime
   account, `409 has_subscription` for a resume while another subscription renews (one bought after the cancel: the
   entitlement shows the older one's longer paid time, so it reads "won't renew"; resuming it would bill twice).
   Nothing is written locally: Paddle's `subscription.updated` webhook brings `renews` through the existing path.
4. **`billing.manage` is "Payment method & invoices"**: the portal opens in a new tab, opened blank in the click (a
   popup blocker allows nothing after the request), sent to the portal or closed on a failure, this tab when the
   browser gave none. "Manage subscription" in the paywall now leads to Settings → Plan.
5. **The paywall, calmer.** "Choose your plan"; the Founding Lifetime as the highlighted card (the ladder's price,
   "once", a slim seat bar of this tier, "N seats left at this price, then $X", the 30-day money-back line) beside Pro
   (a Yearly / Monthly switch: "$4 / month, billed yearly — $48 a year" or "$5.99 / month, billed monthly"); one primary
   button per card; the perks as a two-column checklist; the tax line small at the bottom; a sheet on a phone. The
   done state is quiet: the theme's completion moment on a checked box, "Welcome to Pro" / "Welcome, founder" / "You're
   on Pro yearly", one line, [Start planning]. What is offered to whom is unchanged but for a scheduled cancel with access
   left: its Pro card resumes the subscription ("Pro continues") instead of selling a second one. The switch to yearly
   asks first, with Settings → Plan's prorated confirm.
6. **The checkout is ours.** Paddle.js inline (`displayMode: "inline"`, `frameTarget`, `variant: "one-page"`,
   `theme` light or dark from the app's theme, `locale` from the page's language) inside the paywall's dialog: our
   order summary on the left (the product, the price, subtotal, tax and total from `checkout.loaded` /
   `checkout.updated`), Paddle's payment form on the right. The headline (name, price, interval) is Paddle's too, a placeholder before its
   first event (the server prices the Lifetime at checkout time). The scrim does not close it; focus stays on
   the back link when Paddle's form loads (keys inside its frame never reach our dialog, so `Esc` would stop working)
   and Tab reaches the form; no form within 15 s offers a retry. The view is its own lazy chunk,
   loaded beside Paddle.js. The frame's width comes from our sheet
   (`iframe.paddle-frame-inline`); its height is Paddle's `height` attribute (no CSP issue). `frameStyle` carries the
   same declarations for pages without our CSP (Vite's dev server), where Paddle.js would otherwise give the inline
   frame its full-screen overlay style. The overlay rules are gone: inline mode makes no overlay frame or loader. No
   new host: the frame is `buy.paddle.com` as before.
