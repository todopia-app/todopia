# ADR 0092 — A game beside the sign-in form

- **Status:** Superseded by [ADR 0112](0112-the-sign-in-form-alone.md) (2027-01-01: the game is gone, the form stays).
  Was: Accepted (owner, 2026-12-22: "Встраивай"). Amends the M1b spec §6 (the signed-out screens), and the
  `app shell`, `auth` and `mascot` budgets in `web/.size-limit.json`.

## Context

The signed-out screens were a card on an empty page, and on a slow line a black page before it: two seconds at 4 Mbit/s. The
owner asked for something that holds the eye, and chose a surfing game from sketches of five.

## Decision

- **Beside the form, never instead of it.** From 60 rem the surf has the left, the form a quiet panel of 32 rem on the
  right, without a card or lines. Below that the form is alone and nothing of the surf is fetched.
- **The picture comes first.** An inline script on the sign-in paths paints a blurred thumbnail with the HTML itself; the
  sharp picture follows with its water moving; the game takes over at that frame. The stylesheets move below it, so they
  hold back only the app. A device that knows its account sees none of it.
- **The game is lazy** (`surf`, 39.75 KB, and the mascot's three.js), loaded when the page is idle. A machine without a real
  GPU, with reduced motion or data saving keeps the picture. The rest get the quality they can draw.
- **The rider is todopia's mascot** of `lib/mascot`, glass and all, with legs, in the colours of the scheme; the picture
  before the game comes in both. No instructions on the picture: the mouse steers, and the rest is found by playing.
- **A layer of its own** (`lib/surf`, rank 3, above `mascot`), its words in `features/auth`.
- **CSP:** the script is allowed by its sha256 beside the theme boot's; its styles go through the CSSOM, so `style-src`
  stays `'self'`.
- **The page explains the product** (owner, 2026-12-22: it will be shared as a link to the game). Whoever came to play
  can start with one click or look first. The heading and one line say what todopia does, the ways in follow (Google,
  GitHub, the email, whose fields open in place), the trial's terms stand under the buttons, and under the form two days of
  a calendar lead to the landing with the visit's attribution. Its first task, "Learn to surf", ticks itself off after a
  ride. Sign in and sign up are one screen. The form lost its card below 60 rem too, and the "How did you hear" line.
- **The trial and the landing are the cloud's.** `GET /api/auth/providers` says `trial`; a self-hosted server shows neither.
- **No leaderboard.** The best score stays on the device. A shared table needs a server part and its own spec.

## Consequences

The budgets: `auth` 6 → 6.5 KB for the surf, then → 9 KB for the form's new look and the week under it, `mascot` 162 → 162.75 KB (more of three.js is used), `app shell` 210.75 → 211 KB
(letting the splash go, 0.3 KB), then 211.25 KB (the hashes of the chunks' names move it by tens of bytes from build to build). The game is not a command: signed out there is no registry. A real weak laptop was not at
hand: the levels were tuned on an M5 by drawing each frame up to 30 times.
