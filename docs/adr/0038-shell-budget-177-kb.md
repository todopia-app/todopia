# ADR 0038 — The app shell budget is 177 KB gz, the settings chunk 12 KB

- **Status:** Accepted (owner, 2026-11-22: "Да, поднять" ("Yes, raise it"), on the choice between a raise and trimming the TickTick
  import's shell footprint). Amends [ADR 0036](0036-shell-budget-176-kb.md) (176 KB) and §12.1 of the
  [foundation design](../specs/2026-11-11-foundation-design.md) (the "App shell JS" row).
- **Context:** the TickTick import ([spec](../specs/2026-11-22-ticktick-import-design.md)), branch `feat/ticktick-import`.

## Context

ADR 0036 left about 0.17 KB of headroom and said the import must live in lazy chunks. It does: the section, the client,
the wording and the undo's step are lazy chunks (the `import` chunk measures 5.99 KB gz at the end of Task 8, its limit 8 KB; nothing of them in the shell). What cannot be lazy
is the registration: the two command definitions (`import.open`, `import.undo`, which `⌘K` and the registry need at
start), the `SETTINGS_SECTIONS` entry and the lazy step's loader. `main` alone measures **175.83 KB gz**; with them the
shell is **176.06 KB**, 56 B over.

No trim fits. Measured: the section entry without its `words` 176.03 KB; also without the undo's `cancelled` fallback
(a failed chunk load would then reject the command's `done`) 176.01 KB; also with `import.undo`'s `when` reduced to its
argument check (undo available without an engine, a behaviour change) 176.001 KB: still 1 B over.

The settings chunk grows from 11.39 KB (main alone) to **11.51 KB** of 11.5: the lazy section's `{#await}` block and its
loader in `SettingsScreen` (about 130 B). Folding Import into Storage's block would fit (11.49 KB) but makes Storage take
props it does not use, to save 20 B of headroom.

## Decision

1. **The app shell budget is 177 KB gz** and **the settings chunk's 12 KB** (`web/.size-limit.json` "app shell" and
   "settings"), enforced by `make check` as before.
2. **The lazy-chunk discipline stays** (ADRs 0019 to 0036, unchanged): a new surface or rare action is a lazy chunk
   preloaded at idle; only what must answer in the same frame or is read on every render lives in the shell.

## Consequences

- About 0.94 KB of shell headroom, and about 0.5 KB in the settings chunk.
- Nothing changes at runtime: the limits are checks, not code.
