# ADR 0095 — The welcome tour plays the live demo, in a chunk of 5 KB

- **Status:** Accepted (owner, 2026-12-23, for the tour; the budget is the builder's call). Amends the
  [onboarding design](../specs/2026-11-30-onboarding-design.md) and the "onboarding" limit in `web/.size-limit.json`.

## Context

The first welcome tour was twelve cards with recorded clips. The landing has since replaced its own clips with the real app playing
short scenes (`/app/demo#scene=<id>`), which works better and cannot fall behind the app. The onboarding spec had rejected live demos in
the modal as heavy and fragile; the scenes now run for every visitor of the landing.

## Decision

- The tour is the landing's window in a modal: the same tabs, words and times, the same demo in a frame.
- It is only to be watched. On the landing a press hands the demo to the visitor; here a person would take the demo's tasks for theirs.
- The feature keeps its own list of scenes and its own framing, compared with the landing's by a test: a feature cannot import the landing,
  and the landing's script is not changed for this.
- The old cards, their clips and the script that recorded them are deleted. `onboarding_pending` keeps its meaning, so no account that has
  closed the first tour sees the new one by itself.
- The self-host's policy lets its own origin frame `/app/demo`, as production's does.
- The lazy "onboarding" chunk is 4.85 KB, 1.4 KB of it the tabs' icons. Its limit goes from 4 KB to 5 KB. The app shell does not grow.

## Consequences

- A tour loads the app a second time, in a frame, from files the browser already has. Only an account that opens the tour pays for it.
- A change to the landing's window fails `scenes.test.ts` until the tour follows.
