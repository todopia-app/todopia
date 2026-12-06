# ADR 0013 — Command variants

- **Status:** accepted 2026-11-15 (M4 brainstorm finding 3, M4a design approved by the owner);
  amends §8.1 of the foundation design (the `Command` interface and what `⌘K` lists).
  Decision 2's subject source and the shortcut seam in Consequences are amended by
  [ADR 0015](0015-selection-and-key-bindings.md) (proposed, M4c).
- **Context:** [M4a spec](../specs/2026-11-15-m4a-command-palette-design.md) §4.1, §4.4, §5.2;
  [M4 brainstorm decisions](../specs/2026-11-15-m4-keyboard-layer-decisions.md) §2–§3;
  root `AGENTS.md` invariant 2.

## Context

Foundation §8.1 says the `⌘K` palette lists the commands of the registry, and invariant 2 says a
setting that is not a command does not exist. Many commands take arguments: `settings.weekStart
{day}`, `settings.timeFormat {format}`, `calendar.setDays {n}`, `sidebar.groupBy {by}`,
`task.setPriority {id, priority}`. The registry maps an id to one command; nothing says which
argument sets a command can be run with, so a palette could only list the `void` commands, and
"Week starts on Monday" — a setting — would be unreachable from `⌘K`. Menus have this knowledge,
but each menu hard-codes its own entries.

The same gap shows for task commands: `task.toggleDone {id}` needs a subject. Until the selection
arrives (M4c), the only subject is the task open in the editor.

## Decision

1. **`Command` gains an optional `variants(ctx): readonly Args[]`** — the argument sets the
   command offers right now. A list UI (the palette; later any other) shows one row per variant,
   titled by `title(ctx, args)` and present only while `when(ctx, args)` holds; choosing a row runs
   the command with those args. A command without `variants` is offered once when its arguments
   are `void`, never otherwise.
2. **The subject of a task command is a variant source too.** Task commands answer `[{id}]` (or
   `{id, priority}` × 4, …) for the open editor's task, and nothing when no editor is open. M4c
   changes that source to the selection; the field and the palette do not change.
3. **`variants` must be cheap:** it runs at every palette open, so it enumerates a small fixed set
   or the current subject, never a scan of the store. Entities with their own palette section
   (lists, tasks from the search index) are not variants.

- **Why:** the registry stays the only source of what can be done — the palette, and later the
  cheat sheet or any command list, derive from it — and a setting stays one command with an
  argument instead of becoming one command per value.
- **Rejected:** one `void` command per value (`settings.weekStart.monday`, `calendar.days3` …: the
  registry grows by every value, the ids encode a choice, and the menus and the settings screen
  would need to map values back to ids); a palette-side table of argument sets (a second source of
  truth beside the registry, which invariant 2 exists to prevent).
- **Cost:** a command's offered arguments live in two places in its definition (`variants` and
  `when` must agree; `when` stays the authority, a variant it refuses is not shown), and a
  current-value row ("Week starts on Monday" when it already does) is offered and does nothing,
  as in today's menus.

## Consequences

- The runner exposes `variants(id)` (evaluated with its context) and `ids()` (registry order);
  menus may adopt `variants` later instead of their hand-written entries, but nothing forces it.
- Shortcuts still run a command with no arguments (`handleKey`); a shortcut with arguments
  (e.g. `1` → priority High on the selection) would need the keymap to carry arguments, a seam
  for M4c, not this ADR.
- Foundation §8.1 points here.
