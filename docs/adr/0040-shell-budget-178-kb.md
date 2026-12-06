# ADR 0040 — The app shell budget is 178 KB gz

- **Status:** Proposed (awaiting the owner's check; the path the owner agreed in the [list covers spec](../specs/2026-11-23-list-covers-design.md)
  §4.7, 2026-11-23: a lever first, then, if still over, a raise by an ADR with the measured figure; the raise awaits the
  owner's check with the branch). Amends [ADR 0038](0038-shell-budget-177-kb.md) (177 KB) and §12.1 of the
  [foundation design](../specs/2026-11-11-foundation-design.md) (the "App shell JS" row).
- **Context:** list covers ([spec](../specs/2026-11-23-list-covers-design.md)), branch `feat/list-covers`.

## Context

`main` measures **176.83 KB gz** of 177 (ADR 0038, after list multi-selection). List covers keep their surfaces lazy:
the picker (the `cover-picker` chunk), its host under the list's row (the hosts chunk) and the Appearance row (the
settings chunk, 11.55 of 12 KB) add nothing to the shell. What cannot be lazy is what renders at boot or answers in the
same frame: the generated `List.cover` / `UserSettings.sidebar_covers` / `COVER_SOURCE_NONE` descriptors, `shownCover`
and `ownCover` (read by every card, bar and row), the row markup of the two looks (the thumbnail capsule, the count
slot) and five command definitions (`list.pickCover`, `list.setCover`, `list.removeCover`, `task.useListCover`,
`settings.sidebarCovers`, which `⌘K`, the menus and the registry need at start). With them the shell is
**177.80 KB gz** (177,798 B), 798 B over.

No lever fits. Measured: with the five command definitions taken out of the registry altogether (a behaviour change,
not a candidate: it only bounds what moving their bodies to a lazy chunk could save) the shell is still **177.38 KB**,
380 B over; their titles, `when` and argument checks would have to stay in the shell in any case. The rows' CSS is not
in the measured files (`app-*.js`, `ui-*.js`).

## Decision

1. **The app shell budget is 178 KB gz** (`web/.size-limit.json` "app shell"), enforced by `make check` as before.
2. **The lazy-chunk discipline stays** (ADRs 0019 to 0038, unchanged): a new surface or rare action is a lazy chunk
   preloaded at idle; only what must answer in the same frame or is read on every render lives in the shell.

## Consequences

- About 0.2 KB of shell headroom: the next feature that adds to the shell either cuts or raises again.
- Nothing changes at runtime: the limit is a check, not code.
