# ADR 0008 — Undo coalescing

- **Status:** accepted 2026-11-14 (M2c brainstorming); amends decision 1 of
  [ADR 0004](0004-command-results.md) ("one command = one undo step").
- **Context:** [M2c spec](../specs/2026-11-14-m2c-task-details-design.md) §6.5 (description
  saving) and §7; [M2c plan](../plans/2026-11-14-m2c-task-details.md) ruling R4; root
  `AGENTS.md` invariant 4.

## Decision

A `data` command result may carry a **coalesce key**: `{kind: "data", mutations, coalesce?: string}`.

- **Merge rule.** The runner merges a data result into the top undo entry when that entry was
  pushed by the previous data run with the same key and nothing has happened to the history
  since, and the new run stays within the entry's **footprint**: each of its mutations is an
  `UPDATE` of an entity and fields that one `UPDATE` of the entry's inverse restores. Any other
  step in between ends the merge: a data run without that key (pushed or not), an undo, a redo,
  or a reject that drops the entry. Effects and unavailable runs are not steps and do not end it.
  A same-key run outside the footprint is not an error: it is applied as a normal step with its
  own entry, which it opens for the next runs with that key.
- **What a merge does.** The new mutations are applied like any run (fresh `clientMutId`s, a fresh
  trash batch per `DELETE`, `engine.mutate`, redo cleared), so the outbox and other devices get
  every save. No inverse is computed and nothing is pushed: the entry keeps the inverse of its
  **first** run, so undo restores the state before the first run. Redo needs no extra state: undo
  recomputes the redo step from the state at that moment (ADR 0004), which is the latest forward
  state.
- **Rejects (R4).** The entry appends the merged runs' `clientMutId`s to its `sent` ids, so a
  reject of any of them is matched to the entry and drops it, as a reject of a single run does.
- **Contract for commands.** Because only the first inverse is kept, runs that share a key should
  touch only entities and fields the first run touched; the runner enforces it with the footprint
  check, so a breach costs an extra undo step, never a partial undo. The one user in M2c is
  `task.setDescription` with the key `desc:<taskId>:<editorSessionId>` (one `description_md`
  field; a new session id each time the editor is (re)targeted, R5), so `⌘Z` after editing a
  description restores the text as it was when the editor opened.

## Consequences

- Invariant 4 in root `AGENTS.md` ("one command = one undo step") reads "one command = one undo
  step, except consecutive runs with the same coalesce key, which share one (ADR 0008)" (updated
  with the M2c documentation pass).
- A merged run has no undo step of its own: a reject of any save of a session drops the whole
  session's undo entry, and the other saves stay applied (only the rejected mutation is rolled
  back).
- Typing never grows the undo stack; one editor session is one entry however many times it saves.
- A future coalescing command (e.g. a drag that commits several times) reuses the same key
  mechanism; only runs within the footprint merge (a merged run's own `inverse` is ignored like
  its computed one). A run that CREATEs, DELETEs or PURGEs never merges.
