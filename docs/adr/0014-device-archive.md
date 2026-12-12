# ADR 0014 — The device archive

- **Status:** accepted (as built) 2026-11-16, owner review pending; proposed 2026-11-16 (M4b, written overnight under the owner's authorization; owner
  decisions: search covers all time, archive on the device, option A). Amends §6.2, §7.2 and §7.4 of
  the [foundation design](../specs/2026-11-11-foundation-design.md). Its `kind=trash` consequence is withdrawn
  by [ADR 0016](0016-trash-in-the-store-and-batch-purge.md) (the bootstrap carries the trash).
- **Context:** [M4b spec](../specs/2026-11-16-m4b-sidebar-search-design.md) §4–§6, §8.1;
  [M4 brainstorm decisions](../specs/2026-11-15-m4-keyboard-layer-decisions.md) §4;
  [ADR 0001](0001-sync-delta-carries-full-row.md) (a change carries the full row),
  [ADR 0007](0007-link-rows-hard-deleted.md) (links; its known limit),
  [ADR 0010](0010-engine-hide-hook.md) (hide-time persistence); root `AGENTS.md` invariants 1, 3, 9.

## Context

The bootstrap sends live tasks and the done tasks completed within 90 days, plus every live ancestor
of those, and their links (foundation §6.2). Search must cover all time (owner), so the device needs
the older done tasks too. Foundation §6.2 already names a lazy, paged `GET /sync/archive?ws=&kind=&cursor=`
but does not say where its rows live or how they relate to the store.

Two forces pull apart. The reactive store (§7.2) is hydrated at every start and must not grow with
history: the warm-start budget (≤ 500 ms) would then grow with the account's age. And everything the
UI acts on (a checkbox, a menu, a drag, the editor) is a store entity: commands read the pre-image
from the store and the engine rebases over it.

## Decision

1. **The endpoint.** `GET /sync/archive?ws=&kind=done&cursor=` returns `ArchivePage{tasks,
   task_tags, sync_id, next_cursor}` (a new proto message, additive): the workspace's done,
   non-trashed tasks completed before a cutoff, newest completion first (keyset `(completed_at, id)`
   descending, 500 tasks a page), with the links of the page's tasks whatever their tag's state. The
   cutoff (`now − 90 d` at the first page) and the position travel in an opaque cursor, so one pass is
   consistent; each page is read in one REPEATABLE READ transaction and carries the `sync_id` it is
   consistent with. It never writes. `kind=trash` is reserved for M5's Trash view (400 until then).
   Per-user rate limit 120 requests a minute.
2. **A separate store, never hydrated.** The client keeps archived rows in a new IndexedDB object
   store `archive` (database version 2; key `[ws, kind, id]`; index `byOwner [ws, owner]`, where a
   link's owner is its task and a task's owner is its parent). `start()` does not read it. Its rows
   carry `rev` = the page's `sync_id`. Invariants: (a) per workspace, `archive` and `entities` are
   disjoint — every `entities` write of a task or link deletes its archive row in the same
   transaction; (b) an archive row is written only when `entities` holds no live row for it, no
   tombstone newer than the page and the archive no higher rev; (c) a bootstrap replace clears the
   workspace's archive and its pull state, and the pull starts over.
3. **Rows enter the store by admission or promotion, never by hydrate.**
   - *Admission* (a search shows the task): the engine reads the task, its archived ancestors, its
     archived subtree and their links from the archive and applies them to the confirmed state in
     memory only. Nothing is written to `entities`; the next start does not load them.
   - *Promotion* (a delta changes a task the store did not hold, or held only by admission, with an
     op other than CREATE): the same rows are applied and written to `entities` with their archive
     rev, which by (a) removes them from the archive. A changed old task is then part of the device
     state like any other, across reloads.
   - A link found in an archive page whose task the store holds goes to the store and `entities`
     directly (the bootstrap's rule: the device holds every link of every task it holds) — except
     a task held only by admission: its link joins it in memory and stays in the archive (as built,
     M4b E4), so `entities` never holds a link without its task.
   Neither is a data change: no mutation, no outbox entry, no undo step (invariant 3 holds: admission
   and promotion are reads into the confirmed state, like a delta). Both read IndexedDB only, never
   the network (invariant 1).
4. **The change feed** (`engine.onChange`) also reports a delta PURGE of an id the store did not hold
   as removed, so a consumer that knows the row from the archive (the search index) can drop it.
5. **The search worker resolves tags itself.** Documents carry tag ids; the worker keeps live tag
   names, the tag sets per document and its own copy of each document's plain text, and re-indexes
   the documents of a renamed tag or a changed link on its own. The client posts tag names and link
   changes as small messages. Archived documents are flagged so a bootstrap replace can drop them.
6. **List mode's "Completed" shows the last 90 days** (client clock), so an admitted row never shows
   up in a list, and a device that has been online for a year behaves like a fresh one.

- **Why:** the warm start reads exactly what it reads today, whatever the archive's size; search
  covers everything without the network; and an archived task, once shown, is an ordinary store
  entity for every command. The disjointness invariant makes "which copy is current" a non-question
  in IndexedDB, and the rev guards are the same that already protect `entities` across tabs.
- **Rejected:**
  - a server full-text search (offline gap, a UI that waits on the network, two rankers);
  - dropping the 90-day window (memory and warm start grow without bound);
  - archived rows in `entities` with a flag (every start reads and decodes them to skip them);
  - persisting admitted rows (warm start grows with what the user has looked at);
  - rendering archived results from the worker's copy and admitting only on interaction (every row
    action would await an IndexedDB read before its command, and rows would not be ordinary
    `TaskRow`s);
  - the worker reading IndexedDB itself (it would need the protobuf schemas and the persistence
    format in its chunk, and the client still needs the rows to admit them);
  - keeping tag names in the documents (a tag rename would need every archived task carrying it
    re-read on the main thread).
- **Cost:** a second store with its own guard rules in the persistence layer; an IndexedDB version
  upgrade (an older tab open at that moment degrades to memory, the existing `versionchange` path);
  admitted rows stay in memory until a reload; promotion costs one IndexedDB read per delta that
  touches an old task the device did not hold; the worker holds the plain text of every task (a few
  MB per 10 000 tasks); a re-bootstrap empties the archive until the pull refills it; each tab pulls
  on its own.

## Consequences

- ADR 0007's known limit is fixed: an old done task reopened on another device arrives with its links
  and its subtasks (promotion), here and after a reload. Residual: when the delta arrives before the
  device's first pull reached the task, its old subtasks stay archived (links do not: point 3).
- Foundation §6.2, §7.2 and §7.4 carry notes pointing here.
- The calendar shows old done tasks only when they are in the store (admitted or promoted); a range
  read of the archive for calendar history is a seam (a day index on archive records).
- M5's Trash view can use `kind=trash` with the same contract (pages, opaque cursor, `sync_id`) and
  may keep trashed rows in the same `archive` store, whose key already carries the kind.
- A new entity kind that should be searchable or archived follows the same rules: never hydrated
  from `archive`, disjoint from `entities`, admitted or promoted with its owners.

## Amendment (2026-12-12): promotion survives a reload

A promotion is a second persistence batch after its delta's own (it reads the archive first). A reload in
between left the task in `entities` with its archived links and subtasks behind, for good: its delta was
behind the cursor, so nothing promoted it again (`e2e-auth/archive.spec.ts` hit it on a loaded CI runner).
Meta `promote:<ws>` now holds the tasks whose promotion is not written yet: written in the delta's batch,
rewritten in the promotion's, emptied by a bootstrap replace; `start()` resumes a non-empty one after the
hydrate. The details and the multi-tab residual are in `web/src/lib/sync/AGENTS.md`.
