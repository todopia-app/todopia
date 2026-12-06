# Founding ladder on the landing — design (2026-12-01)

> Amends `2026-11-24-landing-design.md` (its "pricing conversion pass": the Founding card at $79 for the first 500).

## Why

The owner's goal: earn money from todopia **and** keep its users glad they paid. The landing today sells a free
sign-up: the hero's one button is Continue with Google with "Free forever.", and the sale waits for the 14-day Pro
trial inside the app. The Founding Lifetime ($79, 500 spots) is the third card at the bottom of the page, with no
reason to buy it today.

The owner's reference is localseo.to's price ladder (the price rises after every few sales; past tiers struck out,
the next one shown). It turns "buy later" into "the earliest buyers pay least", and that is honest pressure.

Traffic will come slowly, not in a launch-day wave: YouTube (warm — viewers who know the maker, the likeliest
buyers), SEO (cold — strangers who must try first), Product Hunt (a lottery), a little X advertising. So the page
serves both: the first screen still invites a try, and a warm visitor gets a straight path to the lifetime.

## Goals

- A warm visitor sees the offer in the first screen and reaches its button in one click.
- The pricing section makes the lifetime the launch's main offer: the current price, the next one, the seats left in
  this tier, the ladder, why it is worth it, and the risk taken away.
- Every number on the page is true at the moment it is shown.

## Non-goals

- Billing, checkout, the live sales count's endpoint: the billing step (next). Until then the page shows the launch
  state ($49, 25 of 25 left).
- The in-app paywall at the end of the trial. It will offer the same ladder (one offer everywhere), in the billing
  step's spec.
- Changing the hero's copy, the demo or the theme swatches (owner decisions stand).

## Anti-goals (the failures even if it works)

- **No countdown timer and no date deadline.** With slow traffic a date expires unseen or gets extended, and an
  extended deadline is a lie (a banned practice in the EU, and it costs trust).
- **No fake scarcity.** "N left", "founders so far" and the tier come only from real sales. While billing does not
  exist the page shows the honest launch state, never a made-up mid-ladder state.
- **No lifetime without an end.** It closes after 500 founders, so the subscription stays the business.

## Approaches (chosen with the owner, mockups 2026-12-01)

Offer in the first screen:
- **A — a pill over the h1** (localseo's): `● 25 left at $49 · then $59 →`, a link to `#pricing`. **Chosen**: it
  reads as part of the story and leaves the demo its height.
- B — a full-width strip over the top bar. Rejected: it reads as an ad and takes height from the demo.

Pricing section:
- **A — lifetime first** (localseo's): a big founding card with the ladder beside "Everything in Pro, forever" and
  "The maths"; Free and Pro as a compact row under it. **Chosen**: the ladder, the maths and the guarantee need room.
- B — three cards with Founding in the middle, the ladder as a row of chips. Rejected: the ladder loses its "the
  first pay least" effect.

## The ladder [agent; the owner tunes the numbers]

- Starts at **$49**, **+$10 every 25 sales**, the price caps at **$149** (tier 11 onwards), **500 founders** in all;
  then the lifetime closes and the page goes back to Free / Pro. One config object holds the numbers.
- State from one number, `sold`: tier `= min(floor(sold / 25), capTier)`, price `= 49 + 10 × tier` (capped), left in
  this tier `= 25 − sold mod 25` (at the cap: `500 − sold`), closed when `sold ≥ 500`. A pure function, unit-tested,
  later shared with the billing step, which charges the price the server computes at checkout, never the page's.

## The page

**Hero pill** over the h1: a green dot, `25 left at $49` (bold), `· then $59` (muted), `→`. A link to `#pricing`.
Gone when the lifetime is closed.

**Pricing section** (`#pricing`):
- Eyebrow "Founding lifetime", h2 "$49 once. The price goes up $10 every 25 sales" (from the state).
- Left, the founding card: the price ("$49 once"), "Next: $59"; a bar of 25 segments, the sold ones filled;
  "● 25 of 25 left at $49"; the ladder chart (seven bars: past tiers struck out and "Gone", the current one outlined
  "Now", then "Next", "Later", the last "$149 · Last"); "N founders so far. Nobody after you gets $49." (with no sales
  yet: "Be one of the first 25."); [Get lifetime — $49 →] → `/app/signup?plan=lifetime`; "One payment. Pro forever.
  When these 25 go, it's $59."; the guarantee box "30-day money back, no questions. Live with it for a month. Not for
  you? Email me and you get every dollar back."
- Right: "Everything in Pro, forever" (Pro's list plus every future theme and update, Web, Android and iOS); "The
  maths": TickTick Premium for 5 years, Todoist Pro for 5 years (struck out), todopia Pro yearly for 5 years, the
  founding lifetime once (green). Competitors' prices are re-checked before launch and dated as the page's other
  comparison is.
- Under them a compact row: Free ($0 forever, [Start free], 14 days of Pro included) and Pro ($2.50 a month billed
  yearly, or $3.99 monthly, [Get Pro]).
- When closed: the section is today's Free / Pro (no founding card), the pill gone.

**Elsewhere on the page:** the FAQ's Founding answer and the head's structured data move from "$79, 500 spots" to the
ladder (the structured data as a price range, $49–$149, so it never goes stale); the "Subscription fatigue" row in
`web/src/landing/AGENTS.md`.

## Constraints

- The page works without its scripts: the markup carries the launch state; a small landing module fills in a later
  state when the billing step gives it a count. No count source exists yet, so nothing fetches today.
- Style is the landing's own (Inter, Default Light / Dark tokens, `.eyebrow`, `.button`, 20 px cards); works in both
  schemes and on phones (the two columns stack; the ladder stays seven bars).
- Tests: the ladder function's unit tests (launch, mid-tier, a tier boundary, the cap, closed); the landing e2e
  checks the pill links to the pricing, the founding card's button goes to `/app/signup?plan=lifetime`, and the FAQ
  still matches the structured data.

## Left to the builder

Exact spacing and phone layout, the chart's bar heights, the pill's look in light mode, the module's name, copy
polish within the lines above.
