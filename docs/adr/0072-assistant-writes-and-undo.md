# ADR 0072 — Assistant writes and undo: the server writes as the person, an engine hook keeps the rows before

- **Status:** Accepted (owner approved the AI assistants spec 2026-12-13). Amended by [ADR 0103](0103-assistants-do-everything.md): one tool deletes
  for good, and an assistant may undo another's change.
- **Context:** [AI assistants spec](../specs/2026-12-13-ai-assistants-design.md) §4 (Undo) and §5 (Server). Follows
  [ADR 0071](0071-assistant-access.md) (the access). Adds an exception to root invariants 5 and 11 and sits beside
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
   returns, is recorded without a row before (the engine loads none for a restore), with the ids of the other rows its
   batch brought back (so its undo tells them from the rows the person added since).
4. **Undo trashes what the assistant created.** The undo applies the inverse through `Engine.Apply` as the person (so
   the payment gate applies), restoring each field group only while it still holds what the action wrote (spec §4). A
   create is undone by moving it to Trash, never hard-deleted as the app's undo of a create is: the person may have
   edited it since, and Trash keeps it 30 days. Root invariant 11 names the exception. A list, a task or a tag the
   assistant created or restored that the person has filled since (a task put into the list, a subtask added, their
   own task tagged) is kept instead, counted with its title: the person's rows never go to Trash with it (ruling R50).
   Nor does a row the assistant moved into it that the engine would not take back (the container it came from in Trash
   since, below it now, or too deep for it: the planner's own rules): its place is kept as a change since, no move back
   is sent, and it stays there with the container, counted kept, while the rest of the action is undone.
5. **The log outlives its grant.** `assistant_action.grant_id` is `ON DELETE SET NULL` and the row keeps the client's
   id and name (and its known assistant's key, R42), so a hosted assistant's reconnect (which replaces its grant) leaves
   its actions shown and undoable by the same assistant — by its key when the vendor registers a new client on each
   connection (R51). The rows are kept 30 days and deleted with the account.
6. **The undo as built** (`actions.Undo`, `actions.Inverse`; the settings section and `undo_change` share it):
   - **The inverse is computed on the server**, a pure function of the recorded steps and the rows as they are now
     (read just before the push, outside the workspace lock: a change of the person's in the milliseconds between is
     overwritten where the inverse writes the same group, the window the app's own undo has). It runs the action
     backwards. The field groups are the web's masks (`actions.Groups`): a task's schedule, repeat, reminders, place
     (list, parent, order) and status (with its completion time, compared but never written), each other field alone;
     a list's place (parent, order). A row's UPDATE steps go back as one UPDATE of the groups that still hold what the
     action wrote; a group changed since is kept. Nothing in Trash is changed or brought back: a row the person
     trashed after the assistant's change keeps it (delete beats update). Groups are not independent in the planner:
     its normalization clears a repeat and the reminders with the schedule, drops reminders of the other kind, clears a
     note's priority. So a group goes back only if the planner's own merge and normalization of the row as it would be
     written change nothing else — a group that would erase a field the person owns now (their repeat, their reminder,
     their priority) is kept with the row counted kept, until no written group does (ruling R37); the planner's code
     decides, never a copy of its rules. A row that does not decode fails the undo rather than guess; a row purged since
     keeps everything.
   - **Creates, Trash and links:** a create goes to Trash in a new batch per root (what it created inside goes with
     it); a move to Trash restores its batch while the row is still in it; a restore trashes its root again while live;
     a created or restored list, task or tag that holds a live row of the person's — one the action neither touched
     nor brought back, read just before the push, or one of its rows the inverse leaves inside it — is kept and
     counted, and what the action created inside it goes to Trash on its own;
     a link made is unlinked, a link removed made again with its id, while both ends are live. A tag's deletion is a
     soft delete that keeps its links (the web's), so its undo restores the batch and creates no link — the spec's
     "the tag and its links created again" is met by the restore.
   - **A repeating task's completed occurrence is one unit** (the done copy, the series' advance or exdate, the
     subtasks the advance reopened), and so is a "this and following" split (the new series with its copied subtasks,
     the old one ended): undone together while the series' schedule and repeat still hold what the action wrote, else
     kept whole. A copy is recognised as the task the action created with the list, parent and title of the repeating
     task the next UPDATE step changed — what the repeat builders write (`planner/repeat`'s `copyOf`, emitted right
     before the series' own edit); the action log records no link between them, so the pairing depends on the
     builders: one that writes copies otherwise must change the pairing too (both docs say so).
   - **Once, atomically, no redo:** the undo's push carries `actions.WithUndo`; the hook marks the action undone in that
     push's transaction only where it is not yet, and rolls the push back otherwise, so two undos at once never both
     apply. An undo with nothing to send (everything kept: nothing left to undo) is marked by the same conditional
     UPDATE alone. One whose every mutation the engine refuses changes nothing and is not marked — unless another undo
     won meanwhile (its stale inverse is then refused whole, no hook runs, so the action is read again: "undone
     already"): the answer says why
     in words (the engine's messages, which name ids, are logged), and the person can undo it once the blocker is gone
     (a parent restored from Trash). One refused in part is marked, its refused items counted with the kept ones. The
     undo is no action of its own. `WithMeta` and `WithUndo` share one context key.
   - **Refusals, nothing changed:** past 30 days from the action (on the engine's clock); undone already; without access
     (the action stays undoable once access returns); an inverse over one push (refused whole — unreachable for the
     tools' actions, each step's inverse being one mutation at most); another account's action, and for `undo_change`
     another assistant's: a hosted assistant undoes its client's actions over every grant it has had, and with a known
     assistant's key (Claude, ChatGPT, Gemini) any client's recorded under that key, as a vendor may register a new
     client on each connection (R51); one on a computer only its own grant's (an action whose grant is gone is undone
     from Settings).
   - **The result is counted by item** (a task, a list or a tag; a link as its task, a repeat unit as its series):
     undone, or kept when something of it stays as changed since or the engine refused its mutation in a push it partly
     applied.

## Consequences

- One migration (`00051_assistant_action.sql`), server-only, never synced.
- A recorded push costs one INSERT more: 0.62 ms p50 for a one-mutation push against the engine's 0.52 ms
  (`TestRecordedApplyBudget`, `TestApplyBudget`), inside the 5 ms budget.
- An action row holds a before and an after per root row of one push: its size is bounded by a push.
- The inverse is computed on the server from the recorded steps and the rows as they are now, not by a client's runner
  (decision 6); an undo costs the action's read, up to four reads of its rows and one push.
- A recorded push with a mutation that changed rows but has no root row (a batch purge, which no tool sends) is
  refused whole, whatever its other mutations recorded: no assistant change goes unrecorded.
