# M1a — Sync Engine Design

- **Status:** implemented (M1a done). Open protocol risks are tracked in [ADR 0002](../adr/0002-open-sync-risks.md).
- **Parent:** [foundation design](2026-11-11-foundation-design.md) §5 (data model), §6 (sync
  protocol), §7.2 (store), §12 (quality gates). This document details and implements those
  sections for two entity kinds; where it refines them, [ADR 0001](../adr/0001-sync-delta-carries-full-row.md)
  records the change.
- **Milestone split:** M1 = **M1a sync engine** (this) → M1b identity (sign-in forms, OAuth,
  email) → M1c commands, undo/redo, first UI. Sync goes first because it is the riskiest part
  of the foundation; a crack there must surface before anything is built on it.

---

## 1. Goal and scope

**Goal:** a working, proven local-first sync engine for `list` and `task`: mutations are
applied instantly on the client, persisted offline, applied and validated by the server,
fanned out to every device, and every device converges to the server's state — demonstrated
by property-based convergence tests on both sides.

**In scope**
- Server: sessions (mechanism, no sign-in UI), workspace + Inbox creation, `list`/`task`
  tables and domain rules, the generic apply engine with an entity registry, change log, hub,
  WebSocket protocol, HTTP fallback, bootstrap, `worker dev-session`, `worker prune` + timer.
- Client: ids, fractional index, entity store, outbox, rebase, IndexedDB persistence,
  transport, `SyncEngine` API.
- Tests and budgets of §6.

**Out of scope** (and where it lands)
- Sign-in/sign-up forms, passwords, OAuth, email verification → **M1b**.
- Command registry, undo/redo, any UI, client-side domain mirror (optimistic cascades,
  normalization, pre-validation), mutation builders → **M1c / M2**.
- `tag`, `task_tag`, `attachment`, `user_settings` entities → **M2** (by the template in §7).
- Recurrence, reminders, trash/archive paging endpoint → **M5**.

**Success criteria**
1. The Go and TS convergence tests pass for random scenarios with disconnects, retries and
   restarts.
2. `make check` is green and includes both convergence tests and the budgets of §6.2.
3. Adding a new entity kind is a documented five-step recipe (§7) that touches no engine code.

---

## 2. Server data model

New goose migrations (one file per table group; never edit applied migrations):

```sql
user          id uuid pk, email citext unique not null, created_at timestamptz
session       token_hash bytea pk,            -- sha256 of the cookie token
              user_id uuid → user, created_at, expires_at, last_seen_at
workspace     id uuid pk, name text, kind text check (kind = 'personal'),
              owner_id uuid → user, last_sync_id bigint not null default 0, created_at
member        workspace_id → workspace, user_id → user, role text check (role = 'owner'),
              primary key (workspace_id, user_id)
list          id uuid pk, workspace_id → workspace, parent_id uuid → list null,
              name text, color text, emoji text, sort_key text not null,
              kind text check (kind in ('inbox','custom')),
              created_at, updated_at, deleted_at null, trash_batch_id uuid null
              unique (workspace_id) where kind = 'inbox'
task          id uuid pk, workspace_id → workspace, list_id uuid → list,
              parent_task_id uuid → task null,
              title text, description_md text, status text check (backlog|todo|done),
              priority smallint check (0..3), sort_key text not null, completed_at null,
              schedule_kind text check (none|all_day|timed),
              start_date date, end_date date, start_at timestamptz, end_at timestamptz, tz text,
              created_at, updated_at, deleted_at null, trash_batch_id uuid null,
              check (schedule invariants of §3.2)
changes       workspace_id, sync_id bigint, entity smallint, entity_id uuid, op smallint,
              row bytea,                      -- pb-encoded full post-image (null for PURGE)
              client_mut_id uuid null, created_at,
              primary key (workspace_id, sync_id)
applied_mutation  workspace_id, client_mut_id uuid, sync_id bigint null,
              reject_code smallint null, reject_message text null, created_at,
              primary key (workspace_id, client_mut_id)
```

Indexes: `list(workspace_id) where deleted_at is null`, `list(parent_id)`,
`task(workspace_id) where deleted_at is null`, `task(list_id)`, `task(parent_task_id)`,
`task(workspace_id, completed_at)`, `changes(created_at)`, `applied_mutation(created_at)`,
`session(expires_at)`, `list/task(trash_batch_id) where not null`.

---

## 3. Domain rules (`planner`, pure functions)

Validated **after** the field merge; a violation rejects the mutation with the code in §4.4.

### 3.1 List
- `parent_id` (if set) exists, is live, same workspace; depth ≤ 10; no cycle.
- Inbox: created by the server with the workspace; cannot be deleted, purged, moved
  (`parent_id` stays null), renamed, or change `kind`. Clients cannot create `kind = inbox`.
- `name` 1–200 chars (trimmed); `color` is `#RRGGBB` or empty; `emoji` ≤ 16 bytes;
  `sort_key` is a valid fractional key.

### 3.2 Task
- `list_id` exists and is live, same workspace.
- `parent_task_id` (if set) exists, is live, same workspace; depth ≤ 10; no cycle.
- A subtask lives in its root task's list: on create/move under a parent, `list_id` is
  normalized to the parent's; when a task's `list_id` changes, the server moves its live
  descendants too (cascade).
- `title` ≤ 500 chars; `description_md` ≤ 100 KB; `priority` 0–3.
- Schedule: `none` → all schedule fields null; `all_day` → `start_date`, `end_date` set,
  `end_date ≥ start_date`, span ≤ 366 days, instants and `tz` null; `timed` → `start_at`,
  `end_at`, `tz` set, `end_at > start_at`, duration ≤ 14 days, `tz` loads as an IANA zone,
  dates null.
- Normalization (applied after merge, part of the emitted row):
  - a backlog task with a schedule becomes `todo` (foundation §5.2) — the schedule is kept,
    never dropped;
  - `status = done` ⇔ `completed_at` set: the server stamps `completed_at = now()` when the
    task becomes done and clears it when it stops being done.

### 3.3 Cascades and trash
- `CREATE` of an id that already exists → `INVALID` (an id is reusable only after `PURGE`).
- `DELETE` carries a client-generated `trash_batch_id` (UUIDv7) so the client can undo it with
  `RESTORE` while offline; `RESTORE` carries the same batch id, and its `id` names the entity
  the user acted on.
- `DELETE list` → every live descendant list and every live task in those lists get
  `deleted_at` and the same `trash_batch_id`. `DELETE task` → its live descendant subtasks
  likewise.
- `RESTORE` takes a `trash_batch_id` and restores every entity of that batch; it is rejected
  `NOT_FOUND` if the batch is empty, and `DELETED` if a restored entity's parent/list is
  trashed in a different batch (restore that one first).
- `UPDATE` of a trashed entity → `DELETED`. `CREATE` under a trashed parent/list → `DELETED`.
- `PURGE` (used by undo of a create) hard-deletes one entity and is rejected
  `HAS_CHILDREN` if it has any child (live or trashed). Inbox → `INBOX_IMMUTABLE`.

---

## 4. Server engine

### 4.1 Packages (each registered in `layering.Blocks`, each block-level dir has AGENTS.md)

| Package | Responsibility |
|---|---|
| `platform/db` | sqlc queries for the new tables |
| `identity/session` | create / resolve / touch / revoke; HTTP middleware putting `user_id` in context; cookie `tp_session` (HttpOnly, `Secure` when `TP_ENV=prod`, SameSite=Lax, 90-day expiry, `last_seen_at` written at most hourly); 32-byte random token, stored as sha256 |
| `planner/workspace` | `CreatePersonal(ctx, tx, userID) (Workspace, Inbox)` — called by M1b sign-up and by `dev-session` |
| `planner/list`, `planner/task` | domain types, `Validate`, `Normalize`, cascade rules — pure, no SQL, no pb |
| `sync/entity` | `Entity` interface + registry; codecs `list.go`, `task.go` (pb ↔ domain ↔ sqlc) |
| `sync/engine` | `Apply(ctx, workspaceID, userID, []*pb.Mutation) ([]*pb.MutationResult, error)`; `OnApply` hooks; bootstrap/pull readers |
| `sync/hub` | per-workspace subscriptions, fan-out, per-connection send buffer |
| `sync/protocol` | frame read/write, protocol version negotiation |
| `api/syncapi` | `GET /sync/ws`, `POST /sync/push`, `GET /sync/pull`, `GET /sync/bootstrap` |
| `cmd/worker` | `dev-session --email` (refuses when `TP_ENV=prod`; creates user + personal workspace if missing; prints the cookie value), `prune` |

### 4.2 Entity interface

```go
type Entity interface {
    Kind() pb.EntityKind
    Load(ctx context.Context, tx pgx.Tx, ws, id uuid.UUID) (Row, bool, error) // includes trashed
    Merge(cur Row, patch proto.Message, mask []string) (Row, error)          // unknown mask path → INVALID
    Validate(ctx context.Context, tx pgx.Tx, ws uuid.UUID, next Row, op pb.Op) error
    Cascade(ctx context.Context, tx pgx.Tx, ws uuid.UUID, next Row, op pb.Op) ([]Row, error)
    Write(ctx context.Context, tx pgx.Tx, r Row, op pb.Op) error
    Encode(r Row) []byte                                                      // full post-image
}
```
`Validate` and `Cascade` delegate decisions to `planner`; the codec only loads the facts
(ancestors, children) the pure rules need.

### 4.3 Apply algorithm (one transaction per push, ≤ 100 mutations)

```
BEGIN
SELECT … FROM workspace WHERE id = $ws FOR UPDATE      -- serializes per workspace
for m in mutations:
  if applied_mutation(ws, m.client_mut_id) exists → return stored result
  cur  := Load(m.id)
  next := Merge(cur, m.patch, m.mask)                    -- CREATE merges onto an empty row
  Normalize(next); err := Validate(next, m.op)
  if err is domain error → record reject in applied_mutation; continue
  rows := [next] + Cascade(next, m.op)
  for r in rows: Write(r); last_sync_id++; insert changes(row = Encode(r), client_mut_id = m.id)
  record ack(sync_id = last of rows) in applied_mutation
run OnApply hooks(tx, emitted changes)
UPDATE workspace SET last_sync_id; COMMIT; hub.Publish(ws, emitted changes)
```
A database error rolls back the whole push (the client retries the same batch; dedupe makes it
safe). Membership is checked once per push: non-member → every mutation `FORBIDDEN`.

### 4.4 Reject codes
`DELETED`, `NOT_FOUND`, `INVALID`, `DEPTH_EXCEEDED`, `CYCLE`, `INBOX_IMMUTABLE`,
`HAS_CHILDREN`, `FORBIDDEN` — each with a human-readable English message.

### 4.5 Protocol (`proto/todopia/sync/v1`, additive to the M0 handshake)

```proto
enum EntityKind { ENTITY_KIND_UNSPECIFIED = 0; ENTITY_KIND_LIST = 1; ENTITY_KIND_TASK = 2; }
enum Op { OP_UNSPECIFIED = 0; OP_CREATE = 1; OP_UPDATE = 2; OP_DELETE = 3; OP_RESTORE = 4; OP_PURGE = 5; }
message List { … all §2 list columns … }          message Task { … all §2 task columns … }
message Mutation { string client_mut_id; EntityKind entity; string id; Op op;
                   oneof patch { List list; Task task; } google.protobuf.FieldMask mask;
                   string trash_batch_id; }
message Change   { uint64 sync_id; EntityKind entity; string entity_id; Op op;
                   oneof row { List list; Task task; } string client_mut_id; }
message MutationResult { string client_mut_id; oneof result { Ack ack; Reject reject; } }
message ClientMessage { oneof msg { Hello hello; Push push; Ping ping; } }
message ServerMessage { oneof msg { HelloAck hello_ack; UpgradeRequired upgrade_required;
                        ResetRequired reset_required; Delta delta; PushResult push_result; Pong pong; } }
message Hello { uint32 protocol_version; string client_id; repeated Subscription subscriptions; }
message Subscription { string workspace_id; uint64 since; }
message Delta { string workspace_id; uint64 from_sync_id; uint64 to_sync_id; repeated Change changes; bool caught_up; }
message Snapshot { Workspace workspace; repeated List lists; repeated Task tasks; uint64 sync_id; }
```
Also defined: `Workspace{id, name, kind}`, `Ack{sync_id}`, `Reject{code, message}`,
`RejectCode` enum (§4.4), `Push{workspace_id, mutations}`, `PushResult{results}`,
`HelloAck`, `UpgradeRequired{min_protocol_version}` (exists), `ResetRequired{workspace_id}`,
`Ping`, `Pong`, `PullResponse{changes, to_sync_id, has_more}`.
Timestamps are `google.protobuf.Timestamp`; dates are `string` `YYYY-MM-DD`; ids are UUID
strings. Field numbers are fixed in the plan and never reused (foundation §6.8).

**WebSocket session**
1. Client sends `Hello`. Server answers `UpgradeRequired` (version below minimum),
   `ResetRequired{workspace}` (gap > 10 000 changes or `since` older than retention), or
   `HelloAck`, then catch-up `Delta`s in pages of 1 000 changes, then live deltas. The last catch-up page has `caught_up = true`; with nothing to send, an empty `Delta{from = to = since, caught_up = true}` is sent (also after a gap re-pull).
2. `Push` → `PushResult` with one result per mutation, in order.
3. `Ping` every 25 s; no traffic for 60 s → server closes.
4. Per-connection send buffer 256 frames; overflow → close with a policy code; the client
   reconnects and catches up.
5. Upgrade requires a valid session (else 401) and `Origin == TP_PUBLIC_ORIGIN` (else 403).

**HTTP fallback** (same messages, `application/x-protobuf`, gzip):
`POST /sync/push`, `GET /sync/pull?ws=&since=` (≤ 1 000 changes per page, `has_more`),
`GET /sync/bootstrap?ws=` → `Snapshot` of live entities plus tasks completed in the last 90 days.

### 4.6 Maintenance
`worker prune` deletes `changes` older than 30 days, `applied_mutation` older than 365 days
(a client offline for more than 30 days with a lost ack must not be able to re-apply an old
mutation) and expired sessions; `deploy/` gains `todopia-prune.service` + `.timer` (daily).

---

## 5. Client engine (`web/src/lib`)

| File | Layer | Responsibility |
|---|---|---|
| `core/id.ts` | core | `uuidv7()`, `uuidv5(namespace, name)` |
| `core/order.ts` | core | `keyBetween(a, b)`, `isValidKey(k)` — fractional index, base-62 |
| `sync/store.svelte.ts` | sync | `EntityStore<T>`: confirmed `Map`, visible `SvelteMap` of `$state` objects, indexes (tasks by list, by parent; lists by parent) |
| `sync/outbox.ts` | sync | ordered pending mutations: `enqueue`, `ack`, `reject`, `pendingFor(id)` |
| `sync/rebase.ts` | sync | pure: `rebase(confirmed, pending[]) → visible` per entity |
| `sync/persistence.ts` | sync | IndexedDB `todopia` v1: stores `entities` (key `[kind, id]`), `outbox` (key `seq`), `meta` (`client_id`, cursor per workspace); writes batched per frame |
| `sync/transport.ts` | sync | WebSocket with jittered backoff (≤ 30 s), heartbeat, HTTP fallback |
| `sync/engine.ts` | sync | `SyncEngine` |

**Public API**
```ts
createSyncEngine(opts: { workspaceId: string; baseUrl: string; storage?: IDBFactory }): SyncEngine
interface SyncEngine {
  start(): Promise<void>            // hydrate from IndexedDB → connect → catch up
  mutate(m: Mutation[]): void       // synchronous; never awaits the network
  readonly lists: ReadonlyMap<string, List>     // reactive (SvelteMap)
  readonly tasks: ReadonlyMap<string, Task>
  readonly status: 'offline' | 'connecting' | 'syncing' | 'synced'   // reactive
  onReject(cb: (r: { mutation: Mutation; code: RejectCode; message: string }) => void): () => void
  stop(): Promise<void>
}
```

**Flow:** `mutate` applies to visible immediately → outbox (IndexedDB batched) → push.
`Delta`: per change, confirmed ← row; visible ← `rebase(confirmed, pendingFor(id))`; cursor ←
`to_sync_id`. `Ack`: remove from outbox (the row arrives in the delta). `Reject`: remove,
rebase that entity, emit `onReject`. `ResetRequired`: bootstrap again, keep and resend pending.
Cold start: hydrate from IndexedDB, render, then catch up.

**Invariants** (go into `web/src/lib/sync/AGENTS.md`): `mutate` never awaits or throws on the
network; nothing writes visible state except the engine; outbox order is preserved across sends
and restarts; `client_id` is created once per browser profile; each tab is an independent
client and duplicate sends are safe because the server dedupes.

---

## 6. Testing and budgets

### 6.1 Tests
- **Go unit** — `planner`: depth, cycles, Inbox rules, schedule invariants, normalization,
  cascade selection, tz validation, length limits. `sync/entity`: merge by mask for every list
  and task field, unknown mask path, encode/decode round trip.
- **Go integration** (Postgres) — gapless commit-ordered `sync_id` under 8 concurrent pushes to
  one workspace; dedupe of acks and rejects; DELETE/RESTORE cascade by batch; `PURGE` with
  children; moving a parent task moves its subtasks; bootstrap 90-day window; paged pull;
  `ResetRequired`; `UpgradeRequired`; session 401 / `FORBIDDEN` / bad `Origin`; slow consumer
  disconnected while others receive; `prune`.
- **Go property-based convergence** (`pgregory.net/rapid`) — 3–6 simulated devices on the real
  engine + Postgres perform random create/update/move/delete/restore/purge on lists and tasks,
  with random disconnects, batch retries and reordering of independent devices; after
  quiescence every device's state (rows ⊕ pending) equals the database, and database invariants
  hold (no live task in a trashed list, depth ≤ 10, no cycles, one Inbox). Failures print the
  seed and shrink.
- **TS unit** — `uuidv7` monotonic + format, `uuidv5` vectors, `keyBetween` property over
  10 000 random inserts, `rebase` as a pure function, outbox order across restart
  (fake-indexeddb), backoff schedule, batched persistence.
- **TS end-to-end convergence** (`pnpm test:sync`, Node) — starts the real Go server against a
  test database, creates sessions via `worker dev-session`, runs 3 real `SyncEngine`s each with
  its own fake-indexeddb, performs random operations with WebSocket drops and engine restarts
  mid-outbox; afterwards every client's visible state equals the server bootstrap. Seeded;
  prints the seed. Part of `make check`.

### 6.2 Budgets (enforced in `make check`)

| Budget | Target |
|---|---|
| Server apply, one mutation (Go benchmark on Postgres) | ≤ 5 ms p50 |
| `engine.mutate` on a store with 10 000 tasks | ≤ 1 ms p95 |
| Bootstrap 5 000 tasks — server response | ≤ 100 ms |
| Bootstrap 5 000 tasks — client apply | ≤ 200 ms |
| Warm start from IndexedDB, 10 000 tasks, to store ready | ≤ 300 ms |

---

## 7. Adding an entity kind (recipe that goes into `sync/AGENTS.md`)

1. **proto** — add the message + `EntityKind` value + `oneof` arms in `Mutation`, `Change`,
   `Snapshot` (additive only); `make gen`.
2. **migration** — table with typed columns, constraints, the standard
   `created_at/updated_at/deleted_at/trash_batch_id` columns; sqlc queries.
3. **planner** — domain type, `Validate`, `Normalize`, cascade rules + unit tests.
4. **codec** — `sync/entity/<kind>.go` implementing `Entity`; register it; merge tests.
5. **client** — add the `EntityStore` to the engine and its IndexedDB kind; extend the
   convergence generators with the new kind.
6. **re-bootstrap** — the client re-bootstraps when its known-kind set changes (automatic): it
   stores the sorted set of kinds it understands per workspace (`meta` `kinds:<ws>`) and, when
   that set differs from the engine's (or is absent while a cursor exists), replaces the
   workspace from a fresh bootstrap before connecting, so changes of the new kind that an
   older build skipped are not lost.

---

## 8. Definition of done

- All tests in §6.1 green; budgets in §6.2 green; `make check` green.
- `AGENTS.md` written/updated: `server/internal/sync/`, `planner/`, `identity/` (session),
  `web/src/lib/sync/`, `web/src/lib/core/`; root `AGENTS.md` status updated.
- [ADR 0001](../adr/0001-sync-delta-carries-full-row.md) committed.
