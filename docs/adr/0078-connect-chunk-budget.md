# ADR 0078 — The `connect` chunk budget is 5 KB gz (the centred connect card)

- **Status:** Accepted (owner, 2026-12-16: "do everything yourself and deploy"). Amends
  [ADR 0073](0073-shell-budget-consent-route.md) decision 2 (`connect` 4.5 KB).
- **Context:** `804f8b5d` redrew the consent page as a centred connect card (the assistant's mark and todopia's logo
  bridged by dots, the grants in one inset box, Cancel / Allow as two columns, the `xs` dialog width): markup and CSS
  of an approved design, all inside the lazy `connect` chunk. It left `connect` at 4.86 KB gz over its 4.5 KB limit,
  so `pnpm size` (`web-build`, CI and `make check`) failed on `main`.

## Decision

The `connect` budget is **5 KB gz** (`web/.size-limit.json`): 4.86 KB measured, rounded up to the next 0.5 KB, as
ADR 0073 set it. The app shell is untouched: the card's code is the lazy chunk's.

## Consequences

- About 0.14 KB of headroom in `connect`; a larger consent page needs a cut or its own ADR.
