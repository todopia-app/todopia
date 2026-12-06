# ADR 0049 — The app shell budget is 183 KB gz, the settings chunk's 12.5 KB

- **Status:** Proposed (awaiting the owner's check with the branch; the path of ADR 0040: a lever first, then, if still
  over, a raise by an ADR with the measured figure). Amends [ADR 0046](0046-shell-budget-182-kb.md) (182 KB),
  [ADR 0038](0038-ticktick-import.md) (the settings chunk's 12 KB) and §12.1 of the
  [foundation design](../specs/2026-11-11-foundation-design.md) (the "App shell JS" row).
- **Context:** app icons per theme ([spec](../specs/2026-11-29-app-icons-design.md)), branch `polish/app-icons`.

## Context

`main` (`6033e969`) measures **181.72 KB gz** of 182. App icons keep their surfaces lazy: the module that picks an
icon and sets the tab and touch icons (`ui/theme-icon`) is a chunk of its own that `Shell` loads after it mounts, and the
Appearance tiles live in the settings chunk. What stays in the shell is what every setting costs: the generated
descriptor of `enum AppIcon` and `UserSettings.app_icon`, the preference's reading and its builder (`model/settings`) and
the `settings.appIcon` command (its title, `when` and variants answer `⌘K` at once). Measured (`pnpm size`): the shell
**182.26 KB** (+0.54 KB); the settings chunk **12.3 KB** of 12 (+0.3 KB: the three tiles and their radio-group keys).

The levers taken: the applier out of the shell (−0.2 KB; its file named `theme-icon`, since the budget's `app-*.js`
glob counts any chunk named `app-…` as shell), the command's keywords cut to three (−0.03 KB).

## Decision

1. **The app shell budget is 183 KB gz** (`web/.size-limit.json` "app shell").
2. **The settings chunk's budget is 12.5 KB gz** (`web/.size-limit.json` "settings").
3. **The lazy-chunk discipline stays** (ADRs 0019 to 0046, unchanged).

## Consequences

- About 0.7 KB of shell headroom and 0.2 KB in the settings chunk.
- Nothing changes at runtime: the limits are checks, not code.
