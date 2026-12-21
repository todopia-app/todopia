# ADR 0052 — The app shell budget is 184 KB gz, the settings chunk's 14 KB (the app mascot)

- **Status:** Accepted (the owner merged the branch, 2026-11-30; the path of ADR 0040: a lever first, then, if still
  over, a raise by an ADR with the measured figure). Amends [ADR 0049](0049-shell-budget-183-kb.md) (183 KB),
  [ADR 0051](0051-theme-window-budget-4-kb.md) (the settings chunk's 13.5 KB) and §12.1 of the
  [foundation design](../specs/2026-11-11-foundation-design.md) (the "App shell JS" row).
- **Context:** the 3D theme mascot in the top bar ([spec](../specs/2026-11-30-app-mascot-design.md)), branch
  `feature/app-mascot`, merged with `main` after app icons (ADR 0049) landed there.

## Context

`main` with app icons (`feba53cb`) measures **182.40 KB gz** of 183. The mascot keeps its weight lazy: three.js, the
engine and the default themes are the `mascot-core` chunk (159 KB gz, its own budget), every other theme a
`mascot-theme-<id>` chunk, and the component that plays (`AppMascot`) a chunk the shell loads at idle while Mascot is
on. What cannot be lazy is what answers at boot or in the same frame. Measured per step of the branch before the merge
(`pnpm size`, "app shell", on its own base 181.84 KB):

| Step | Added |
|---|---|
| the move to `lib/mascot` (Task 1) | — |
| the three settings' generated descriptors (Task 4) | 0.12 KB |
| the preferences and four command definitions: `⌘K` and the settings rows (Task 5) | 0.43 KB |
| the top bar's slot: the logo, the idle load of the lazy mascot, `play()` (Task 7) | 0.44 KB |

Merged with `main`: **183.44 KB gz** (+1.04 KB on `main`'s 182.40).

The levers taken: the component that plays and everything it needs (the geometry, the state machine, the engine's
handle) are lazy; only the slot that shows the logo stays. The others would trade the first frame or `⌘K` for bytes:
the commands' titles, `when` and variants must answer the palette at once, and the slot draws the logo at boot.

## Decision

1. **The app shell budget is 184 KB gz** (`web/.size-limit.json` "app shell"), enforced by `make check` as before.
2. **The mascot core has its own budget, 161 KB gz** (`web/.size-limit.json` "mascot", measured 159.0 KB).
3. **The settings chunk's budget is 14 KB gz** (`web/.size-limit.json` "settings"; 12.5 KB by ADR 0049, 13.5 KB on
   `main` after the theme window's sampled tiles): Appearance's Mascot group (two switches and the lighting control)
   brings it to 13.55 KB merged with `main` (`89eb4b52`); the shell measures 183.47 KB there.
4. **The lazy-chunk discipline stays** (ADRs 0019 to 0049, unchanged).

## Consequences

- About 0.56 KB of shell headroom: the next feature that adds to the shell either cuts or raises again.
- Nothing changes at runtime: the limit is a check, not code.

## Amended 2026-12-21

`mascot` (the `mascot-core` chunk) is **162 KB** gz (161.44 KB measured): the engine's `adore` expression
(`setAdoring`: a soft glow, sparkling catchlights and a lean), which the paywall's buy button calls (pay once, ADR 0088).
It stays lazy: loaded with a mascot, never at start.
