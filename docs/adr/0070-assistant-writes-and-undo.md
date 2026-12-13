# ADR 0070 — Assistant writes and undo: the server writes as the person, an engine hook keeps the rows before

- **Status:** Accepted (owner approved the AI assistants spec 2026-12-13).
- **Context:** [AI assistants spec](../specs/2026-12-13-ai-assistants-design.md) §4 (Undo) and §5 (Server). Follows
  [ADR 0069](0069-assistant-access.md) (the access). Adds an exception to root invariants 5 and 11 and sits beside
  [ADR 0004](0004-command-results.md) (the client computes a command's inverse) and
  [ADR 0037](0037-server-imports.md) (the import, the other server writer of a person's data).

## Context

An assistant changes a person's plan from the server: its write tools run in the Go server, not in a client. Every
data change so far came from a client (a command whose inverse the runner computes, ADR 0004) or from the server as
itself (`ApplySystem*`: the import, calendars, the entitlement). An assistant's change is neither: it acts for the
person, must be refused whatever the person would be refused (validation, structure, the payment gate of ADR 0064), and
every change must stay undoable from Settings for 30 days, from any device, after the person's own edits since.

Undoing later needs what each changed row was before. Reading the rows in a separate query before the push races the
person's other devices; the engine already loads each mutation's own row under the workspace lock.

## Decision

1. **The server writes as the person.** A write tool builds ordinary mutations with the planner's rules and applies
   them with `Engine.Apply(ctx, workspace, user, muts)`, never `ApplySystem`: the payment gate, validation, conflicts,
   the change log and the publish to the person's devices are a client's. One write tool call is one push (at most
   `engine.MaxMutations`).
2. **The tools mint ids as a client does.** UUIDv7 for what they create, the UUIDv5 of the pair for a `task_tag`.
   Root invariant 5 lists the assistant's tools among its exceptions.
3. **The rows before come from the engine, through a hook.** The engine passes every `OnApply` hook a mutation's own
   row as loaded under the workspace lock (`Change.Prev`; `Created` for a create). `assistants/actions` registers a
   hook that records a push whose context carries `actions.Meta` (the tool call: action id, grant, the client's id and
   name, tool, summary) as one `assistant_action` row in the push's own transaction: for every root row its row before
   (encoded with the codec's `entity.ChangeEncoder`, as the change log encodes rows) and the change emitted after it.
   A push without `Meta` — every client's — costs a context lookup. `Apply` is unchanged: no new engine API, no
   separate read, and a rolled back push leaves no action. A cascade's rows are not recorded: the root's inverse covers
   them (a trashed batch is restored, a restored root trashed again). A restore's root, the first row `Entity.Restore`
   returns, is recorded without a row before (the engine loads none for a restore).
4. **Undo trashes what the assistant created.** The undo applies the inverse through `Engine.Apply` as the person (so
   the payment gate applies), restoring each field group only while it still holds what the action wrote (spec §4). A
   create is undone by moving it to Trash, never hard-deleted as the app's undo of a create is: the person may have
   added to it since, and Trash keeps it 30 days. Root invariant 11 names the exception.
5. **The log outlives its grant.** `assistant_action.grant_id` is `ON DELETE SET NULL` and the row keeps the client's
   id and name, so a hosted assistant's reconnect (which replaces its grant) leaves its actions shown and undoable by
   the same client. The rows are kept 30 days and deleted with the account.

## Consequences

- One migration (`00050_assistant_action.sql`), server-only, never synced.
- A recorded push costs one INSERT more: 0.62 ms p50 for a one-mutation push against the engine's 0.52 ms
  (`TestRecordedApplyBudget`, `TestApplyBudget`), inside the 5 ms budget.
- An action row holds a before and an after per root row of one push: its size is bounded by a push.
- The inverse is computed on the server from the recorded steps and the rows as they are now, not by a client's runner.
- A recorded push that changed rows but has no root row (a batch purge, which no tool sends) is refused: no assistant
  change goes unrecorded.
