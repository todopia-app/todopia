# assistants

- **What:** the AI assistants' work on a person's plan (spec `docs/specs/2026-12-13-ai-assistants-design.md` §2,
  §4–§5, ADR 0069, ADR 0070): the tools an assistant calls (`assistants/tools`) and the action log its changes are
  undone from (`assistants/actions`). The access itself (grants, tokens) is `identity/grant`; the HTTP side
  `api/mcpapi`.
- **Layer:** 5, beside notify, imports, calendars, billing and growth.
- **May import:** sync (`sync/engine`, `sync/entity`), planner, identity, platform.
- **Must not import:** api, or another layer-5 block (growth, billing, imports, notify, calendars).
- **Invariants:**
  - An assistant changes data only through `Engine.Apply` as the person, its context carrying `actions.WithMeta`: the
    payment gate, validation, conflicts, the change log and the publish are a client's. One write tool call is one
    push (at most `engine.MaxMutations`), made by `tools`' `push` alone (`write.go`: the action id, the
    `client_mut_id`s, the payment refusal), after the whole call was validated.
  - What the tools create gets ids the tools mint as a client does (UUIDv7; a `task_tag` the UUIDv5 of its pair):
    root invariant 5's exception.
- **Packages:** `assistants/tools` (the MCP tool server; its own [AGENTS.md](tools/AGENTS.md)), `assistants/actions`.

## assistants/actions

- **What:** the action log (`assistant_action`, migration 00050, queries in `queries/assistant.sql`). `Recorder.Hook`
  (an `engine.Hook`; cmd/server registers `actions.NewRecorder(reg).Hook` with `eng.OnApply`, `reg` the engine's
  registry) writes one row per push whose context carries a `Meta` (`WithMeta`): the action id (minted by the tool),
  the account (the push's actor, `entity.ActorFrom`), the workspace, the grant, the client's id and name at the time,
  the tool, the summary, the steps' titles, the steps and `created_at` (the push's clock, `entity.NowFrom`);
  `undone_at` belongs to the undo. `Load(db, user, id)` (`ErrNotFound`, another account's action included) and
  `List(db, user, before, limit)` (newest first by `(created_at, id)`; a page after `before`) read it back.
- **Steps:** one per root row of the push, in apply order — the row of a create, an update, a move to Trash or a purge
  (the engine sets `Change.Prev` or `Created` on a mutation's own row only) and the root of a restore (the first change
  of its `client_mut_id`: `Entity.Restore` returns the batch's single root first, its rows parent first). A cascade's
  rows (a trashed subtree, moved subtasks, a purge's links, attachment flips) and a restore's other rows are no steps:
  the root's inverse (a restore, a re-trash) covers them.
  - `Before` is the engine's pre-image encoded with the codec's `entity.ChangeEncoder`, the function that fills
    `Change.Msg`'s row (every shipped codec implements it: `TestEveryCodecEncodesChanges`); nil for a create and a
    restore.
  - `After` is the change the push emitted for the row (its post-image; no row on a purge).
  - `TrashBatchID` is the batch of a DELETE; "" for every other op.
  - Stored as a JSON list, the two changes as protojson; read with `DiscardUnknown` (a row a newer server wrote).
- **Titles:** the steps' task titles and list and tag names, one per row (its last value), in step order; links and
  settings rows have none. Never NULL (`'{}'`).
- **Invariants:**
  - A push without `Meta` (every client's) costs one context lookup and writes nothing
    (`TestHookIgnoresPushesWithoutMeta`), so client pushes keep the §12.1 apply budget.
  - One INSERT in the push's own transaction: a rolled back push leaves no action
    (`TestHookWritesNothingWhenPushRollsBack`); a rejected mutation emits no change, so no step
    (`TestHookSkipsRejectedMutations`); a push whose every mutation is refused changed nothing and is no action.
  - A recorded push without its action id, actor or clock, or with changes but no step (a batch purge, which no tool
    sends), is an error and rolls the push back: no assistant change goes unrecorded (`TestHookRefusesAPushWithoutSteps`).
  - The row outlives its grant: `grant_id` goes NULL (a hosted assistant's reconnect replaces its grant) and
    `client_id` / `client_name` stay, so the action is still shown and undoable by its client
    (`TestActionOutlivesItsGrant`).
- **Non-obvious:**
  - A restore step has no `Before` and no batch: the engine loads no pre-image for a restore and the restored rows'
    trash fields are cleared, so its inverse trashes the root into a new batch.
  - `cmd/worker` does not register the hook: its writes (the trash purge) carry no `Meta`.
  - Budget: an assistant's one-mutation push, recorded, stays within the 5 ms p50 apply budget
    (`TestRecordedApplyBudget`; 0.62 ms measured 2026-12-13 against the engine's 0.52 ms).
  - Kept 30 days (spec §4) — pruning by `worker prune` is not wired yet — and deleted with the account (cascade from
    `app_user` and `workspace`).
