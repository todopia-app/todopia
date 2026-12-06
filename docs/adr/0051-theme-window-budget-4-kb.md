# ADR 0051 — The theme window's budget is 4 KB gz, the settings chunk's 13.5 KB

- **Status:** Accepted (owner, 2026-11-30: "Yes, raise", on the choice between a raise and trimming the redesigned
  theme window's tiles). Amends [ADR 0049](0049-shell-budget-183-kb.md) (the settings chunk's 12.5 KB) and the
  "theme window" entry of the [themes plan](../plans/2026-11-21-themes-foundation.md) (3 KB).
- **Context:** the theme window's redesign (owner's A/B round, 2026-11-30; [themes spec](../specs/2026-11-21-themes-design.md),
  The theme window), branch `polish/theme-picker`.

## Context

The picker's tiles became samples of each theme in its own tokens: "Aa" in its font, today's mark, one card with its
edge and checkbox, in the theme's own corners; ☀︎ / ☾ badges and group headers; and in Match system a note with "Turn
on now" after a pick for the scheme not on screen. The shared `theme-picker` chunk is in two budgets, "theme window"
(with `theme-window-*.js`) and "settings" (Settings → Appearance holds the picker).

`main` measures 2.82 of 3 KB (theme window) and 12.33 of 12.5 KB (settings). The redesign measured 3.98 and 13.49 KB.
Trimmed: each tile keeps only its font's first family (the fallbacks are the theme on screen's) and one list colour
instead of three: 3.78 and 13.3 KB. What is left is the feature itself (the tile data's font, shape and ink, the
sun and moon icons, the note), about 0.95 KB gz; trimming further would take a part of the design away.

## Decision

1. **The theme window's budget is 4 KB gz** and **the settings chunk's 13.5 KB** (`web/.size-limit.json` "theme window"
   and "settings"), enforced by `make check` as before.
2. The picker stays a lazy chunk preloaded at idle; the app shell is unchanged.

## Consequences

- About 0.2 KB of headroom in each.
- Nothing changes at runtime: the limits are checks, not code.
