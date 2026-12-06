# ADR 0031 — The app shell budget is 171 KB gz

- **Status:** Accepted (owner, 2026-11-21: chose the raise to 171 KB over dropping the "Settings: …" rows).
  Amends [ADR 0029](0029-shell-budget-170-kb.md) (170 KB) and §12.1 of the
  [foundation design](../specs/2026-11-11-foundation-design.md) (the "App shell JS" row).
- **Context:** the settings polish (branch `polish/settings`, 2026-11-21), item C: settings from `⌘K`.

## Context

ADR 0029 set the shell at ≤ 170 KB gz. After the notes merge `main` measured **169.81 KB**. The settings polish's item C
adds, in the shell:

- the command `nav.settingsSection {section}`: one `⌘K` row per settings section ("Settings: Account" …), found by what
  the section holds ("password" → Account) and offered only for a typed query;
- `commands/settings-sections.ts`, the one list of the sections (titles, groups, search words) shared by the command
  and the settings dialog's nav, so the two cannot drift apart;
- per-variant keywords (`Command.keywords` may be a function of the arguments, `Commands.keywords(id, args)`) and the
  `searchOnly` flag, in the runner;
- the section in the route (`Route.section`), so a `⌘K` row switches the section of the open dialog too: the router's
  comparison, `Shell` and `SettingsHost` pass it on.

With it the shell measured **170.32 KB gz**: about 320 B over.

Tried first: the search words cut to the three sections whose content no command runs (Reminders, Account, Storage;
230 → 110 B over before the shared list); importing the list by path instead of through the `commands` barrel (no
change). Without the "Settings: …" command the rest still measured 215 B over. Two separate section lists (the
command's and the dialog's) cost about 0.2 KB less, but could drift. The registry and the router are built at first
paint, so none of this can be a lazy chunk without making `⌘K` or the route load in two steps.

## Decision

1. **The app shell budget is 171 KB gz** (`web/.size-limit.json` "app shell"), enforced by `make check` as before.
2. **The lazy-chunk discipline stays** (ADRs 0019, 0024, 0026, 0027, 0028, 0029, unchanged).

## Consequences

- The shell is about 170.3 KB gz at this decision: about **0.7 KB of headroom**.
- The next raise needs an ADR again: the owner's decision, with the trims already tried listed here and in the earlier ADRs.
- First load grows by about 0.5 KB gz over ADR 0029's limit; warm starts are unaffected (the shell is cached).
