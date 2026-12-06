# M4b — Sidebar Search & Archive Design

- **Status:** done (as built), 2026-11-16, merged into `main` (`169019a`); written and built
  overnight by the agent under the owner's standing authorization ("decide open questions yourself,
  mark them [agent]"); **the [agent] decisions await the owner's review**. What changed while building
  it: the [plan's as-built deviations](../plans/2026-11-16-m4b-sidebar-search.md#as-built-deviations)
  (E1–E11; e.g. the draft key is `n:<group key>`, not `d:`). Every
  `[agent]` decision is listed with its reason and its cost if wrong in §3.2.
- **Parent:** [foundation design](2026-11-11-foundation-design.md) §5 (data model), §6.2 (bootstrap,
  the paged archive endpoint), §6.5–§6.6 (deltas, rebase), §7.2 (store), §7.4 (search), §8.3
  (`⌘F`), §12.1 (budgets). Input: [M4 brainstorm decisions](2026-11-15-m4-keyboard-layer-decisions.md)
  §4. Builds on [M1a](2026-11-12-m1a-sync-engine-design.md) (engine, persistence, bootstrap),
  [M2b](2026-11-13-m2b-lists-sidebar-design.md) (the sidebar rows, the target list),
  [M2c](2026-11-14-m2c-task-details-design.md) (tags, links, ADR 0007) and
  [M4a](2026-11-15-m4a-command-palette-design.md) (the search worker, `engine.onChange`, the
  palette). Adds [ADR 0014](../adr/0014-device-archive.md) (§10).
- **Milestone split (owner, 2026-11-15):** M4a command palette (done) → **M4b sidebar search &
  archive** (this) → M4c selection.
- **Development is local-only.**

Legend: **[owner]** decided by the owner (binding); **[agent]** decided by the agent overnight
(reason and cost in §3.2); **[finding]** a fact checked in the code on `main` (`a19a5cb`).

---

## 1. Intent

Search becomes the sidebar's front door and covers everything the user ever wrote. The top field
of the sidebar ("Add a task to Inbox" today) becomes the search field; typing replaces the lists
with results; `⌘F` jumps there. Old completed tasks, which the device never held (the bootstrap
sends only the last 90 days), are pulled once in the background into a device archive that the
search worker indexes but the reactive store does not load, so start-up stays as fast as today.
Creating a task moves to "+ Add task" rows at the end of every group, and `c` opens the right one.

**Goals**

- **Search field [owner: option 2].** The top sidebar field is the search; results replace the
  lists; `⌘F` focuses it; `#tag` filters by tag.
- **All time [owner].** A search finds every task of the workspace that is not trashed: live,
  recently done, and done long ago.
- **Archive on the device [owner: option A].** `GET /sync/archive` (paged) fills a new IndexedDB
  object store in the background; archived rows stay out of the reactive store; the worker indexes
  them; deltas keep them current; it fixes the ADR 0007 known limit (an old task reopened on another
  device arriving without its links and subtasks).
- **Task creation moves [owner: option A].** The top input is gone; each group ends with a
  "+ Add task" row that opens an inline field there; `c` opens the row of the target group.
- Warm start, search and typing budgets of foundation §12.1 hold with a large archive.

**Non-goals (M4c)**

- The selection model and its keys (`j`/`k`, `x`, `1 2 3 0`, `Enter`/`Space`, `Delete`) — in the
  results too. Keyboard reorder, tree keyboard navigation, the calendar's Tab order.
- `#tag` typed in a task title (M2c follow-up).

**Non-goals (M5)**

- The Backlog and Trash views (`g b` / `g t`). The archive endpoint is designed so that the Trash
  view can use `kind=trash` (§4.6); M4b does not serve it.

**Non-goals (later; seams noted)**

- Browsing the calendar into the past beyond the window from the archive (a range read of the
  archive store, §5.9).
- A server-side search, saved searches, search filters other than `#tag`, search in the palette by
  `#tag` (the palette keeps plain text).
- Cross-tab coordination of the archive pull (ADR 0002's cross-tab seam).

**Anti-goals** (a failure even if it works)

- A warm start that reads, decodes or indexes the archive before the first paint.
- A search that waits on the network, or a result list that jumps while the user moves through it.
- An archived row that lands in the reactive store and stays there across reloads without having
  changed (the store would grow with history again).
- A tag rename or a link change that needs every archived task re-read on the main thread.
- A second way to create a task that bypasses `task.create`, or a creation field that is a command
  outside the registry.

## 2. Findings [finding]

- **F1 — what the bootstrap leaves out.** `TasksForBootstrap` (`server/internal/platform/db/queries/task.sql`)
  sends live tasks that are not done, done tasks with `completed_at >= now − 90 d`, and every live
  ancestor of an included task regardless of the window; `TaskTagsByTasks` sends the links of
  exactly those tasks, whatever their tag's state. So the device lacks exactly: done, non-trashed
  tasks completed before the window that are not ancestors of an included task, and their links.
  Trashed rows are never sent. The window is the server constant `bootstrapDoneD = 90`.
- **F2 — the store never ages rows out.** A task enters `engine.tasks` by the bootstrap or a delta
  and leaves only by a PURGE or the next bootstrap replace. A device that stays online holds every
  task it saw completed since its last bootstrap.
- **F3 — List mode shows every done task the store holds** under a list's "Completed (N)"
  (`model/sidebar.ts` `listSection`, newest completion first); Priority and Tag modes show none.
- **F4 — the change feed reports visible changes only.** `engine.onChange` lists ids whose
  visible row was created, removed or changed; a delta PURGE of a row the store never held recomputes
  to "absent → absent" and is not reported.
- **F5 — the M4a index needs the tagged tasks to rename a tag.** `lib/search/client.ts` builds a
  document with the names of its task's live tags and, on a tag change, re-posts every task of
  `engine.taggedWith(tag)` — links of the store only.
- **F6 — persistence.** IndexedDB `todopia` is at version 1 with stores `entities` (key
  `[kind, id]`), `outbox`, `meta`; `upgradeneeded` returns early for `oldVersion >= 1`. A
  `versionchange` (another tab upgrading) already degrades an older tab to memory, and an older
  build opening a newer database falls back to memory (version error). `load()` reads `entities`
  with one `getAll`. `replaceWorkspace` is the only unguarded write.
- **F7 — sync HTTP endpoints have no rate limit** (`api/syncapi`); `platform/ratelimit` is used by
  the account service only. Foundation §10.5 asks for per-user buckets.
- **F8 — the e2e suite creates tasks through the top field**: `newTaskField` and `createTasksIn` in
  `e2e-auth/session.ts` and about 45 call sites in 12 specs; several assert the target list through
  the field's placeholder ("Add a task to Work").
- **F9 — the shell is at 141.63 KB of 150 KB gz** (built on `a19a5cb`); the search worker chunk at
  6.64 KB of 12 KB. `app/preload.ts` `preloadWhenIdle` loads a lazy chunk at idle (the editor).
- **F10 — completion dates are server-owned** (`task.Normalize` stamps `completed_at`), so tests
  cannot create an old done task through a push; the engine's clock is injectable in Go tests only.
- **F11 — index** `task_workspace_completed_idx ON task (workspace_id, completed_at)` exists (no
  status or trash predicate, no id).

## 3. Approaches and decisions

### 3.1 Approaches (decided)

| Question | Decision | Rejected |
|---|---|---|
| Search over all time | Device archive pulled through `GET /sync/archive` (owner, option A) | A server full-text search (offline gap, breaks invariant 1, two rankers); dropping the 90-day window (memory and warm start grow without bound, contradicts §6.2) |
| Where archived rows live | A separate IndexedDB store `archive`, never hydrated, disjoint from `entities` (ADR 0014) | The `entities` store with a flag (every `load` reads and filters it, warm start grows); memory only (re-pulled on every start) |
| How an archived task becomes usable | **Admission** into the store, memory-only, with its archived ancestors, subtree and links, when it is shown (§5.6); **promotion** into `entities` when a delta changes it (§5.7) | Rows rendered from the worker's copy (every row action would need the task in the store first); admission persisted (warm start grows with what the user looked at) |
| Tags of archived tasks in the index | The worker resolves tag names itself; documents carry tag ids (ADR 0014) | Re-reading archived tasks on the main thread for a tag rename or a link change (F5) |
| Search UI | The sidebar's top field; results replace the lists (owner, option 2) | A second overlay beside `⌘K`; results inside the palette |
| Task creation | "+ Add task" rows per group, `c` opens the target group's row (owner, option A) | The top input beside the search field |

### 3.2 Agent decisions [agent]

Each is referenced from the section that uses it.

| # | Decision | Why | Cost if wrong |
|---|---|---|---|
| A1 | Archive pages run **newest completion first**, keyset `(completed_at, id)` descending, **500 tasks** a page plus their links | Recent history is what a search most likely wants while the pull is still running; keyset paging is stable under concurrent writes | None beyond a different page order |
| A2 | The **cutoff** (`completed_at <` now − 90 d) is fixed by the first page and carried in the opaque cursor; rows the store already holds are skipped by the client | Pages of one pass agree; the union with the bootstrap covers everything (§4.3) | None |
| A3 | `kind=trash` answers **400 until M5**; `ArchivePage` carries tasks and links only; M5 adds list and tag fields | No consumer before the Trash view | M5 adds two proto fields (additive) |
| A4 | A **partial index** for the archive query (migration `00010`) | The query's exact access path; F11's index lacks the predicate and the id | Write overhead of one index on `task` |
| A5 | **Per-user rate limit** on `GET /sync/archive`: 120 requests a minute (burst 120), `429` + `Retry-After` | The only sync read the client calls in a loop; a client bug must not hammer the server (F7) | A >60 000-task archive pulls at 2 pages/s after the burst |
| A6 | A dev-only worker subcommand **`dev-age-done`** backdates `completed_at` of a workspace's done tasks (refused when `TP_ENV=prod`) | e2e needs old done tasks and completion dates are server-owned (F10) | One more dev command to keep |
| A7 | **IndexedDB v2**: store `archive`, key `[ws, kind, id]`, index `byOwner` `[ws, owner]` | Range reads per workspace, one-step clear, link and subtree lookups (§5.2) | An older tab degrades to memory once at the upgrade (existing path, F6) |
| A8 | A **bootstrap replace clears the workspace's archive** and the pull starts over | The archive is consistent with the snapshot it complements; a stale archive could hold rows purged while the device was away | After a rare re-bootstrap (first start, kind change, >30 days offline) old tasks are missing from search until the pull finishes |
| A9 | The pull starts **after the first catch-up**, one page at a time; a failed page retries at the next link open or after 30 s; `401/403/404` halt like any HTTP call; `429` waits `Retry-After`. **Each tab pulls on its own** | Live data first; simple; tabs share no coordination today | Two open tabs pull the archive twice (idempotent) |
| A10 | **Admission on display**: an archived task enters the store (memory only) when a search shows it — a palette task row or a row of the results' expanded "Completed" group — not only when opened | Rows are ordinary `TaskRow`s (checkbox, menu, drag); every one of those acts on a store task. This refines the brainstorm's "enters the store when it is opened" | The store holds the archived tasks shown this session until the next reload |
| A11 | **Promotion on delta**: a non-CREATE change of a task the store did not hold (or held only by admission) moves the task's archived ancestors, subtree and links into `entities` | Fixes ADR 0007's limit for links *and* subtasks, and keeps a changed old task whole across reloads | One IndexedDB read per such delta (rare: old tasks are rarely touched) |
| A12 | The change feed also reports **a delta PURGE of an id the store did not hold** as removed | An archived link purged elsewhere must leave the index (F4) | None: consumers already handle a removal |
| A13 | **The worker owns tag resolution** and keeps its documents (plain text) to re-index them | A tag rename or a link change becomes one small message whatever the archive size (F5) | Worker memory grows by the plain text of all tasks (a few MB per 10 000 tasks) |
| A14 | One query answers **open and done hits separately with totals**; a tag-only query orders open hits by newest creation, done hits by newest completion | "Open first, done in Completed (N)" needs both groups and the count; no text score exists then | None |
| A15 | `#token` matches live tags whose **normalized name starts with the token** (zero-width characters removed on both sides); tokens AND, a token's tags OR; a lone `#` is ignored; a token that matches no tag shows "No tag matches #…"; the palette keeps plain text | Prefix works while typing; tag names may contain spaces (`#deep` finds "deep work"); HANDOFF's zero-width note | A tag named like another's prefix (`#work` also finds "workout") |
| A16 | **Snippets are made in the worker** (it holds the plain text); title marks on the main thread (whole words whose normalized form is a matched term) | No markdown reduction in the shell; marks follow the live title | A snippet shows the description as of the query |
| A17 | Results cap: **100 open, 100 done**; a footer "N more — refine the search"; "Completed" starts **expanded when no open task matches** | Bounded admission and render; an empty open section with a closed toggle reads as "nothing found" | A very broad query needs narrowing to see everything |
| A18 | Result rows are **two-line `TaskRow`s** (fixed 48 px, 56 px on a coarse pointer), windowed; results are a snapshot per answer (a completed row stays in place, checked, until the query changes) | Room for list, date, parent or snippet; nothing jumps under the cursor | Fewer rows per screen than the lists |
| A19 | **Keys move real focus**: `↓` in the field focuses the first result's title, `↑`/`↓` walk results, `↑` on the first returns to the field, `Enter` in the field opens the first result; `Esc` in a result returns to the field, `Esc` with text clears, `Esc` on an empty field blurs | `TaskRow`s hold buttons, so a listbox with `aria-activedescendant` would nest interactive controls | A screen reader hears a list of rows, not a combobox |
| A20 | Typing, the field keys and the results' "Completed" disclosure are **local UI state, not commands** | Invariant 2 covers actions and settings; this is transient presentation of one query | One command and a port field if the owner wants them in `⌘K` |
| A21 | A quiet note **"Older tasks are still loading"** while the archive pull is incomplete | The user knows why an old task is not found yet | None |
| A22 | The results component is a **lazy chunk preloaded at idle** (`preloadWhenIdle`) | Shell headroom is 8.4 KB (F9) and M4c/M5 need room | A keystroke before the preload landed shows "Searching…" for one load |
| A23 | "+ Add task" **quietness**: a row at the end of every expanded group's open tasks, its label shown on hover or focus, always on a coarse pointer and in a group without open tasks; otherwise an empty row slot | Stable layout and drop maths, one Tab stop per group, no clutter in long sidebars | Desktop users discover it by hover, `c`, the empty Inbox and the cheat sheet |
| A24 | The **draft**: `Enter` creates and keeps the field open and empty; `Esc` closes; blur creates when there is text, closes when empty | Fast entry; the same rule as `ListDraft` | An accidental click away creates a task (undo removes it) |
| A25 | Priority and Tag groups create **in the Inbox**; a tag group's draft also **links that tag** (one undo step); "No tags" links none | Predictable; the group the user typed in is what the task gets | Users who expected their target list in flat modes |
| A26 | A **target tag**: `SidebarView` gains `targetTagId`, set when focus lands in a tag group; `c` in Tag mode opens that group, else "No tags" | `c` follows where the user is, as in the other modes | One more piece of view memory |
| A27 | `c`, `g i` and a list reveal **clear the search** first | Their targets live in the lists, which the results replace | The query is lost (one `⌘F` and retype) |
| A28 | List mode's **"Completed (N)" shows the last 90 days** (client clock) | Admitted archive rows never leak into the lists, and a long-lived device behaves like a fresh one (F2, F3) | Older completions leave a list's Completed on long-lived devices (search still finds them) |
| A29 | Command **`app.search`** "Search tasks", `mod+f`, group General; from settings it goes home first | Next to `app.palette`; reachable everywhere | None |
| A30 | Focus survival falls back to **the search field** (was the new-task field) | The field is the sidebar's top control | None |
| A31 | The search client **admits a query's done hits before resolving it** | Every hit a UI receives is in `engine.tasks`; one IndexedDB read per query that shows done rows | A query with done rows answers a few ms later |
| A32 | Server budget: an archive page **p50 ≤ 30 ms** at the deepest page of a 20 000-task archive | Same class as the bootstrap budget (100 ms for 5 000 tasks) | Re-measure if real data differs |
| A33 | The result's date is the **schedule start**; a done task without a schedule shows its **completion date** | Both answer "when" for the row | None |
| A34 | **No change to the convergence test**; a property test covers "bootstrap ∪ archive = every non-trashed task" | The archive is a read path; apply and merge are untouched | A sync bug that only the archive exposes would surface in e2e |
| A35 | A broken worker reads as "No tasks match" (one `console.warn`, as M4a E5) | Rare; no extra state in the UI | A broken index looks like no matches until a reload |
| A36 | Admitted tasks show in the calendar on their days; calendar history from the archive is a seam | No special case in the calendar | An old day may show the few tasks a search admitted |

## 4. Server: the archive endpoint

### 4.1 Contract

`GET /sync/archive?ws=<uuid>&kind=done&cursor=<opaque>` → `200 application/x-protobuf`
`ArchivePage` (gzip when accepted), behind `session.Require` like the other sync routes.

- **`kind=done`**: the workspace's done, non-trashed tasks completed before the cutoff, newest
  completion first (A1), and the `task_tag` links of the page's tasks whatever their tag's state
  (the bootstrap's rule, ADR 0007).
- **`kind=trash`**: `400 unsupported kind` until M5 (A3). Any other or missing `kind`: `400`.
- **`cursor`**: empty or absent for the first page; otherwise `next_cursor` of the previous page,
  echoed verbatim. Clients never parse it.
- **Errors** (`authorize` as `bootstrap`): bad `ws` 400, non-member 403, unknown workspace 404,
  malformed cursor or a cursor of another kind 400, rate limited 429 with `Retry-After` (whole
  seconds, rounded up), no session 401, engine failure 500.

### 4.2 Proto (`proto/todopia/sync/v1/sync.proto`, additive only — invariant 9)

```proto
// ArchivePage is one page of GET /sync/archive (M4b, ADR 0014): rows the bootstrap leaves out.
message ArchivePage {
  repeated Task tasks = 1;
  repeated TaskTag task_tags = 2;
  // The rows are as of this sync_id; the client stores them with it as their rev.
  uint64 sync_id = 3;
  // Opaque; empty on the last page.
  string next_cursor = 4;
}
```

M5 adds `repeated List lists = 5; repeated Tag tags = 6;` for `kind=trash` (A3). `buf breaking`
passes (a new message).

### 4.3 Query, cursor and consistency

- **Engine:** `(*Engine).Archive(ctx, ws uuid.UUID, kind string, cursor string) (*pb.ArchivePage, error)`
  in `sync/engine/archive.go`; errors `ErrWorkspaceNotFound`, new `ErrUnsupportedKind`,
  `ErrBadCursor`. One REPEATABLE READ read-only transaction (`readTx`): the workspace row (its
  `last_sync_id` becomes `sync_id`), the page of tasks, their links.
- **Cursor** (A2): text `done.<cutoff µs>.<after_completed_at µs>.<after_id>`; the first page sets
  `cutoff = now − bootstrapDoneD days` (truncated to µs) and starts after `(cutoff, ffffffff-ffff-ffff-ffff-ffffffffffff)`.
  Every page reads `limit + 1` rows; when there are more, `next_cursor` names the last returned row.
- **SQL** (`queries/task.sql`, `ArchivedDoneTasks`):
  `SELECT * FROM task WHERE workspace_id = @ws AND deleted_at IS NULL AND status = 'done' AND
  completed_at < @cutoff AND (completed_at, id) < (@after_at, @after_id) ORDER BY completed_at DESC,
  id DESC LIMIT @row_limit`. Links: the existing `TaskTagsByTasks(ids)`; a link of another
  workspace fails the page as in `Bootstrap`.
- **Index** (A4, migration `00010_task_archive_idx.sql`): `CREATE INDEX task_archive_idx ON task
  (workspace_id, completed_at DESC, id DESC) WHERE status = 'done' AND deleted_at IS NULL;`
- **Why the union covers everything.** A bootstrap at time `T_b` holds done tasks completed at or
  after `C_b = T_b − 90 d` (F1). The archive pass of that device starts after the bootstrap, so its
  cutoff `C_a ≥ C_b`, and it holds every done task completed before `C_a`. A task completed in
  `[C_b, C_a)` or included as a live ancestor is in both; the client keeps the store's copy (§5.4).
  A row that changes while the pass runs either leaves the range (reopened, re-completed, trashed:
  the delta brings it) or keeps its keyset position (`completed_at` changes only with status), so no
  row is skipped. A pass resumed days later keeps its cutoff; tasks completed since are in the store.
- **No new sync semantics:** the endpoint reads; it never writes, locks the workspace row or touches
  the change log.

### 4.4 Rate limit (A5)

`syncapi.Deps` gains `Limits *ratelimit.Limiter` (the process's limiter, passed by `cmd/server`);
rule `ratelimit.Rule{Name: "sync.archive", Burst: 120, Per: time.Minute}`, key = the user id; the
check runs after `authorize`. In-process like every limit (ADR 0002's second-instance risk). A nil
`Limits` (tests that do not wire it) means no limit.

### 4.5 Dev tool (A6)

`worker dev-age-done --workspace <uuid> --days <n>`: `UPDATE task SET completed_at = completed_at
− n days, updated_at = updated_at WHERE workspace_id = $1 AND status = 'done'`; refused when
`TP_ENV=prod` (as `dev-session`). It writes no change rows: seed it **before** a client bootstraps
(e2e uses a fresh browser context after it).

### 4.6 The seam for M5's Trash view

`kind=trash` will return trashed lists, tasks and tags (and the links of the trashed tasks) newest
`deleted_at` first, with its own cursor prefix (`trash.`). The client may store them in the same
`archive` store (its key already carries the kind) or keep them in memory; M5 decides. Nothing in
M4b depends on it.

### 4.7 Server tests and budget

- Integration (`-tags=integration`, real Postgres): pages cover every old done task exactly once,
  newest first, across several pages with ties on `completed_at`; links included (also of a trashed
  tag); open, trashed and in-window tasks excluded; the cutoff survives in the cursor across a
  clock change; `sync_id` per page; malformed / foreign-kind cursor → `ErrBadCursor`;
  `ErrUnsupportedKind`; unknown workspace.
- Property (`pgregory.net/rapid`, A34): random workspaces with completion dates spread over
  0–400 days, parent chains and links; a bootstrap at `T_b` plus a full archive pass at `T_a ≥ T_b`
  hold every non-trashed task and every link of them; a task is in both only if it was completed
  in `[C_b, C_a)` or is an ancestor the bootstrap included.
- HTTP (`syncapi_integration_test.go`): 200 + gzip, 400s, 401, 403, 404, 429 with `Retry-After`
  after the burst.
- Worker: `dev-age-done` ages done tasks only, refused in prod.
- Budget `TestArchiveBudget`: 20 000 archived tasks, 5 000 links; the deepest page p50 ≤ 30 ms (A32).

## 5. Client sync: the device archive (`lib/sync`)

### 5.1 Invariants (ADR 0014)

1. Archived rows are **never hydrated**: `start()` reads `entities`, `outbox`, `meta` as today.
2. **`archive` ∩ `entities` = ∅ per workspace:** every `entities` write of `[kind, id]` (a put or a
   delete, guarded as today) also deletes `archive[ws, kind, id]` in the same transaction.
3. An archive row is written only when `entities` holds **no live row** for it and **no tombstone
   newer** than the page, and no archive row with a higher rev exists.
4. A **bootstrap replace clears** the workspace's archive and its `archive:<ws>` meta in its
   transaction (A8).
5. The reactive store learns archived rows only by **admission** (memory only) or **promotion**
   (written to `entities`); never by hydrate.

### 5.2 Persistence (`persistence.ts`; IndexedDB version 2, A7)

- **Upgrade:** `upgradeneeded` creates the v1 stores when `oldVersion < 1` and, when
  `oldVersion < 2`, the store `archive` (keyPath `["ws", "kind", "id"]`) with the index `byOwner`
  (keyPath `["ws", "owner"]`). Version 1 data is kept as is; no re-bootstrap.
- **Record:** `{ws, kind: "task" | "task_tag", id, owner, rev, data}` — `data` the protobuf binary,
  `rev` the page's `sync_id`, `owner` = a link's `taskId`, a task's `parentTaskId` (`""` for a
  top-level task). So `byOwner [ws, X]` answers X's links **and** X's direct subtasks.
- **New write** `{type: "putArchive"; kind: "task" | "task_tag"; row: Entity; rev: bigint}`, guarded
  in the commit transaction (phase 1 reads `entities[kind, id]` and `archive[ws, kind, id]`;
  invariant 3). Coalesced with other writes of the same key.
- **Every guarded `putEntity` / `delEntity`** of a `task` or `task_tag` also issues
  `archive.delete([ws, kind, id])` (invariant 2; no read needed). The guarded commit's scope becomes
  `["entities", "outbox", "meta", "archive"]`; the hide transaction stays `outbox` only.
- **`replaceWorkspace`** also deletes the key range `[ws] … [ws, []]` of `archive` and the meta key
  `archive:<ws>`.
- **Reads** (each flushes queued writes first, never rejects; a failure degrades as today):
  - `readArchive(ws, after: ArchiveKey | undefined, limit): Promise<{rows: ArchiveRow[]; next?: ArchiveKey}>`
    — records in key order (all tasks, then all links), `limit` per call;
  - `archiveGet(ws, keys: readonly ArchiveKey[]): Promise<ArchiveRow[]>` (missing keys skipped);
  - `archiveByOwner(ws, owners: readonly string[]): Promise<ArchiveRow[]>`;
  - `ArchiveKey = {kind: "task" | "task_tag"; id: string}`, `ArchiveRow = {kind, row: Entity, rev: bigint}`.
- **Memory fallback and degrade:** `MemoryStore` gets the same archive map and owner lookup; a
  degrade seeds it from IndexedDB (best effort) like the other stores.

### 5.3 Engine API (additive; `SyncEngine` in `engine.ts`, exported from `index.ts`)

```ts
/** Reactive. True once a full archive pass of this workspace is stored (until a bootstrap replace). */
readonly archiveComplete: boolean;
/** The stored archive in key order, `limit` records per call (the search client's first load). */
archived(after: ArchiveKey | undefined, limit: number): Promise<{ tasks: Task[]; links: TaskTag[]; next?: ArchiveKey }>;
/** Bring archived tasks into the store, memory only, with their archived ancestors, subtree and links (§5.6). */
admit(taskIds: readonly string[]): Promise<void>;
/** Rows newly stored by the pull (`rows`), or the archive cleared by a bootstrap replace (`reset`). */
onArchive(cb: (e: ArchiveEvent) => void): () => void;
type ArchiveEvent = { kind: "rows"; tasks: readonly Task[]; links: readonly TaskTag[] } | { kind: "reset" };
```

`Transport` gains `archive(cursor: string): Promise<ArchivePage>` (HTTP through `#http`; `401`,
`403`, `404` go through the existing fatal path; a `429` throws a `RateLimited{retryAfterMs}` error).

### 5.4 The pull (A9)

- **State:** meta `archive:<ws>` = absent (not started), a cursor string (in progress) or
  `"complete"`; read at hydrate into `#archiveCursor` and the `archiveComplete` signal. An in-memory
  `#archiveEpoch` is bumped by every snapshot apply.
- **When:** after the link first reports `synced` in this engine's life, while `archiveComplete`
  is false and no pull runs. One page at a time; the next is requested after the previous one was
  applied.
- **Applying a page** (synchronous, one apply): drop it if its epoch is stale. For each task: skip it
  when `confirmed` holds the id (the store's copy wins: overlap, admission, a delta that arrived
  first); else queue `putArchive` with `rev = page.syncId` and collect it. For each link: skip it when
  `confirmed` holds the link; when `confirmed` holds its **task**, the link belongs with that task (the
  bootstrap's rule: the device holds every link of every task it holds) — apply it to `confirmed` and
  queue `putEntity` with `rev = page.syncId` (this closes the race of a delta that brought an old task
  in before the pull reached it); else `putArchive` and collect it. Queue `putMeta archive:<ws>` =
  `next_cursor` or `"complete"` in the same persistence batch (crash-safe resume). Emit
  `onArchive({kind: "rows"})` with the collected rows and the apply's change batch for the links that
  entered the store; set `archiveComplete` on the last page. (Subtasks of a held task found in a page
  are archived as usual: the bootstrap never guaranteed old done subtasks either; admission shows
  them.)
- **Failures:** `RateLimited` → wait `retryAfterMs`; another error or offline → stop and retry at the
  next link `open` or after 30 s, whichever comes first; `401/403/404` → the transport halts as for
  any HTTP call, and the pull stops with it. `stop()` ends it.
- **Reset:** `#applySnapshot` (a bootstrap replace) clears `#admitted`, sets `archiveComplete` false,
  clears the cursor, bumps the epoch, emits `onArchive({kind: "reset"})`; the pull restarts after the
  next `synced`.

### 5.5 Delta handling

- A change of an id whose row is in the archive arrives as usual: `confirmed` takes it, persistence
  writes `entities` and drops the archive row (invariant 2).
- **Change-feed rule (A12):** a delta PURGE of an id that `confirmed` did not hold is added to the
  apply's change batch as removed (kind of the change). Everything else in `onChange` is unchanged.
- **Promotion trigger (A11):** after a delta apply, the ids of task changes whose op is not CREATE
  and whose task was not in `confirmed` before the change, or is in `#admitted`, go to `#promote(ids)`.

### 5.6 Admission (A10)

`admit(ids)`: flush, then gather from the archive store: the tasks not in `confirmed`; their parent
chain while the parent is archived (`archiveGet`, at most 10 levels); their subtree breadth-first
through `byOwner` (subtasks), and the links of every gathered task (`byOwner` again). If the epoch
changed meanwhile, do nothing. Otherwise apply all gathered rows to `confirmed` in one apply
(`applyConfirmed`, recompute, one `onChange` batch), add the task ids to `#admitted`, and write
**nothing** to IndexedDB. A gathered id already in `confirmed` is skipped. Admission never awaits the
network: it reads IndexedDB only (invariant 1).

### 5.7 Promotion (A11)

`#promote(ids)`: the same gathering as admission (ancestors, subtree, links) for each id, then: apply
the rows to `confirmed`, queue `putEntity` for each with its archive `rev` (guarded as every entity
write; invariant 2 drops the archive rows), drop the ids from `#admitted`, emit one change batch.
This is what fixes ADR 0007's known limit: an old task reopened on another device arrives with its
links and subtasks, here and after a reload. Residual: when such a delta arrives while the first pull
has not reached the task yet, its links still land in the store (§5.4) but its old subtasks stay
archived (shown by admission when a search lists them).

### 5.8 Tests and budgets (`lib/sync`)

- `persistence.test.ts`: the v1 → v2 upgrade keeps entities, outbox and meta; `putArchive` guards
  (live entity row, newer and older tombstone, higher archive rev); an entity put / delete drops the
  archive row; `replaceWorkspace` clears the workspace's archive and meta only; `readArchive` paging
  and order; `archiveGet` / `archiveByOwner`; memory fallback parity; degrade seeding.
- Engine tests (`engine.archive.svelte.test.ts`): pages through the harness's HTTP, cursor meta and
  resume after a restart, completion, a stale-epoch page dropped after a reset, rows in `confirmed`
  skipped, 429 waits, a failure retries at the next open, `onArchive` events; `admit` gathers
  ancestors, subtree and links, writes no entity, reports one batch; a delta on an archived task
  promotes it (links and subtasks in the store and in `entities`, archive rows gone); a delta on an
  admitted task promotes it; a delta PURGE of an absent link is reported as removed.
- Budgets (`engine.budget.test.ts`, Node, fake-indexeddb, production runtime): `start()` with
  10 000 live tasks and 20 000 archived records takes no longer than without the archive (median,
  within 10 % or 5 ms, whichever is larger); applying one archive page of 500 tasks and 500 links
  ≤ 20 ms p95 on the main thread.

### 5.9 Seams

- A calendar range read of the archive (show old done tasks when the user scrolls far back): a
  `byDay` index on archive records would serve it (A36).
- Trash rows in the archive store for M5 (§4.6).
- A shared pull across tabs (Web Locks): ADR 0002's cross-tab seam.

## 6. Search (`lib/search`)

### 6.1 Documents and the worker's own state (A13)

- A document crossing to the worker: `{id, title, description (raw markdown), tagIds: string[],
  done: boolean, completedAt: number (ms, 0 when none), archived: boolean}`.
- The worker keeps: the MiniSearch index (fields title 3, tags 2, description 1, as M4a); a
  `docs` map `id → {title, description (plain text), done, completedAt, archived}`; `docTags`
  `id → Set<tagId>` and `tagDocs` `tagId → Set<id>` (kept even for ids not indexed yet, so the order
  of messages does not matter); `tagNames` `tagId → name` of **live** tags. The `tags` field of a
  document is computed at indexing time from `docTags` and `tagNames`.
- **Messages in** (`protocol.ts`):
  - `upsert {docs}` — a store document (`archived: false`) **replaces** its `docTags`; an archived one
    **adds** its `tagIds` to them (archive links stream separately);
  - `remove {ids}` — drops documents and their tag sets;
  - `tags {set: {id, name}[], remove: string[]}` — live tag names; every indexed document carrying a
    changed tag is re-indexed from `docs`;
  - `links {on: {taskId, tagId}[], off: {taskId, tagId}[]}` — updates the tag sets and re-indexes
    the documents present;
  - `dropArchived {}` — removes every document with `archived: true` (a bootstrap replace);
  - `query {seq, text, tags: string[][], open: number, done: number}`.
- **Message out:** `result {seq, open: Hit[], done: Hit[], openTotal, doneTotal}`,
  `Hit = {id, score, terms, inTitle, snippet?: {text, ranges}}`.

### 6.2 Query semantics

- `text` is searched as in M4a (prefix on every term, fuzzy 1 for 4+ characters, AND, normalized),
  with MiniSearch's `filter` keeping documents that carry, **for every inner array of `tags`, at
  least one** of its tag ids (A15).
- Empty `text` with tags: every document carrying the tags; open ordered by id descending
  (UUIDv7: newest created first), done by `completedAt` descending (A14). Empty text and no tags:
  no query (the client answers empty without posting).
- Hits are split by `done`; each group is cut at its limit; the totals count all matches.
- `inTitle`: a matched term matched the title field. For a hit with `!inTitle` whose terms matched
  the description, `snippet` = about 90 characters of the plain description around the first
  matched word (starting at a word boundary at most 30 characters before it, `…` where cut), with
  `ranges` of the matched words (A16).
- Budget: a text query and a tag-only query on 10 000 documents < 10 ms p95 each (index-core budget
  test); a printed, non-binding reading at 50 000 documents.

### 6.3 Pure helpers (main thread; `lib/search`)

- `parseQuery(q) → {text: string; tagTokens: string[]}`: a `#` followed by non-space characters
  is a tag token (normalized, zero-width characters removed); the rest, joined by single spaces, is
  the text. A lone `#` is dropped.
- `matchTags(tokens, tags: readonly {id, name}[]) → string[][] | null`: per token, the ids of the
  given (live) tags whose normalized name starts with it; `null` when a token matches none.
- `markTerms(text, terms) → ranges`: the ranges of the words of `text` (the index's tokenizer)
  whose normalized form is one of `terms`; ranges index the original text (as `fuzzy.ts`). Shared by
  the worker's snippets and the results' titles.

### 6.4 Client (`client.ts`)

- **Store documents:** as M4a (first load at idle in chunks of 500, change flush once per frame,
  ≤ 500 ids per flush), with `tagIds` from `engine.tagsOf(id)`, `done`, `completedAt`,
  `archived: false`.
- **Tags:** a tag change posts `tags` (its live name, or a removal when trashed or gone); the first
  load posts every live tag first. No task is re-posted for a tag change (F5 is gone).
- **Links:** a link change whose task is in the store marks the task (re-posted with its full tag
  set); otherwise it posts `links` `on` (the link exists) or `off` (removed, via the `linkId → taskId`
  map, which archive links also fill).
- **Archive:** after the store's first load, `engine.archived(after, 500)` chunk by chunk, one per
  idle callback: tasks not in the store as `upsert` with `archived: true` and their store links' tag
  ids, then the archived links as `links on`. `onArchive({rows})` posts the same way (in the next
  frame flush); `onArchive({reset})` posts `dropArchived`.
- **API:**

```ts
export interface SearchQuery { text: string; tags?: readonly (readonly string[])[] }
export interface SearchLimits { open: number; done: number }
export interface SearchResult { open: readonly SearchHit[]; done: readonly SearchHit[]; openTotal: number; doneTotal: number }
export interface SearchHit { id: string; score: number; terms: readonly string[]; inTitle: boolean; snippet?: { text: string; ranges: ReadonlyArray<readonly [number, number]> } }
export interface Search {
  /** Resolves after the done hits it returns are in `engine.tasks` (admitted, A31). Every call resolves; empty text without tags resolves empty without asking the worker. */
  query(q: SearchQuery, limits: SearchLimits): Promise<SearchResult>;
  dispose(): void;
}
```

- **Palette:** `query({text: q}, {open: 20, done: 20})`, then open hits followed by done hits, at most
  20 (M4a's order); archived tasks now appear there too.

## 7. The sidebar search UI (`features/sidebar`)

### 7.1 The field

- At the top of the sidebar where `NewTaskInput` was: `type="search"`, `aria-label="Search tasks"`,
  placeholder "Search", the Feather `search` icon at the left, the `⌘F` hint (`formatShortcut`) at
  the right while unfocused and empty, a clear button ("Clear search") while non-empty.
- Its value is the sidebar's local `$state`. A non-blank value shows the results instead of the list
  tree; the list tree stays mounted but hidden (its scroll, drafts and windowing survive).
- `⌘F` runs `app.search` (§9): home, the lists pane when narrow, then focus and select the field.
  Over the full-screen editor or any modal the shell's modal guard blocks it and the browser's find
  works; over the compact editor the field takes focus and the popover stays (its outside-press rule).

### 7.2 States

| State | What shows |
|---|---|
| Blank | The list tree (today's sidebar) |
| Results | Tag chips (if any), the open results, "Completed (N)" (collapsed; expanded when no open task matches, A17), a footer when capped ("N more — refine the search") |
| No match | "No tasks match “…”" (A35 also lands here) |
| Unknown tag | "No tag matches #…" |
| Archive incomplete | Any state above plus the quiet note "Older tasks are still loading" (A21) |
| Chunk not loaded | "Searching…" (A22) |

### 7.3 Querying

- Each input event: `parseQuery`, `matchTags` against the live tags (unknown tag → that state, no
  worker call), then `search.query({text, tags}, {open: 100, done: doneOpen ? 100 : 0})` with a
  sequence number; a stale answer (older than the last asked) is dropped; the previous results stay
  until the new ones arrive (nothing flashes).
- Expanding "Completed" re-asks the same query with `done: 100` (admission happens there, A31). An
  answer with `openTotal = 0` and `doneTotal > 0` opens the group and re-asks the same way (A17);
  clearing the field closes it again.
- Results are a snapshot per answer: rows read live fields from the store (a rename shows at once),
  but membership and order change only with the next answer (A18).

### 7.4 Result rows (A18, A33)

- A windowed list (`window.ts` `visibleRange`, fixed height 48 px / 56 px coarse), `role="list"`,
  each slot a `TaskRow` with `data-task-id` (the compact editor anchors to it) and two new optional
  props: `marks` (title ranges from `markTerms(title, hit.terms)`) and `meta` (a snippet rendered as
  a second line).
- The meta line: the list's colour dot, then either the snippet with its marks (`!inTitle` and a
  snippet exists) or "List name · date · in Parent title" (date = `model/schedule` `scheduleLabel`,
  the editor's date-chip label; a done task without a schedule: its completion date, "Done 3 Mar
  2025"; "in …" only for a subtask).
- Row actions are the row's own: checkbox, title (click compact, double-click full), `⋯` and the
  context menu, drag. A drag from a result goes to the calendar's zones only (no reorder: the
  sidebar's resolver answers `none` inside the results).

### 7.5 Keys (A19)

| Where | Key | Effect |
|---|---|---|
| Field | `↓` | focus the first result's title button |
| Field | `Enter` | open the first result (`task.open`) |
| Field | `Esc` | non-empty: clear (lists return, focus stays); empty: blur |
| Result title | `↓` / `↑` | next / previous result (the "Completed" toggle is a stop); `↑` on the first: the field |
| Result title | `Enter` | open (`task.open`, compact; full when narrow) |
| Result (any control) | `Esc` | focus the field (query kept) |

Single-key shortcuts keep their rules (a result title is not a text field, so `c`, `d`… work there).

### 7.6 Narrow layout

The sidebar is one pane below 768 px: `⌘F` (or a tap on the field) shows the lists pane; results
fill it; opening a result opens the full-screen editor (`task.open`'s rule).

## 8. "+ Add task" rows and drafts

### 8.1 Rows (`model/sidebar`)

- New row kinds: `{kind: "add-task"; key: "a:<group key>"; group: AddTarget; depth}` and
  `{kind: "task-draft"; key: "n:<group key>"; group: AddTarget; depth}` (as built: `d:` is the done toggle's key), where
  `AddTarget = {by: "list"; listId} | {by: "priority"; priority} | {by: "tag"; tagId: string | null}`
  (the `Group` type plus the list form).
- Placement: in List mode after a list's open task rows (subtrees included), before its "Completed
  (N)" toggle, for every expanded list; in Priority mode at the end of every expanded priority group;
  in Tag mode at the end of every expanded tag group and of "No tags". A draft replaces its group's
  add row (`draft` view state gains `{task: AddTarget}` beside the list draft; one draft at a time).
- **Completed window (A28):** a list's done section and its count keep tasks completed at or after
  `now − 90 d`; `createSidebarRows` takes `now()` and reads it when a section is built.
- **Drop maths** (`model/drop`): an `add-task` or `task-draft` row resolves like the position after
  its group's last open task (List mode: the list's end — as built, the list's open count, so a task already last resolves to none; Priority / Tag: that group).

### 8.2 Look and quietness (A23)

`AddTaskRow` (sidebar-local): a button with the Feather `plus` icon and "Add task" in
`--muted-foreground`, indented like the group's tasks. Its content is visible when the row is
hovered or focused, always on a coarse pointer and when the group has no open tasks; otherwise
`opacity: 0` (the slot keeps its height, so drop maths and windowing are unchanged). It runs
`task.new {group}`.

### 8.3 The draft (A24, A25)

`TaskDraft.svelte` (sidebar-local): a `TextInput` with `aria-label="New task"`, `data-app-undo`
(`⌘Z` in the empty field undoes the last command, as `NewTaskInput` did), `autocomplete="off"`,
placeholder "Add a task to <list>" / "Add a <High|Medium|Low> priority task" / "Add a task
without priority" / "Add a task tagged #<tag>" / "Add a task to <Inbox name>" ("No tags").
`Enter` runs `task.create {title, group}`: when it ran, the field clears and stays (the new row
appears above it); when unavailable, the text stays. `Esc` closes. Blur: creates when the text is
not blank, then closes; closes when blank. `task.create` puts a priority or tag group's task in the
Inbox; a tag group's task also gets the link (one data result: CREATE task, CREATE `task_tag`).

### 8.4 `c` (`task.new`) and the target (A26, A27)

`c` runs `task.new` with no arguments: home only (unchanged `when`), the lists pane when narrow, the
target group — List mode: the target list when live, else the Inbox; Priority mode: the target
priority; Tag mode: the target tag when live, else "No tags" — expanded (a list's ancestors too),
then `focus({kind: "newTask", group})`. The sidebar clears the search, opens that group's draft,
scrolls it into view (`withRow`) and focuses it. `task.new {group}` from an add row does the same for
that group. The sidebar's `focusin` sets `targetTagId` from a slot's `data-tag` in Tag mode (as
`data-list` / `data-priority` set the others).

### 8.5 What goes away

`widgets/NewTaskInput.svelte` and its export (its only user was the sidebar); the e2e helpers that
type into it move to the draft (F8). The target list's placeholder disappears with the field; the
target shows as the draft's placeholder.

## 9. Commands

| Id | Title | Shortcut | Change |
|---|---|---|---|
| `app.search` | Search tasks | `mod+f` | **new**, effect: home if on settings, `showPane("lists")` when narrow, `focus({kind: "search"})`; always available (A29) |
| `task.new` | New task | `c` | args become `{group?: AddTarget}` (no args = the target group, §8.4); expands, then `focus({kind: "newTask", group})` |
| `task.create` | Create task | — | gains `group?: AddTarget` (A25): `list` → that live list; `priority` → Inbox with that priority; `tag` → Inbox plus a CREATE of the `task_tag` link when the tag is live (`null` → no link). Without `group`, today's rules |

- `FocusTarget` gains `{kind: "search"}`; `{kind: "newTask"}` gains `group?: AddTarget`.
- `SidebarView` gains `readonly targetTagId: string | null` and `setTarget(listId, priority?, tagId?)`.
- `task.new` keeps `when` true without arguments, so the palette still offers "New task" (M4a E2's
  guard test passes).
- Every new user action is a registered command with a title; the cheat sheet lists `⌘F` under
  General. Field-local keys and the results' disclosure are not commands (A20).

## 10. ADR 0014 and foundation amendments

[ADR 0014](../adr/0014-device-archive.md) records the device archive: the endpoint's contract, the
`archive` store and its invariants, admission and promotion, the change-feed rule, the worker's own
tag resolution, and the 90-day Completed window. Foundation notes point to it from §6.2 (bootstrap
and archive), §7.2 (store, warm start) and §7.4 (search).

## 11. Testing and budgets

### 11.1 Tests

- **Go:** §4.7.
- **Unit (Vitest, Node):** persistence and engine (§5.8); index core (split, totals, tag filter AND /
  OR, tag-only order, `inTitle`, snippets, `tags` / `links` / `dropArchived` re-indexing, message
  order independence); `parseQuery`, `matchTags`, `markTerms`; the client (tag and link messages,
  archive load in chunks, `onArchive` events, admission before resolve, palette order); model rows
  (add rows per mode and their placement, drafts, the 90-day window, collapsed groups have none);
  drop maths on add rows; commands (`app.search` ports and order, `task.new` targets per mode with
  expansion and focus, `task.create {group}` incl. the tag link and its undo as one step).
- **Browser (Vitest browser mode):** `TaskRow` with `marks` and `meta`; `SearchResults` over a stub
  search (sections, stale answers dropped, caps and footer, keys of §7.5, the Completed toggle,
  windowing); `TaskDraft` (Enter keeps it open, Esc, blur rules, `data-app-undo`).
- **e2e (Playwright `auth`, Chromium):** `⌘F` focuses the field (also from settings and on a 390 px
  viewport); typing shows results, `Esc` returns the lists; `↓`/`Enter` opens a result; `#tag`
  filters and an unknown tag says so; an archived task (seeded old with `dev-age-done`) is found by
  the sidebar and by `⌘K` after a fresh device bootstraps, opens, and its checkbox reopens it; a
  second device reopening an old tagged task with a subtask shows both on the first device and
  after its reload (ADR 0007's limit fixed); "+ Add task" rows per mode, hover reveals, `c` in each
  mode opens the right draft, a tag group's task gets the tag, `Enter` keeps the draft, `Esc` /
  blur; every existing spec migrated off the top field (F8).

### 11.2 Budgets (foundation §12.1; client budgets on the production runtime, ADR 0009)

| Budget | Target | Where |
|---|---|---|
| Text query, 10 000 documents | < 10 ms p95 | `index-core` budget |
| Tag-only query, 10 000 documents | < 10 ms p95 | `index-core` budget |
| Keystroke → next paint (sidebar search) | ≤ 16 ms p95 | e2e budget (10 000 tasks, 5 000 of them archived) |
| Worker answer → results painted | ≤ 16 ms p95 | same |
| Keystroke → that query's results painted | ≤ 50 ms p95 | same |
| "Completed" expanded → archived rows painted | ≤ 50 ms p95 | same |
| `⌘F` → field focused and painted | ≤ 16 ms p95 | same |
| Archive first index load (5 000 archived) | no main-thread task > 50 ms | same (long-task observer) |
| Warm start with 20 000 archived records | within max(10 %, 5 ms) of no archive | `engine.budget.test.ts` |
| Archive page apply (500 tasks + 500 links) | ≤ 20 ms p95 | `engine.budget.test.ts` |
| Archive page on the server, deepest of 20 000 | p50 ≤ 30 ms | `TestArchiveBudget` |
| Existing sidebar and palette budgets | unchanged | existing specs |
| App shell | ≤ 150 KB gz (141.6 before M4b; M4b target ≤ +5 KB) | size-limit |
| Search worker chunk | ≤ 12 KB gz (6.6 before) | size-limit |
| Sidebar search chunk (A22) | ≤ 10 KB gz | size-limit (new entry) |

## 12. Layering and files

- **No new layer or directory.** `lib/sync` (`persistence.ts`, `engine.ts`, `transport.ts`, a new
  `archive.ts` for the gathering of §5.6), `lib/search` (`index-core.ts`, `protocol.ts`, `serve.ts`,
  `client.ts`, new `query.ts` for `parseQuery` / `matchTags` and `highlight.ts` for `markTerms`),
  `lib/model` (`sidebar.ts`, `sidebar.svelte.ts`, `drop.ts`), `lib/commands` (`types.ts`,
  `defs/app.ts`, `defs/task.ts`), `lib/widgets` (`TaskRow.svelte`; `NewTaskInput.svelte` deleted),
  `lib/features/sidebar` (new `SearchField.svelte`, `SearchResults.svelte`, `AddTaskRow.svelte`,
  `TaskDraft.svelte`; `Sidebar.svelte`), `lib/features/palette` (the new query API), `app`
  (`Shell.svelte`: the search for the sidebar, focus kinds, the preload; `sidebar-view.svelte.ts`).
  `ui` already has the `plus` and `search` icons.
- Server: `proto/…/sync.proto`, `server/migrations/00010_task_archive_idx.sql`,
  `platform/db/queries/task.sql` (+ generated), `sync/engine/archive.go`, `api/syncapi`
  (`http.go`, `syncapi.go`), `cmd/server` (limiter wiring), `cmd/worker` (`dev-age-done`). No new
  package, so `layering.Blocks` is unchanged.
- Every touched `AGENTS.md` in the same commit as its change: `sync` (server), `api`,
  `platform/db`, `cmd` if it lists subcommands, `lib/sync`, `lib/search`, `lib/model`,
  `lib/commands`, `lib/widgets`, `features/sidebar`, `features/palette`, `app`.

## 13. Carried items and where they land

| Item | Where |
|---|---|
| Search covers all time (M4 finding 4) | here (§4–§6) |
| ADR 0007 known limit (an old task reopened elsewhere arrives without links) — also its subtasks | here (§5.7) |
| Zero-width characters in tag names vs a `#tag` syntax (HANDOFF M2c) | here for search (A15); the title syntax stays M4c |
| `seedTasks` seeds no tags (M4a E9) | here: the M4b seed adds tags so the `#tag` budget runs at 10 000 |
| Selection, `j`/`k`, `x`, priorities by key, Move up/down, Tab order, `#tag` in titles | M4c |
| Backlog and Trash views, `kind=trash` | M5 |
| Calendar history from the archive; cross-tab pull | seams (§5.9) |

## 14. Definition of done

- Everything in §4–§9 is implemented; the tests and budgets of §11 are green; `make check` is green
  (Go unit + integration, `buf lint` / `buf breaking`, check-gen, the web gate, e2e).
- ADR 0014 is written and the foundation notes point to it (§10).
- Every touched `AGENTS.md`, root `AGENTS.md` status and `docs/HANDOFF.md` are updated (M4b done,
  next: M4c spec).
- The owner has tried `⌘F`, `#tag`, an archived task and the "+ Add task" rows in Chrome and Safari.
