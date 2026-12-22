# ADR 0088 — Pay once: a year pass and Lifetime, no new subscriptions

- **Status:** Accepted (owner approved the spec 2026-12-21).
- **Context:** [Pay once spec](../specs/2026-12-21-pay-once-pricing-design.md). Amends the
  [billing spec](../specs/2026-12-04-billing-design.md) §5.5, §5.7 and §5.8; keeps ADR 0064's mechanics.

## Context

Most of todopia's buyers are ordinary people, not businesses. The pricing they met was a seven-tier ladder chart, a
seat bar, the competitors' maths, a trial and two Pro subscriptions: four ways to pay that nobody understands at a
glance. A subscription is also what todopia's buyers are tired of, the trial already does what a monthly plan does
("try it for a little money"), and one-time cash matters more now than slow monthly revenue. Paddle's fee
(5% + $0.50) takes about 13% of a $5.99 month.

## Decision

1. **14 days free without a card, then pay once:** a **year pass, $29 USD one-time**, or **Lifetime** at the ladder's
   price (unchanged: $49, +$10 every 25 sales, capped at $149, 500 founders). No subscription is sold any more.
2. **The year pass is a one-time Paddle catalog purchase** (product `year-pass`), never a subscription cancelled at
   once: Paddle's checkout, receipt and mail must say "one-time payment".
3. **A new plan value, `PLAN_YEAR_PASS = 6`**, not `PRO_YEARLY` with `renews` false: the clients must not offer a
   subscription's resume for a pass.
4. **Passes stack and never lose a paid day:** each starts at the later of its payment and the end of the access paid
   before it (earlier passes, a subscription's paid period) and lasts a calendar year (UTC). A pass bought in the
   trial starts at payment. Lifetime during a pass costs its full price; Lifetime wins.
5. **A pass ends like a trial** (ADR 0064): readable, exportable, edits held, the paywall offers Lifetime and another
   year. Mail goes 7 days before the end of access and at it, never at an inner pass's end.
6. **Existing subscriptions keep renewing**, cancelling and switching until their owners cancel; a renewing subscriber
   cancels before buying a pass, and a resume is refused once a pass is paid. Pro's prices stay in Paddle for them.
   *Amended 2026-12-22:* no account was on a Pro subscription, so the web app dropped their screens (the switch, cancel,
   resume and portal, `billing.manage`). The server keeps its routes, its webhooks and the plan values.

## Consequences

- The pure access computation gains the pass chain; `billing_purchase` gains the product `year-pass`, whose
  `created_at` is Paddle's `occurred_at` (the payment's time, so a webhook replayed days later starts the year at
  payment). A pass gets the paid storage quota.
- An old Android build reads the new plan as unspecified (can edit); the server holds its edits once a pass ends.
- An old cached web client that asks for a Pro checkout gets `409 plan_retired`, never a $29 checkout.
- The landing, the compare pages, the structured data and the mail tell the same two-option story.
- The paywall's lazy chunk grew with its new layout and the mascot: `billing` 12.5 KB, `billing bar` 2.6 KB (ADR 0065,
  amended).
