# ADR 0060 — The app shell budget is 194 KB gz (the 2026-12-01 test fixes)

- **Status:** Accepted (the owner's yes, 2026-12-01: "Raise to 194 KB"; the limit in `web/.size-limit.json` is
  194 KB). Amends [ADR 0058](0058-shell-budget-onboarding.md) (193.5 KB) and §12.1 of the
  [foundation design](../specs/2026-11-11-foundation-design.md) (the "App shell JS" row).
- **Context:** making `main`'s `make check` green before the launch, branch `claude/fix-main-tests-ab97ac`.

## Context

Three flakes of `main`'s suite were real defects of the shell, fixed in the shell itself:

- **The app mounted before its stylesheets (WebKit).** `index.html` lists the module script before the stylesheets
  (Vite's order) and WebKit can run it first on a reload under load: the ribbon measured a canvas without width, its
  first scroll was clamped to 0 and the calendar opened on the wrong week. `main.ts` now awaits the stylesheet links
  (`app/styles-ready.ts`).
- **A period lost on quick `→` presses.** A rest armed by the last scroll fell due before a late-starting smooth jump
  moved, unpinned its path and ended the run of jumps. `Ribbon` now lets such a rest wait for the jump
  (`jumpFrom`, at most 1 s).
- **Search answered from a stale index** (the nightly fixer's commits): a query now flushes the frame queue first,
  `archiveIndexed` waits for queued archive rows, and an early flush leaves one chain of frames.

Measured with `size-limit` after `pnpm build`:

| Step | App shell |
|---|---|
| `main` (`f44a4e42`, ADR 0058) | 193.43 KB |
| the fixes as written | 193.69 KB (+0.26 KB) |
| the fixes in fewer bytes | **193.61 KB** (+0.18 KB; 0.11 KB over 193.5 KB) |

None of it can be a lazy chunk: the stylesheet wait runs before anything mounts, the rest guard is in the ribbon's
scroll handling, and the search client is the shell's.

## Decision

1. **The app shell budget is 194 KB gz** (`web/.size-limit.json` "app shell"), enforced by `make check` as before.
2. **The lazy-chunk discipline stays** (ADRs 0019 to 0059, unchanged).

## Consequences

- About 0.39 KB of shell headroom: the next feature that touches the shell will need cuts or its own ADR.
- `feature/localization` (its own ADR 0059) raises the shell budget too, from the same 193.5 KB base: whichever merges
  second sums the two raises (its delta on top of the other's ceiling), not the larger of the two limits.
