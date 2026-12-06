# ADR 0061 — The app shell budget is 194.5 KB gz (sidebar Collapse all / Expand all)

- **Status:** Accepted (the owner's yes, 2026-12-02; the limit in `web/.size-limit.json` is
  194.5 KB). Amends [ADR 0060](0060-shell-budget-test-fixes.md) (194 KB) and §12.1 of the
  [foundation design](../specs/2026-11-11-foundation-design.md) (the "App shell JS" row).
- **Context:** porting Android's Tasks screen "Collapse all" / "Expand all" button to the web
  sidebar's Lists header (`sidebar.toggleCollapseAll`).

## Context

The Lists header gained the Collapse all / Expand all button beside `⋯`, matching Android
(`CollapseAll.kt`, `TasksScreen.kt`) and iOS (`CollapseAll.swift`, `TasksScreen.swift`). It folds
every live task with subtasks and every group of the current grouping at once, or opens them all
when every one is folded, and is also registered as the `sidebar.toggleCollapseAll` command for
`⌘K`.

Measured with `size-limit` after `pnpm build`:

| Step | App shell |
|---|---|
| `main` (ADR 0060) | 193.61 KB |
| Collapse all as first written | 194.50 KB (+0.89 KB) |
| Tightened (`collapse-all.ts`, compact icon paths, `commands.title`) | **194.41 KB** (+0.80 KB; 0.41 KB over 194 KB) |

The button renders in the sidebar header on the first frame, so its icons (`chevrons-down-up`,
`chevrons-up-down`), command definition, state check and view helper belong in the shell; lazy-loading
the click handler alone would add chunk-loader boilerplate for negligible savings.

## Decision

1. **The app shell budget is 194.5 KB gz** (`web/.size-limit.json` "app shell"), enforced by `make check` as before.
2. **The lazy-chunk discipline stays** (ADRs 0019 to 0060, unchanged).

## Consequences

- About 0.09 KB of shell headroom; the ceiling remains tight enough to catch accidental shell imports.
