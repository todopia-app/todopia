# ADR 0015 — The selection and key bindings with arguments

- **Status:** proposed 2026-11-16 (M4c, written overnight under the owner's standing authorization; the
  agent's decisions await the owner's review). Amends §8.1 and §8.3 of the
  [foundation design](../specs/2026-11-11-foundation-design.md) and decision 2 of
  [ADR 0013](0013-command-variants.md); closes ADR 0013's shortcut seam.
- **Context:** [M4c spec](../specs/2026-11-16-m4c-selection-design.md) §3–§5;
  [M4 brainstorm decisions](../specs/2026-11-15-m4-keyboard-layer-decisions.md) §5; the M3a plan's
  ruling P17; root `AGENTS.md` invariants 2–4.
- **Amended by [ADR 0017](0017-repeating-tasks-and-occurrences.md)** (M5b): the selection and the editor port carry
  an optional `occurrence` (a repeating task's occurrence date), and two UI ports join: `select({id, occurrence?})`
  and `ask({title, body, choices})`.
- **Amended by [ADR 0023](0023-multi-selection.md)** (multi-selection): decisions 3–5 — the selection is a set of
  items with a primary, set forms on the task commands close the seam of decision 5.

## Context

Foundation §8.3 gives single keys to actions on "the selected task" — `j` / `k`, `x`, `1 2 3 0`,
`Enter` / `Space`, `Backspace` / `Delete` — and §8.1 lets a command's `when` read "a task is selected".
No selection exists yet: the task commands take their subject as an argument (`task.toggleDone {id}`),
the palette supplies it from the open editor (ADR 0013 decision 2), and a shortcut runs its command
with no arguments, so `1` cannot mean "priority High on this task" (ADR 0013's seam; the same gap split
`calendar.view {view}` into three void commands, M3a P17).

Two more facts shape the answer. DOM focus cannot be the selection on its own: Safari focuses nothing on
a click and does not tab to buttons, and the palette and the editor take focus while they must keep
acting on the task. And `Enter` / `Space` already mean "activate" on every focused button.

## Decision

1. **Key bindings with arguments.** `Command` gains `keys?: readonly KeyBinding[]`, each
   `{shortcut, title, args(ctx)}`. When the key is pressed the runner evaluates `args(ctx)`:
   `undefined` means the key is not handled (its default stays); otherwise the command runs with those
   arguments through the ordinary path (`when`, the step, the undo entry). The registry checks every
   `shortcut` and every binding's `shortcut` for uniqueness together; `title` labels the binding in the
   cheat sheet when its arguments do not resolve. `Space` is a named key of the grammar. A plain
   `shortcut` stays for void commands. `calendar.view {view}` with the keys `d` / `w` / `m` replaces the
   three void view commands (P17 folded back).
2. **Activation keys belong to the control.** A shortcut on `Enter` or `Space` never fires while focus is
   on a control (a button, link, checkbox, radio, tab, option, menu item…) unless that control is a
   task item's open control (`data-task-open`).
3. **The selection is app-owned UI state behind `UiPorts`.** `selection(): {id, surface, key?} | null`
   and `stepSelection(by)`. One task at a time. It is set by a focus or a press on a task item inside a
   surface (`data-surface="sidebar" | "calendar"`) and by opening the editor on a task; it is kept while
   focus is outside every surface; it is cleared by a focus or press on anything else inside a surface,
   a route or engine change, and its task leaving the store; on a narrow screen it is no subject while
   its surface's pane is hidden. It is never persisted, synced, sent as a mutation or put on the undo
   stack.
4. **The subject of a task command** — in its palette variants and in its key bindings — is the
   selection while its task is live, else the open editor's task. This replaces ADR 0013 decision 2's
   source; the variants and the palette do not change.
5. **Multi-selection is a seam.** The port is the only reader; widening it to a set is a later step.

- **Why:** the registry stays the only source of keys and actions (invariant 2) — no wrapper command per
  key and value, no key table outside the commands; the selection lives where the editor's target lives
  (`app`, reached through a port), so commands stay free of features and the DOM; and the keys of §8.3
  get one meaning in the sidebar, the calendar and the palette alike.
- **Rejected:** one void command per key (`selection.priorityHigh` …: the registry grows by every value,
  the reason ADR 0013 exists); an optional subject on every task command (every `when` and `run` gains a
  fallback, and `1 2 3 0` still need four argument sets); DOM focus as the selection (Safari, the
  palette, the editor); a selection per feature (two models for one palette).
- **Cost:** `Command` has two key fields; a binding's title is static for the cheat sheet; focus and the
  selection are two sources that the set / keep / clear rules keep in step; a selectable item must carry
  `data-task-open` for `Enter` / `Space` and sit in a `data-surface`.

## Consequences

- Foundation §8.1 and §8.3 point here; the M4c spec holds the key table, the rules and the budgets.
- `Commands` gains `keyFor(id, args)` (the palette's hint for a variant row) and `bindings(id)` (the raw
  bindings, which the cheat sheet titles).
- `UiPorts` gains `selection`, `stepSelection` and (M4c, for "Go to date") `pickDate`; test fakes
  implement them.
- A later bulk action (multi-selection) widens `Selection` and gives task commands an `{ids}` form whose
  mutations form one step.
