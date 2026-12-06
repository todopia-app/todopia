# ADR 0054 — The app shell budget is 186 KB gz (the top bar's controls and the app's tooltip)

- **Status:** Accepted (the owner, 2026-11-30: "merge without make check", the merge measured 2 B over). Amends
  [ADR 0053](0053-shell-budget-185-kb.md) (185 KB) and §12.1 of the
  [foundation design](../specs/2026-11-11-foundation-design.md) (the "App shell JS" row).
- **Context:** the merge of `polish/tooltips` (stacked on `polish/topbar-controls`) into `main` at `ff80f4db`.

## Context

`polish/topbar-controls` reworked the top bar's right corner (the gear opens the settings, a quiet ⌘K button, the
Theme button's palette icon and the `layers` icon, the sidebar's toggle at the bar's edge with `IconButton`'s
`active`, the motto centred on the window by a measured spacer, keys in the tooltips). `polish/tooltips` replaced the
native `title` with the app's own tooltip. Measured with `size-limit`:

| Step | App shell |
|---|---|
| `main` before (`b3023c2c`) | 184.01 KB |
| `polish/topbar-controls` (`5496194d`) | 184.8 KB |
| `polish/tooltips` (`76e56b2a`) | 184.98–185.00 KB |
| merged with `main`'s mascot fix (`ff80f4db`) | **185.002 KB** (2 B over) |

The levers taken: the tooltip itself is a lazy chunk installed at idle (1.32 KB gz, its own budget 1.5 KB), and the
key formatting of the tooltips moved into it, so the shell keeps only raw `commands.keyFor` calls. What stays in the
shell is the top bar's own markup and the motto's measured centring (it lays out the first frame).

## Decision

1. **The app shell budget is 186 KB gz** (`web/.size-limit.json` "app shell"), enforced by `make check` as before.
2. **The lazy-chunk discipline stays** (ADRs 0019 to 0053, unchanged).

## Consequences

- About 1 KB of shell headroom.
