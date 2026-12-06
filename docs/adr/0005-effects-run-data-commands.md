# ADR 0005 — Effects that end in data commands

- **Status:** accepted 2026-11-13 (M2b brainstorming, approved by the owner)
- **Context:** [ADR 0004](0004-command-results.md) decision 2 (amended here);
  [foundation design](../specs/2026-11-11-foundation-design.md) §8.2;
  [M2b spec](../specs/2026-11-13-m2b-lists-sidebar-design.md) §5.1.

## Context

ADR 0004 splits command results into **data** (mutations, one undo step) and **effects** (no
mutations, never on the undo stack). M2b has user actions that are both: "Delete list" asks first
(a confirm with the counts of sublists and tasks), "Move list to…" and "Move to list…" open a
picker. The answer arrives asynchronously, but a command's `run` is synchronous and returns its
result at once, so it cannot return mutations that depend on the answer. Writing the store or
calling `engine.mutate` from the effect is not an option either (invariant 3; the step would miss
the undo stack).

## Decision

1. **`ctx.run` after an await.** `CommandContext` gains `run(id, ...args): RunOutcome`, the
   runner's own `run`. An effect calls it after its await (the confirm, the picker) to start a
   data command, which goes through the runner exactly like any other run: its `when` is
   re-checked at that moment (the list may have been trashed meanwhile → `'unavailable'`, nothing
   happens), `onHistoryChange` fires, the step goes on the undo stack and redo is cleared.
2. **No nesting.** `ctx.run` is never called synchronously inside another command's `run`: a
   command is one undo step (invariant 4), and a step started inside another would be a second,
   interleaved one. The runner throws `commands: ctx.run inside a running command` while a
   command's `run` is on the stack, and the outer run applies nothing. So an effect calls
   `ctx.run` only after it has really awaited something (the user's answer): an `async` function
   runs synchronously up to its first `await`, so a call before it is still inside `run`, and the
   throw becomes a rejected `done` — nothing is applied and a caller that ignores the outcome gets
   an unhandled rejection. When there is nothing to ask (e.g. deleting an empty list), the
   command returns its `data` result directly instead of an effect: a command picks its result
   kind per call.
3. **Internal commands.** `Command` gains `internal?: boolean`. An internal command (the first is
   `list.trash`) is the data half of such an action: the user reaches it only through the effect
   that asks first, so it is never offered in menus or `⌘K`. It is still a registered command with
   a title like every other (invariant 2), and `Commands.meta(id)` reports the flag.

- **Why:** the asking and the change stay separate commands, each with its own clear result kind,
  and the change keeps everything a data command gets from the runner (`when`, the computed
  inverse, the undo stack, reject handling) without a second path to `engine.mutate`.
- **Cost:** one action is two commands, and the data half must re-check its preconditions in
  `when` because the world may have changed during the await.

## Consequences

- `⌘K` and every `CommandMenu` list only non-internal commands.
- The effect's `done` resolves after the data command ran, or with
  `{ ok: false, error: "cancelled" }` when the user cancelled or the data command was unavailable.
- The undo step is the data command's alone: undoing it never re-asks, and the effect itself is
  never on the stack.
