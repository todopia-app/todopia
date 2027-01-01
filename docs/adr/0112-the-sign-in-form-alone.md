# ADR 0112 — The sign-in form stands alone

- **Status:** Accepted (owner, 2027-01-01: the game moves to another product of his). Supersedes
  [ADR 0092](0092-surf-beside-the-sign-in-form.md). Amends the M1b spec §6 (the signed-out screens) and the budgets in
  `web/.size-limit.json`.

## Context

From 2026-12-22 the sign-in screens had a surfing game on their left: a layer of its own, a second inline script, a picture
before the app, and three.js for whoever could play. The owner takes the game to another product.

## Decision

- **The game goes whole:** `lib/surf`, its stage, its pictures, its script and the script's hash in both Caddyfiles, its chunks.
- **Nothing takes its place.** At every width the form stands alone in the middle of the page, as it did below 60 rem. No
  picture, no panel, no card.
- **The page before the app is the same empty page** in the theme's background (the theme boot), so nothing flashes. The
  stylesheets are back in the head. The sign-in screens load no three.js.
- **What ADR 0092 decided about the form stays:** it says what todopia does, sign in and sign up are one screen, the email's
  fields open in place, and two days of a calendar under it lead to the landing with the visit's attribution. The trial and
  the landing are the cloud's (`GET /api/auth/providers` says `trial`). The first task of those two days is a picture like the
  others: it no longer ticks itself off.

## Consequences

The budgets: `surf` (39.75 KB) is gone, `mascot` 162.75 → 162 KB (the game used more of three.js), `auth` 9 → 8 KB; the
`app shell` keeps its limit, 0.25 KB above its size. On a desktop the sign-in page fetches 481 KB instead of 727 KB. The best
score a device kept (`tp.surf.best`) stays in its storage, unread: a few bytes are not worth code on every start.
