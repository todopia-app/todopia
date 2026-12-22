# todopia — Foundation Design

- **Status:** approved in brainstorming 2026-11-11, written spec awaiting review
- **Scope:** the foundation sub-project: stack, repository layout, layering, data model,
  sync protocol, client architecture, calendar engine, command system, infrastructure,
  quality gates, and the milestone order. Each feature milestone (M2–M5) gets its own
  short spec in `docs/specs/` before it is built; this document fixes the ground they stand on.

---

## 1. Context and goals

todopia ([todopia.app](https://todopia.app)) is a **free** calendar-first planner:
a TickTick alternative with Linear's qualities — keyboard-first, instant, simple design,
disciplined architecture. Web first; native iOS/Android and macOS later.

**Principle:** "you cannot build a skyscraper without a solid foundation". The foundation is
built once, correctly, and features plug into it without reshaping it.

**Success criteria**

1. Every interaction in the calendar paints within one frame (≤ 16 ms); drag and pinch-zoom
   run at 60 fps on a week holding 500 tasks.
2. The app works fully offline; nothing in the UI waits on the network.
3. The whole product runs on one Hetzner CX23 (2 vCPU, 4 GB RAM, 40 GB disk, x86) with
   headroom for thousands of users.
4. AI agents can add a feature by following `AGENTS.md` files and the command/mutation
   seams, without breaking layering or sync invariants — and the tooling tells them when they do.

**Constraints**

- Development is done entirely by AI agents → the architecture must be explicit, mechanically
  enforced, and documented next to the code.
- Free product → minimal running cost; per-user quotas on anything that costs money (storage).
- Native clients later → the sync protocol is language-neutral (Protobuf) from day one.

**Non-goals for v1** (each is a seam, not a rewrite, later):
sharing/collaboration, Month/Year/Agenda views, natural-language quick-add, external calendar
import (Google Calendar; the one import that exists, the TickTick backup file, is a server-side seam with its own spec and [ADR 0037](../adr/0037-server-imports.md)), smart views (Today / Next 7 days), habits, pomodoro, CRDT text
editing, native apps, Apple Sign In (ships with the iOS app — App Store requires it when other
social logins exist).

---

## 2. Product scope (v1)

### 2.1 Calendar (the core)

| Feature | Behaviour |
|---|---|
| Views | **Day** (`d`), **Week** (`w`), **Multi-day** (`m`, N days, N = 2–14, default 3). Week start from settings. |
| Zoom | Trackpad pinch (and `⌘`+wheel) zooms the time axis, anchored at the cursor. Range 0.25–4 px/min. Persisted per user. |
| Create by drag | `pointerdown` on an empty slot + drag vertically creates a timed task of that duration (15-min snap, `Alt` disables snap). Opens the mini popover on release. |
| Move | Drag a task to another time/day. |
| Resize in time | Drag a task's top/bottom edge. |
| Resize across days | Drag a task's left/right edge to stretch it over several days. |
| Header (all-day lane) | Tasks for a day without a time ("all-day"). Click an empty header cell → creates an all-day task for that day + opens the popover. Multi-day all-day tasks render as bars. Header height is resizable by dragging its bottom border. |
| Click | Opens the **mini popover** editor anchored to the task (like TickTick). |
| Double-click | Opens the **full-screen modal** editor with a close button; closes on × or `Esc`. |
| Checkbox | Every task card has a checkbox; clicking completes the task. |
| Drag from sidebar | Dropping a sidebar task onto the grid gives it a timed schedule (default duration from settings, 60 min); onto the header gives it an all-day date. |
| Recurring tasks | Future occurrences render faded. *(As built in M5b: every occurrence after the current one renders, faded, with a repeat icon; the current one with the icon; a card is one occurrence — a drag detaches it: [ADR 0017](../adr/0017-repeating-tasks-and-occurrences.md).)* |

M3b refined the gestures above (a draft instead of create-then-popover, stretching for header bars only, midnight clamps, two-touch on touch screens, a fixed 15-minute snap): [ADR 0012](../adr/0012-calendar-gestures.md).

### 2.2 Lists (right sidebar)

- **Inbox** (one per workspace, cannot be deleted) + **custom lists**.
- Lists nest as sublists, **depth ≤ 10**. Each list has a color (and optional emoji).
- Sidebar grouping modes: **List**, **Tag**, **Priority** (as in TickTick's "Arrange tasks").
- Tasks drag between lists and reorder up/down; lists reorder and re-parent by drag.

### 2.3 Tasks

- Fields: title, **markdown description**, **attachments** (screenshots, voice recordings,
  files), **reminders**, **repeat**, **priority** (High / Medium / Low / None), **tags**,
  list, schedule, status.
- **Subtasks** (a task's children are tasks; depth ≤ 10). Completing a parent completes its
  open subtasks in the same undo step.
- **Repeat**: Daily / Weekly (weekday) / Monthly (day) / Yearly / Every weekday / Custom
  (every N day|week|month|year, weekday picker), mode **By due date** or **By completion**.
  *(As built in M5b: plus monthly on the n-th / last weekday and on the last day, Ends (never / on a date /
  after N times), a preview of the next dates, `⌘K` presets; top-level tasks only; the exact RRULE subset is
  [ADR 0017](../adr/0017-repeating-tasks-and-occurrences.md).)*
- **Backlog** (as in Linear): `status = backlog` — captured, not committed. Backlog tasks are
  hidden from the calendar and the default list view and live in the Backlog view. Giving a
  backlog task a date moves it to `todo`.
- **Trash**: deletes are soft; trash keeps items 30 days, then purges them (and their files).
  Deleting a list trashes its whole subtree in one batch; restoring restores the batch.

### 2.4 Keyboard and commands

Every action is a command; shortcuts, `⌘K`, context menus and undo all come from one
registry (see §8). Full shortcut table in §8.3.

### 2.5 Accounts

Sign in with **email + password**, **Google**, **GitHub**, **LinkedIn**. Email verification
and password reset by email. Free, no plans or billing.

---

## 3. Architecture overview

```
 ┌──────────────── Browser (SPA) ────────────────┐          ┌──────────── CX23 ─────────────┐
 │ UI (Svelte 5)                                 │          │ Caddy (TLS, static, proxy)    │
 │   │ commands → mutations                      │          │   │                           │
 │   ▼                                           │  WS/HTTP │   ▼                           │
 │ Store (in-memory, reactive) ◄── deltas ───────┼──────────┼─ todopia-server (Go)      │
 │   │            ▲                              │  proto   │   api → sync → planner        │
 │   ▼            │                              │          │   notify (reminder loop)      │
 │ IndexedDB  (snapshot + outbox + cursor)       │          │   │                           │
 └───────────────────────────────────────────────┘          │   ▼                           │
         │ presigned PUT/GET                                │ PostgreSQL 17                 │
         ▼                                                  └───────────────────────────────┘
   Cloudflare R2 (attachments, backups)                       Resend (email) · Web Push
```

**Local-first.** All of a user's data lives on the client. Reads and writes hit the in-memory
store synchronously; the sync engine persists to IndexedDB and exchanges mutations/deltas with
the server in the background. The server is the authority that orders and validates changes.

**Decisions (summary)**

| # | Decision | Why |
|---|---|---|
| D1 | Local-first with an own Linear-style sync engine | Instant UI and offline; full control; native clients reuse the protocol. PowerSync adds a heavy extra service; Zero/Replicache are JS-only; ElectricSQL is read-path only. |
| D2 | Protobuf schema in `proto/`, generated for Go, TS, (later) Swift, Kotlin via `buf` | One source of truth across four languages; additive evolution checked by `buf breaking`. |
| D3 | Go + `net/http` (stdlib routing) + `coder/websocket` + pgx + sqlc | Lean, fast, agent-familiar. Fiber is avoided here because fasthttp reuses request contexts after the handler returns — a recurring agent bug class with long-lived WebSocket goroutines. |
| D4 | PostgreSQL 17, no Redis, no Meilisearch | Search is client-side (data is local); fan-out is in-process (single instance). |
| D5 | Svelte 5 SPA (Vite, Tailwind 4), no SSR for the app | Fine-grained runes reactivity, small bundle; local-first needs no SSR. Landing page is prerendered static HTML. |
| D6 | Own calendar engine, no calendar library | Zoom/drag/resize behaviour and performance must be fully ours. |
| D7 | Single command registry | Shortcuts, `⌘K`, menus, undo are views of one table; one entry wires a feature everywhere. |
| D8 | Cloudflare R2 for attachments, direct client upload via presigned URLs | 10 GB free, no egress fees, server spends no CPU/disk on files. |
| D9 | Workspace as the sync partition (one personal workspace per user in v1) | Sharing later adds members, not a new sync model. |
| D10 | Native processes under systemd on the host, no Docker in production | Every MB counts on 4 GB. Docker only for local Postgres. |

---

## 4. Repository layout and layering

```
todopia/
  AGENTS.md                 root guide (CLAUDE.md → symlink)
  proto/                    Protobuf schema — source of truth for the wire format
    todopia/sync/v1/    entities.proto, sync.proto
    buf.yaml, buf.gen.yaml
  server/                   Go module  todopia/server
    cmd/server/             HTTP + WebSocket + reminder loop (long-lived)
    cmd/worker/             one binary, subcommands: migrate, trash-purge, backup-verify
    internal/<block>/<pkg>/
    migrations/             SQL migrations (goose); also the sqlc schema source
    sqlc.yaml
  web/                      Svelte 5 SPA
    src/lib/<layer>/...
    src/app/                shell, routing, wiring
    src/landing/            prerendered static landing page
  deploy/                   Caddyfile, systemd units, release.sh, bootstrap.sh
  docs/
    specs/                  one spec per sub-project / feature milestone
    adr/                    decisions made after this spec, one file each
  apps/ios, apps/android    later
  Makefile, lefthook.yml, docker-compose.yml (local Postgres only)
```

### 4.1 Server blocks (a block imports only blocks strictly below it)

```
6. api        HTTP router, handlers (auth, sync WS, bootstrap, attachments, push), middleware
5. notify     reminder queue computation, reminder loop, Web Push delivery, (later) APNs/FCM
4. sync       mutation apply, change log, hub (fan-out), bootstrap snapshots, pb ↔ domain mapping
3. planner    pure domain: workspace/member, list, task, tag, attachment, schedule,
              recurrence, ordering, trash, normalization rules, quotas
2. identity   accounts, password (argon2id), OAuth (Google/GitHub/LinkedIn), sessions, email verification
1. platform   config, db (pgx pool + sqlc queries), pb (generated), blob (R2), mail (Resend),
              push (Web Push transport), ratelimit, httpx, log, clock, id, arch/layering
```

- `cmd/*` may import anything; it is where wiring happens.
- **Dependency inversion where a lower block must trigger a higher one:** `sync` exposes
  `OnApply(func(ctx, tx, []Change) error)` (runs inside the apply transaction, before commit); `cmd/server` registers `notify`'s reminder
  recomputation there, so reminders are updated in the same transaction without `sync`
  importing `notify`.
- **Enforcement:** `depguard` rules in `.golangci.yml` + `internal/platform/arch/layering`
  test holding the same table (reports the full graph, including test-only imports).
  Adding a package means adding it to that table.
- `planner` holds plain Go domain types and pure functions (`Validate`, `Normalize`,
  `Expand`) — no SQL, no pb. Persistence is sqlc queries in `platform/db`, called from `sync`.

### 4.2 Web layers

```
7. app        shell, routing, layout, wiring of features
6. features/  calendar, sidebar (lists), task-modal, search, palette, backlog, trash, settings, auth
5. widgets/   reusable composed pieces: TaskEditor, TaskRow, ListPicker, DatePicker, RepeatPicker
4. commands/  registry, keymap (incl. sequences), undo/redo stack, context ("when") evaluation
3. model/     client domain: selectors, indexes (by day/list/tag), tree building, recurrence
              expansion, mutation builders mirroring planner rules
2. sync/      store, outbox, transport (WS + HTTP fallback), IndexedDB persistence, rebase
   ui/        design-system primitives & tokens — imports nothing but core
1. core/      generated pb types, id (UUIDv7/v5), time & time zones, fractional index, result types
```

- A layer imports only layers below it. **Features never import each other**; shared pieces
  move down into `widgets/`, cross-feature actions go through `commands/`.
- `ui/` is data-agnostic (no store access); `widgets/` bind ui to the model.
- **Enforcement:** `dependency-cruiser` config in `web/.dependency-cruiser.cjs`, run in
  pre-commit and `make check`.

### 4.3 AGENTS.md files

Root `AGENTS.md` (principles, map, invariants, commands, Definition of Done). Every server
block, every web layer, and every feature directory carries its own `AGENTS.md` with:
**what it is · layer · may import · must not import · invariants · non-obvious facts**.
They are created in M0 together with the directories, and updated in the same commit as any
change that alters them.

---

## 5. Data model

All synced entities share: `id uuid` (client-generated UUIDv7), `workspace_id`, `created_at`,
`updated_at`, `deleted_at` (null = live), `trash_batch_id` (null unless trashed).

### 5.1 Entities

```
workspace      id, name, kind ('personal'), owner_id
member         workspace_id, user_id, role ('owner')            -- the sharing seam
list           id, parent_id → list (nullable; depth ≤ 10; no cycles), name, color, emoji,
               sort_key, kind ('inbox' | 'custom')
task           id, list_id → list, parent_task_id → task (nullable; depth ≤ 10),
               title, description_md, status ('backlog' | 'todo' | 'done'),
               priority (0 none, 1 low, 2 medium, 3 high), sort_key, completed_at,
               schedule_kind ('none' | 'all_day' | 'timed'),
               start_date, end_date            -- all_day: local dates, inclusive
               start_at, end_at, tz            -- timed: instants + IANA zone
               rrule, repeat_mode ('due' | 'completion'), exdates date[],
               reminders jsonb [{before_min} | {at}]
               -- M5b: rrule text ('' = none, a canonical RRULE subset), repeat_mode, exdates
               -- (series wall-clock dates); no repeat without a schedule or on a subtask (ADR 0017)
               -- M5c: reminders jsonb [{before_min} | {days_before, minute}] (≤ 5, the schedule's
               -- kind, none without a schedule; ADR 0018)
               cover jsonb                     -- task covers: one TaskCover (Unsplash photo), null = none (ADR 0020)
               -- notes: status 'note' = no lifecycle, never scheduled (ADR 0030)
tag            id, name, color, sort_key
task_tag       id = UUIDv5(task_id, tag_id), task_id, tag_id
attachment     id, task_id, kind ('image' | 'audio' | 'file'), r2_key, thumb_r2_key,
               mime, size_bytes, name, width, height, duration_ms,
               upload_state ('pending' | 'ready')
               -- M5d: client-created, server-owned lifecycle by description references, not trashable;
               -- keys derived, preview fields and `referenced` written by the server (ADR 0022)
user_settings  workspace-scoped row per user: week_start, time_format, timezone,
               default_view, multiday_count, zoom_px_per_min, header_height_px,
               default_duration_min, default_list_id, theme
```

*(Amended by [ADR 0030](../adr/0030-notes.md): `status` gains `'note'` (`TASK_STATUS_NOTE = 4`, protocol 5):
a task with no lifecycle, never done and never scheduled.)*
*(Amended by [ADR 0035](../adr/0035-wont-do.md): `status` gains `'wont_do'` (`TASK_STATUS_WONT_DO = 5`, protocol 6):
a task closed without being done. Done and won't do are both *closed* and carry `completed_at` as the closing time.)*
*(As built in M3a, `user_settings` holds only the synced preferences `week_start`, `time_format`,
`default_duration_min`; the view fields stay per device and `timezone`, `default_list_id`, `theme`
are seams — [ADR 0011](../adr/0011-preferences-and-view-state.md).)*
*(M5c adds `timezone` (the user's zone for all-day reminders, written from a notifying browser) and
`default_reminders_timed` / `default_reminders_all_day`; `reminder_queue` holds the next fire per (task,
reminder) and `push_subscription` is bound to the session — [ADR 0018](../adr/0018-reminders-server-expansion-and-push.md).)*

Not synced (server-only): `user`, `identity` (oauth links), `session`, `email_token`,
`changes`, `reminder_queue`, `push_subscription`, `storage_usage`.

### 5.2 Rules

- **Schedule.** `none` — no date. `all_day` — floating local dates, rendered in the header;
  `end_date > start_date` = multi-day bar. `timed` — absolute instants + the zone they were
  created in; rendered in the user's current zone; a timed task crossing midnight renders as a
  header bar. Invariant checked by `planner`: fields of the other kinds are null.
- **Ordering.** `sort_key` is a fractional index string (base-62, `generateKeyBetween`).
  A reorder or move is a single-field update; nothing is renumbered. *(Rebalancing: ADR 0006.)*
- **Tags.** Many-to-many via `task_tag` with a deterministic id, so concurrent add/remove from
  two devices converge without conflict.
  *(Link rows have no trash fields and are hard-deleted when unlinked: [ADR 0007](../adr/0007-link-rows-hard-deleted.md).)*
- **Recurrence.** RFC 5545 `rrule` on the task. The client expands future occurrences for
  display. Completing an occurrence: a completed **copy** is created and the original advances
  to the next occurrence (`due` mode: next after current date; `completion` mode: next after
  completion date). Editing one occurrence detaches it as its own task and adds its date to
  `exdates`.
  *(Refined by [ADR 0017](../adr/0017-repeating-tasks-and-occurrences.md): the task's schedule is the current occurrence; `COUNT` counts from it and `UNTIL`
  is a date on the series' wall clock; occurrences are `{id, occurrence date}`, not entities; a schedule change
  of an occurrence detaches it, field edits change the series; a copy carries no subtasks and the series' done
  subtasks reopen; deleting asks "only this / all future / all unfinished"; `Normalize` clears the repeat of an
  unscheduled task.)*
- **Reminders.** Stored on the task. `notify` recomputes `reminder_queue` rows for changed tasks
  in the same transaction (via `sync.OnApply`), expanding recurrence on the server with
  `rrule-go`.
  *(Amended by [ADR 0018](../adr/0018-reminders-server-expansion-and-push.md): reminders are relative to the
  start and of the schedule's kind (`Normalize` drops the other kind and clears them without a schedule); an
  all-day reminder fires on `user_settings.timezone`; the server expands with its own Go port of the client's
  expander (`planner/recurrence`, `planner/series`), bound by the shared corpora — no `rrule-go`.)*
- **Backlog normalization.** After field-level merge, `planner.Normalize` enforces
  `status = backlog ⇒ schedule_kind = none`: if a merge produced a backlog task with a
  schedule, status becomes `todo`. Normalization results are part of the emitted change.
  *(Amended by [ADR 0030](../adr/0030-notes.md): the `note` status joins the rule — `status = note ⇒
  schedule_kind = none, rrule = '', exdates = [], reminders = [], completed_at = null, priority = 0,
  header_sort_key = ''`; a merge that produced a note with a schedule makes it `todo` and keeps the schedule.)*
- **Trash.** `delete` sets `deleted_at` and a `trash_batch_id` shared by everything trashed by
  one action (a list's subtree, a task's subtasks). `restore` takes a batch. The daily
  `trash-purge` worker hard-deletes batches older than 30 days and their R2 objects, emitting
  `purge` changes.
  *(Amended by [ADR 0016](../adr/0016-trash-in-the-store-and-batch-purge.md): a `purge` that carries a
  `trash_batch_id` hard-deletes the whole batch and every trashed row nested in it, leaf first, as one
  mutation; "Delete forever", "Empty trash" and the worker use it.)*
  *(Attachments are not trashable: a task's purge purges or re-homes them, and their objects are deleted through an
  outbox — [ADR 0022](../adr/0022-attachments.md).)*
- **Inbox** is created with the workspace, cannot be deleted, cannot have a parent.

---

## 6. Sync protocol

### 6.1 Transport

One WebSocket per tab/device at `/sync/ws`, binary Protobuf frames, authenticated by the
session cookie on upgrade with an `Origin` check. HTTP fallback with the same messages:
`POST /sync/push`, `GET /sync/pull?ws=&since=`. Heartbeat every 25 s; reconnect with jittered
exponential backoff (max 30 s).

### 6.2 Bootstrap

`GET /sync/bootstrap?ws=` → compressed Protobuf `Snapshot{entities…, sync_id}` of live
entities, plus done tasks completed within 90 days. Older done tasks and trash load lazily via
paged `GET /sync/archive?ws=&kind=&cursor=`. The client stores the snapshot and cursor in
IndexedDB; subsequent starts render from IndexedDB without the network.
*(Amended by [ADR 0014](../adr/0014-device-archive.md): after the first catch-up the device pulls
every older done task with its links (`kind=done`, newest completion first) into a separate IndexedDB
store that is never hydrated; an archived task enters the store when a search shows it (memory only)
or a delta changes it (persisted); a bootstrap replace clears the archive; `kind=trash` comes with
M5's Trash view.)*
*(Amended by [ADR 0035](../adr/0035-wont-do.md): "done" here is "closed": a won't-do task is windowed and archived
like a done one, and `kind=done` serves every closed task.)*
*(Amended by [ADR 0016](../adr/0016-trash-in-the-store-and-batch-purge.md): the snapshot also carries every
trashed list, task and tag (with the links of the trashed tasks and their live ancestors), so the store holds
the whole trash; `kind=trash` is not built.)*

### 6.3 Mutations (client → server)

```proto
message Mutation {
  string client_mut_id = 1;          // UUIDv7, idempotency key
  EntityKind entity    = 2;
  string id            = 3;
  Op op                = 4;          // CREATE | UPDATE | DELETE | RESTORE | PURGE
  oneof patch { TaskPatch task = 10; ListPatch list = 11; TagPatch tag = 12; ... }
  google.protobuf.FieldMask mask = 5; // fields set by this mutation
  string trash_batch_id = 6;          // DELETE/RESTORE
}
message PushRequest { string workspace_id = 1; repeated Mutation mutations = 2; }
message PushResponse { repeated Ack acks = 1; repeated Reject rejects = 2; }
```

- The client applies the mutation to its store immediately, appends it to the IndexedDB
  **outbox**, and sends outbox batches in order.
- **Server apply (per workspace, serialized):** in one transaction —
  `SELECT … FROM workspace WHERE id = $1 FOR UPDATE`; for each mutation: dedupe by
  `client_mut_id`, load the current row, merge the masked fields, `planner.Validate` +
  `planner.Normalize`, write the row, increment `workspace.last_sync_id`, insert into
  `changes`, run `OnApply` hooks; commit; publish to the hub.
- *(Amended by [ADR 0016](../adr/0016-trash-in-the-store-and-batch-purge.md): `RESTORE` and a `PURGE`
  with a `trash_batch_id` act on the whole batch rooted at `id`; the client's optimistic view applies a
  pending one to every row of that batch.)*
- Per-workspace serialization makes `sync_id` **gapless and commit-ordered** within a
  workspace (a global sequence can commit out of order and make a client skip a change).
  Contention is negligible: one workspace = one person's devices.
- Response per mutation: `Ack{client_mut_id, sync_id}` or `Reject{client_mut_id, code, message}`.
  A rejected mutation is dropped from the outbox, its effect is rolled back locally (§6.6), and
  a toast explains why. Retries of an already-applied `client_mut_id` return the original ack.

### 6.4 Conflict resolution

- **Field-level last-writer-wins in server arrival order.** Two devices editing different
  fields of one task both win; the same field — the later arrival wins.
- **Delete wins over update:** an `UPDATE` to a trashed entity is rejected with
  `code = DELETED`. `RESTORE` is explicit.
- **Structural rules are validated after merge** (depth ≤ 10, no cycles, list exists, Inbox
  immutable). A merge that would violate them is rejected.
- No CRDT for `description_md` in v1 (LWW). Seam: a per-field merge strategy hook in `sync`.

### 6.5 Deltas (server → clients)

```
changes(workspace_id, sync_id, entity, entity_id, op, patch bytea, mask text[],
        client_mut_id, created_at)   PRIMARY KEY (workspace_id, sync_id)
```

- After commit the in-process **hub** pushes `Delta{sync_id, changes…}` to every connected
  device of the workspace (including the author, which uses `client_mut_id` to match acks).
- A reconnecting client sends `Subscribe{workspace_id, since}` and receives the missed changes.
  If the gap exceeds 10 000 changes or `since` is older than retention, the server answers
  `ResetRequired` and the client re-bootstraps.
- `changes` retention: 30 days (pruned by the daily worker).
- Multi-instance seam: hub publishes through Postgres `LISTEN/NOTIFY` when a second server
  process appears. Not built in v1.

### 6.6 Client state and rebase

The client keeps **confirmed state** (server-acknowledged) and the **outbox** (pending
mutations). Visible state = confirmed + pending applied in order. When a delta arrives for an
entity with pending mutations, the client applies the delta to that entity's confirmed copy and
re-applies its pending patches — per entity, so the cost is proportional to the change, and a
remote edit never clobbers a drag in progress. Entities without pending mutations take the
delta directly.

Each tab is an independent sync client. Outbox entries are idempotent by `client_mut_id`, so
a duplicate send from two tabs after a crash is harmless. Seam: move the engine into a
SharedWorker later.

### 6.7 Undo / redo

Purely client-side. When a command applies mutations, it records the **inverse** computed from
the pre-image of the affected fields (create ↔ purge, delete ↔ restore, update ↔ update with
old values). `⌘Z` sends the inverse as ordinary mutations; `⇧⌘Z` re-sends the forward ones.
One command = one undo step, however many mutations it produced. Stack depth 100 per tab.
*(As built in M1c, the runner computes the inverse from the pre-image; commands return only
mutations — [ADR 0004](../adr/0004-command-results.md).)*
*(A preference change is no undo step: [ADR 0011](../adr/0011-preferences-and-view-state.md).)*
*(Neither are "Delete forever" and "Empty trash", which ask first: [ADR 0016](../adr/0016-trash-in-the-store-and-batch-purge.md).)*
Undo therefore syncs to every device with no server API.

### 6.8 Protocol evolution

`proto/` changes are additive only: never reuse or renumber a field, never change a type.
`buf lint` and `buf breaking` (against `main`) run in pre-commit. The server supports the
current and previous protocol version (`Hello{protocol_version}` on connect); a client that is
too old receives `UpgradeRequired`.
*(M5b raises the version to 2 and requires it: a client that knows no repeat would end a series by
completing it — [ADR 0017](../adr/0017-repeating-tasks-and-occurrences.md).)*
*(M5c raises it to 3 with minimum 2: a version-2 client only ignores reminders —
[ADR 0018](../adr/0018-reminders-server-expansion-and-push.md).)*

---

## 7. Web client

### 7.1 Stack

Svelte 5 (runes) · Vite · TypeScript strict · Tailwind 4 · `@bufbuild/protobuf` (protobuf-es) ·
`idb` · `@floating-ui/dom` · MiniSearch · TipTap (ProseMirror) with markdown in/out ·
`rrule` · Temporal API (with `temporal-polyfill` loaded only when `globalThis.Temporal` is
missing — verify browser support in M0) · Vitest · Playwright · pnpm.
*(M5b uses no `rrule` package: an own expander for the accepted subset in `model/recurrence` — [ADR 0017](../adr/0017-repeating-tasks-and-occurrences.md).)*

### 7.2 Store

- One `SvelteMap<id, Entity>` per entity kind; each entity object is `$state` so editing one
  task re-renders only its views.
- Incremental indexes maintained on apply: tasks by day key, by list, by tag, by parent;
  lists by parent. Selectors are `$derived` over indexes, never full scans in render paths.
- IndexedDB writes are batched once per animation frame.
- Warm start: hydrate from IndexedDB → render → connect → catch up from cursor.
  *(The device archive is not hydrated and archived rows are not in the store until admitted or
  promoted: [ADR 0014](../adr/0014-device-archive.md).)*

### 7.3 Task editor

One `TaskEditor` widget in two modes: **compact** (mini popover, Floating UI, anchored to the
task) and **full** (full-screen modal with ×, `Esc` closes). TipTap editor with `/` commands is a
lazily loaded chunk fetched on first open. Attachments: paste/drop images, record voice via
MediaRecorder (Opus/WebM), pick files; image thumbnails (256 px WebP) are generated on the
client before upload. *(Task covers, [ADR 0020](../adr/0020-task-covers.md): an image attachment used as a
cover needs a 640 px thumbnail served from a stable, cacheable URL rather than a 302 to a presigned URL — M5d.)*

### 7.4 Search

MiniSearch index in a Web Worker over title, description and tag names, updated
incrementally from store changes. Works offline; target < 10 ms for 10 000 tasks.
*(As built in M4a: the [M4a spec](2026-11-15-m4a-command-palette-design.md) §7. Amended by
[ADR 0014](../adr/0014-device-archive.md): the index also holds the archived tasks, and the worker
resolves tag names itself from tag ids; the sidebar's search field and `⌘F` are the
[M4b spec](2026-11-16-m4b-sidebar-search-design.md).)*

---

## 8. Commands, shortcuts, palette

### 8.1 Command registry

```ts
interface Command {
  id: string;                       // 'task.create', 'view.week', 'settings.theme.dark'
  title: string;                    // shown in ⌘K
  keywords?: string[];
  shortcut?: string | string[];     // 'c', 'mod+k', 'g i'
  when?: (ctx: CommandContext) => boolean;   // e.g. a task is selected, calendar focused
  run: (ctx: CommandContext, args?) => CommandResult;  // returns mutations + inverse
}
```

- Everything user-visible is a command: creating, editing, navigation, view switching, every
  setting. **A setting that is not a command does not exist.**
- The keymap is derived from the registry (single keys, `mod+` combos, two-key sequences with a
  1 s timeout). Single-key shortcuts are disabled while a text input or editor has focus.
- `⌘K` palette lists commands (filtered by `when`) plus lists, tags and tasks (via search),
  fuzzy-ranked with recent-use boost.
- Context menus are command lists filtered by `when`.

*(Amended by [ADR 0013](../adr/0013-command-variants.md): a command may list the argument sets it
offers (`variants`), each a palette row; the subject of a task command is supplied the same way.)*
*(Amended by [ADR 0015](../adr/0015-selection-and-key-bindings.md): a command may bind keys with
arguments (`keys`), and the subject of a task command is the selection — app-owned UI state behind
`UiPorts` — else the open editor's task.)*

### 8.2 Undo integration

`CommandResult = { mutations, inverse }`; the commands layer pushes it to the undo stack and
hands mutations to sync. Commands never call the network or write the store directly.
*(Refined by [ADR 0004](../adr/0004-command-results.md): commands return mutations or an effect;
the runner derives the inverse.)*
*(Amended by [ADR 0005](../adr/0005-effects-run-data-commands.md): an effect may start a data
command through `ctx.run` after an await; internal commands are not offered in menus.)*
*(Amended by [ADR 0008](../adr/0008-undo-coalescing.md): consecutive runs with the same coalesce
key share one undo step — one per description editing session.)*
*(Amended by [ADR 0011](../adr/0011-preferences-and-view-state.md): a data result may carry
`undo: false`; the runner then pushes no undo entry.)*

### 8.3 Shortcuts (v1)

| Key | Command |
|---|---|
| `c` | New task |
| `⌘K` | Command palette |
| `⌘F` | Search |
| `⌘Z` / `⇧⌘Z` | Undo / Redo |
| `d` / `w` / `m` | Day / Week / Multi-day view (Month, later, gets `⇧M`) |
| `t` | Go to today |
| `←` / `→` | Previous / next period |
| `g i` · `g c` | Go to Inbox · Calendar (`g b` / `g t`, Backlog · Trash, come with those views in M5: [M4a spec](2026-11-15-m4a-command-palette-design.md) §10) |
| `j` / `k` | Next / previous item in a list |
| `x` | Complete selected task |
| `1` `2` `3` `0` | Priority High / Medium / Low / None on selected task |
| `Enter` / `Space` | Open selected task (popover / full modal) |
| `Backspace` / `Delete` | Move selected task to trash |
| `Esc` | Close popover/modal, cancel a gesture |
| `?` | Shortcut cheat sheet |

*(The selection keys above — `j` / `k`, `x`, `1 2 3 0`, `Enter` / `Space`, `Backspace` / `Delete` — act on
the selection of [ADR 0015](../adr/0015-selection-and-key-bindings.md); M4c adds `⌥↑` / `⌥↓` (move up /
down), `⇧` + arrows (15 minutes / a day), `g d` (go to date) and `⇧C` (new task in the calendar):
[M4c spec](2026-11-16-m4c-selection-design.md) §5.3.)*
*(`g b` / `g t` open and close the Backlog and Trash panels, and `b` moves the selected task to or out of
the backlog: [M5a spec](2026-11-16-m5a-backlog-trash-design.md) §5.)*

---

## 9. Calendar engine

### 9.1 Coordinates and zoom

Every timed card is positioned with
`top: calc(var(--start-min) * var(--px-per-min))` and
`height: calc(var(--dur-min) * var(--px-per-min))`. Pinch (`wheel` with `ctrlKey` on Chrome/
Firefox trackpads; `gesturestart/change` on Safari) updates **only** `--px-per-min` inside a
`requestAnimationFrame` and adjusts `scrollTop` so the time under the cursor stays put. No
component re-renders during zoom. The final value is persisted to settings (debounced).

### 9.2 Gesture state machine

A pure TypeScript finite-state machine, no DOM, unit-tested:

```
idle ─pointerdown(empty slot)─► pressing ─move>4px─► creating ─pointerup─► commit
idle ─pointerdown(card body)──► pressing ─move>4px─► moving   ─pointerup─► commit
idle ─pointerdown(top/bottom)─► resizing-y ──────────────────── pointerup─► commit
idle ─pointerdown(left/right)─► resizing-x ──────────────────── pointerup─► commit
pressing ─pointerup─► click (popover) · two clicks < 300 ms ─► double-click (modal)
any active ─Esc / pointercancel─► cancel
```

During a gesture only a ghost element moves via `transform` (pointer capture, rAF-throttled).
The store changes **once**, on commit: one mutation, one undo step. Snap 15 min (setting),
`Alt` disables snapping. Dragging near the scroll edges auto-scrolls.

As built in M3b: [ADR 0012](../adr/0012-calendar-gestures.md) (the draft, the touch lift beside this machine, resize zones dragged across their axis, the drop point and lost pointer capture).

### 9.3 Layout

Pure, memoized functions:
- `layoutDay(tasks) → {id, column, columns}` — overlapping timed tasks packed into columns.
- `layoutHeader(range, tasks) → {id, lane, startCol, span}` — all-day and multi-day bars packed
  into lanes; overflow collapses to "+N".
Memoized per day key and invalidated by the by-day index.

### 9.4 Virtualization

Only the visible range plus one viewport of buffer on each side is rendered. Recurring
occurrences are expanded only for the rendered range.
*(As built in M5b: per rendered day, a derived list of its virtual occurrences beside its own tasks, over a
`repeat` index of the store — [ADR 0017](../adr/0017-repeating-tasks-and-occurrences.md).)*

---

## 10. Server

### 10.1 Stack

Go (latest stable at M0) · `net/http` with method/pattern routing · `coder/websocket` · pgx v5 ·
sqlc · goose (embedded migrations) · `golang.org/x/crypto/argon2` · `golang.org/x/oauth2` +
`coreos/go-oidc` · `aws-sdk-go-v2/service/s3` (R2 presign) · `webpush-go` · `rrule-go` ·
`golang.org/x/time/rate` · `log/slog` · Sentry (only if DSN is set).
*(M5c: no `rrule-go` — the server's own expander; `webpush-go` pinned at a pseudo-version and wrapped by
`platform/push` — [ADR 0018](../adr/0018-reminders-server-expansion-and-push.md).)*

### 10.2 Auth

- Sessions: opaque random token, SHA-256 hashed in `session`, sent as
  `HttpOnly; Secure; SameSite=Lax` cookie; same-origin + `SameSite=Lax` is the CSRF defence.
  Native clients later get bearer tokens from the same session table (seam).
- Email + password: argon2id, email verification required before first sync, reset by
  emailed one-time link (Resend), rate-limited. *(M1b uses 6-digit codes instead — [ADR 0003](../adr/0003-identity-codes-and-local-sign-out.md).)*
- OAuth: Google (OIDC), GitHub, LinkedIn (OIDC). Accounts link by verified email.
- First sign-in creates the personal workspace, its Inbox and `user_settings`. *(`user_settings` waits for the milestone that defines it — ADR 0003.)*

### 10.3 Attachments

`POST /api/attachments/presign {task_id, mime, size}` → checks quota (1 GB per user, 25 MB per
file) → returns presigned PUT URLs for the object and thumbnail. The client creates the
`attachment` entity (`upload_state = pending`) through sync, uploads, then updates it to
`ready`. Downloads: `GET /api/attachments/{id}` → 302 to a short-lived presigned GET.
Offline: the blob waits in IndexedDB and uploads when online. R2 bucket CORS allows only the
app origin.
*(Amended by [ADR 0022](../adr/0022-attachments.md): previews are streamed at a stable URL with an immutable cache
and prefetched to the device; the quota is per user (default 1 GiB) over referenced attachments with no per-file cap;
the client sends only CREATE and `POST /api/attachments/{id}/complete` makes a row ready.)*

### 10.4 Reminders

`reminder_queue(task_id, fire_at, occurrence_date)` maintained in the sync transaction. The
reminder loop in `cmd/server` claims due rows with `FOR UPDATE SKIP LOCKED`, sends Web Push to
every subscription of the user, and sleeps until the next `fire_at` (woken early by inserts).
Notification click opens the task. Stale subscriptions (HTTP 404/410) are deleted.
*(M5b stores and validates what the queue needs; the expansion's semantics are fixed by a shared corpus,
`proto/testdata/recurrence/`, and the mapping in the [M5b spec](2026-11-17-m5b-repeat-design.md) §7.4 — [ADR 0017](../adr/0017-repeating-tasks-and-occurrences.md).)*
*(As built in M5c — [ADR 0018](../adr/0018-reminders-server-expansion-and-push.md): `reminder_queue` holds the next
fire per (task, reminder code), recomputed as a diff in `OnApply` (a due row survives unrelated edits); the loop
claims due rows into a 2-minute lease, sends outside any transaction, finalizes only its own lease, and wakes on
`LISTEN tp_reminders`; a row more than 1 h late is not sent; subscriptions (Web Push, VAPID) are session-bound
device state registered over HTTP (`/api/push/*`); 404 / 410 / 400 / 403 delete a subscription.)*

### 10.5 Rate limits and quotas

In-process token buckets per user and per IP (auth endpoints stricter). Soft cap 50 000 live
tasks per workspace. All limits live in `planner` (quotas) and `platform/ratelimit`.

---

## 11. Infrastructure and deploy

**Host:** Hetzner CX23, Ubuntu LTS, x86_64.

- **Caddy** — automatic TLS for `todopia.app`, serves the SPA and landing statically with
  immutable caching for hashed assets, proxies `/api/*` and `/sync/*` (WebSocket) to the server.
  *(Its CSP allows `img-src 'self' https://images.unsplash.com blob: data:` for hotlinked task covers,
  [ADR 0020](../adr/0020-task-covers.md).)*
- **todopia-server** — systemd unit, `Restart=always`, runs as an unprivileged user.
- **PostgreSQL 17** from apt, tuned for 4 GB (`shared_buffers=1GB`, `effective_cache_size=2.5GB`,
  `work_mem=16MB`, `max_connections=50`).
- **systemd timers:** `trash-purge` (daily; also prunes `changes` > 30 days and expired
  sessions/tokens) *(as built: `prune` is its own daily job since M0 and `trash-purge` its own since M5a —
  [ADR 0016](../adr/0016-trash-in-the-store-and-batch-purge.md))*, `backup` (daily `pg_dump` → `age` encryption → R2, 14 daily copies kept;
  `backup-verify` restores the latest into a scratch database weekly).
- **Email:** Resend behind `platform/mail`.
- **Logs:** `slog` JSON → journald. `/healthz`. Sentry optional.

**Local development:** `docker compose up` (Postgres only), `make dev` runs the Go server with
live reload and Vite with a proxy for `/api` and `/sync`.

**Release (`make deploy`):** cross-compile `linux/amd64`, build web → rsync to
`/srv/todopia/releases/<sha>` → run `worker migrate` → atomically switch the `current`
symlink → `systemctl restart todopia-server` → health check. Rollback = previous symlink.
Clients reconnect automatically; the offline outbox loses nothing. Migrations are
backward-compatible with the previous release (expand → migrate → contract).

**No hosted CI** — `make check` runs everything locally (as in the owner's earlier projects). *(Since the public
release, GitHub Actions runs the functional checks on every pull request and push to `main`; the budgets, the native
gates and the daily full `make check` stay on the maintainer's machine: [ADR 0066](../adr/0066-hosted-ci-functional-checks.md).
Since 2026-12-22 `make check` runs what the change touches and GitHub every functional test:
[ADR 0090](../adr/0090-fast-tests.md).)*

---

## 12. Testing and quality gates

| Level | What |
|---|---|
| **Sync convergence (property-based)** | N simulated clients issue random mutations, disconnect, reconnect, race; afterwards every client's state equals the server's. In Go (engine + real Postgres) and in TS (client rebase against a fake server). The most important test in the repo. |
| Go unit | `planner` rules: depth, cycles, normalization, recurrence advance, trash batches, quotas. |
| Go integration (`-tags=integration`) | sync apply/dedupe/ordering, auth flows, reminder queue — Postgres via testcontainers. |
| Web unit (Vitest) | gesture FSM, layout functions, fractional index, rrule expansion, rebase, undo inverses, keymap sequences. |
| E2E (Playwright) | drag-create, move, resize-y, resize-x, pinch-zoom (CDP), header create/resize, popover vs modal, sidebar DnD, offline → edit → online, `⌘Z`/`⇧⌘Z`, `⌘K`. |
| Performance | Playwright trace on a seeded week with 500 tasks: frame times during drag/zoom; `size-limit` on the shell bundle. |

**Pre-commit (lefthook, ~seconds):** gofmt, golangci-lint (new issues only, includes depguard),
oxlint + eslint, svelte-check, dependency-cruiser, `buf lint` + `buf breaking`, sqlc diff,
gitleaks.
**`make check`:** everything above plus all tests, e2e, and performance budgets. *(Amended by [ADR 0090](../adr/0090-fast-tests.md).)*

### 12.1 Performance budgets (enforced by `make check`)

| Budget | Target |
|---|---|
| App shell JS (gzip, excluding lazy editor) | ≤ 206 KB, accepted in [ADR 0070](../adr/0070-shell-budget-goals.md); 206.5 KB for the AI assistants is proposed in [ADR 0073](../adr/0073-shell-budget-consent-route.md), awaiting the owner (`.size-limit.json` holds 206.5 KB meanwhile, so the branch's checks pass); 206.75 KB with the goal steps' drag and order in [ADR 0074](../adr/0074-shell-budget-goal-steps.md); 207.75 KB for a list's goal in [ADR 0077](../adr/0077-shell-budget-list-goal.md); 208.75 KB for the minimal redesign in [ADR 0082](../adr/0082-budgets-minimal-redesign.md); 209 KB for the landing redesign in [ADR 0083](../adr/0083-budgets-landing-redesign.md); 209.5 KB for more calendar providers in [ADR 0086](../adr/0086-shell-budget-calendar-providers.md); 210.25 KB for the sidebar and calendar polish of 2026-12-21, [ADR 0088](../adr/0088-shell-budget-polish-2026-12-21.md) *(209.75 KB until it, for the Microsoft To Do import, [ADR 0085](../adr/0085-budgets-microsoft-todo-import.md) (amendment); 208 KB until the minimal redesign, [ADR 0081](../adr/0081-shell-budget-drag-fixes.md); 150 KB until M5c, 160 KB until multi-selection, 165 KB until duplicate tasks, 166 KB until the UX polish pass, 168 KB until the UX polish pass 3, 169 KB until the UX polish pass 4, 170 KB until the settings polish, 171 KB until themes, 174 KB until Christmas's moment, 175 KB until Won't do, 176 KB until the TickTick import, 177 KB until list covers, 178 KB until external calendars, 182 KB until app icons, 183 KB until the app mascot, 184 KB until drawing a task's polish, 185 KB until the top bar's controls and the app's tooltip, 186 KB until hide the night, 191 KB until weather, 193 KB until onboarding, 193.5 KB until the 2026-12-01 test fixes, 194 KB until sidebar Collapse all, 194.5 KB until task links, 195.5 KB until billing, 199 KB until the welcome tour waits for the first catch-up, 199.5 KB until `main`'s raises of 2026-12-11 (200.25, 200.5 and 201 KB, without an ADR), 201 KB until goals; [ADR 0019](../adr/0019-shell-budget-160-kb.md), [ADR 0024](../adr/0024-shell-budget-165-kb.md), [ADR 0026](../adr/0026-shell-budget-166-kb.md), [ADR 0027](../adr/0027-shell-budget-168-kb.md), [ADR 0028](../adr/0028-shell-budget-169-kb.md), [ADR 0029](../adr/0029-shell-budget-170-kb.md), [ADR 0031](../adr/0031-shell-budget-171-kb.md), [ADR 0032](../adr/0032-shell-budget-174-kb.md), [ADR 0034](../adr/0034-shell-budget-175-kb.md), [ADR 0036](../adr/0036-shell-budget-176-kb.md), [ADR 0038](../adr/0038-shell-budget-177-kb.md), [ADR 0040](../adr/0040-shell-budget-178-kb.md), [ADR 0046](../adr/0046-shell-budget-182-kb.md), [ADR 0049](../adr/0049-shell-budget-183-kb.md), [ADR 0052](../adr/0052-shell-budget-mascot.md), [ADR 0053](../adr/0053-shell-budget-185-kb.md), [ADR 0054](../adr/0054-shell-budget-186-kb.md), [ADR 0055](../adr/0055-shell-budget-hide-night.md), [ADR 0057](../adr/0057-shell-budget-weather.md), [ADR 0058](../adr/0058-shell-budget-onboarding.md), [ADR 0060](../adr/0060-shell-budget-test-fixes.md), [ADR 0061](../adr/0061-shell-budget-collapse-all.md), [ADR 0063](../adr/0063-budgets-task-links.md), [ADR 0065](../adr/0065-shell-budget-billing.md), [ADR 0067](../adr/0067-shell-budget-tour-catch-up.md), [ADR 0070](../adr/0070-shell-budget-goals.md), [ADR 0073](../adr/0073-shell-budget-consent-route.md))* |
| Warm start (IndexedDB) to interactive | ≤ 500 ms on an M1-class laptop |
| Interaction → paint | ≤ 16 ms p95 |
| Drag / zoom with 500 tasks in view | 60 fps (no frame > 20 ms) |
| Server mutation apply | ≤ 5 ms p50 |
| AI assistant read: `get_agenda`, one week of a 10 000-task workspace, the whole tool call | ≤ 25 ms p50 (`TestAgendaBudget`; AI assistants spec §5) |
| Search, 10 000 tasks | < 10 ms |
| Server idle RSS / with 1 000 WS clients | < 100 MB / < 250 MB |

Client budgets are measured on the production runtime ([ADR 0009](../adr/0009-budgets-measure-production-runtime.md)).

---

## 13. Milestones

| | Milestone | Done when |
|---|---|---|
| **M0** | Foundation | Monorepo, tooling, lefthook, both layering guards, `proto/` + codegen, migrations skeleton, all block/layer `AGENTS.md`, `make dev/check/deploy` skeletons, Caddy + systemd on the host serving a placeholder. |
| **M1** | Core | Auth (email+password, Google, GitHub, LinkedIn), workspace + Inbox, sync engine with the convergence test, command registry + undo/redo, minimal task CRUD in a list. |
| **M2** | Lists & tasks | Design system from Better Design (owner picks; `ui` rebuilt on it) first, then sidebar (nesting, colors, List/Tag/Priority grouping, DnD reorder/move), TaskEditor (popover + modal), subtasks, priority, tags, markdown description. |
| **M3** | Calendar | Day/Week/Multi-day, timed + all-day, header, all gestures, zoom, sidebar → calendar DnD. |
| **M4** | Keyboard layer | `⌘K` palette, full shortcut set, `⌘F` search, `?` cheat sheet. |
| **M5** | Remaining features | Repeat, reminders (Web Push), attachments (R2), trash, backlog. |
| **M6** | Launch | Budgets green, offline e2e, backups verified, landing page, production launch. |

Each of M1–M6 starts with its own spec in `docs/specs/` and an implementation plan.

---

## 14. Seams for later (designed for, not built)

| Later feature | Seam that already exists |
|---|---|
| Sharing / collaboration | `workspace` + `member`; sync partitioned by workspace |
| Native iOS/macOS/Android | Protobuf schema + codegen; bearer tokens from the session table; APNs/FCM in `notify` |
| Second server instance | hub over `LISTEN/NOTIFY` |
| Collaborative text editing | per-field merge strategy hook in `sync` |
| SharedWorker sync | engine isolated behind `sync/` API |
| Month/Year/Agenda views | view registry in `features/calendar`; `⇧M` reserved |
| External calendars | built: [spec 2026-11-27](2026-11-27-external-calendars-design.md), [ADR 0045](../adr/0045-external-calendars.md) (read-only kinds the server writes) |

---

## 15. To verify during M0

- Browser support of the Temporal API in current Safari/Chrome/Firefox (decides whether the
  polyfill is needed at all).
- TipTap markdown round-trip package choice (fidelity of lists, code, checkboxes).
- Safari trackpad pinch events vs `ctrlKey` wheel behaviour on the target versions.
- R2 presigned PUT + CORS from the app origin. *(M5d: verified against a local S3 stand-in; `worker blob-check` runs
  it against real R2 at deploy — ADR 0022.)*
