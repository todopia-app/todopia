# ADR 0028 — The app shell budget is 169 KB gz

- **Status:** Accepted (owner, 2026-11-20: took UX polish 3 item 1 with the raise to 169 KB proposed alongside it).
  Amends [ADR 0027](0027-shell-budget-168-kb.md) (168 KB) and §12.1 of the
  [foundation design](../specs/2026-11-11-foundation-design.md) (the "App shell JS" row).
- **Context:** the UX polish pass 3 (branch `polish/ux-polish-3`, 2026-11-20).

## Context

ADR 0027 set the shell (the JavaScript loaded before the first screen, excluding lazy chunks) at ≤ 168 KB gz; `main`
measured **167.95 KB** after the UX polish pass 2. The pass 3's first item is the day progress choice: a synced
preference `user_settings.day_progress_today_only` (proto field 17, migration 00021; off by default = a ring on every
day with tasks), its codec field, `model/settings` `setDayProgressTodayOnly`, the ⌘K command `calendar.dayProgressDays`
("Day progress: every day" / "Day progress: today only") and the date cells' `quiet` state (a hidden, still mounted
ring on a day other than today until it closes, so closing it pops and cues the fanfare).

With it the shell measured **168.16 KB gz**: 155 B over.

Tried: the command without keywords and with one template title (saved 3 B); the ring's state kept local before the
owner asked for it synced (still 122 B over). The rings render at the calendar's first paint and the command is in the
registry the shell builds, so neither can move into a lazy chunk without the rings or the palette row showing late.

## Decision

1. **The app shell budget is 169 KB gz** (`web/.size-limit.json` "app shell"), enforced by `make check` as before.
2. **The lazy-chunk discipline stays** (ADRs 0019, 0024, 0026, 0027, unchanged).
3. **Each milestone still states its shell target and a stop line**; the figure is reported against 169 KB from now on.

## Consequences

- The shell is about 168.16 KB gz at this decision: about **0.8 KB of headroom**.
- The next raise needs an ADR again: the owner's decision, with the trims already tried listed here and in ADRs 0019,
  0024, 0026 and 0027.
- First load grows by about 0.2 KB gz over ADR 0027's limit; warm starts are unaffected (the shell is cached).
