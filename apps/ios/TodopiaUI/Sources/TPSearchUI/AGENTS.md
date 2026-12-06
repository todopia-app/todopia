# TPSearchUI

- **What:** The search screen: a field focused on open, results as `TaskRow`s with the matched words, "Completed (N)",
  `#tag` chips and narrowing, over TPModel's `SearchIndex` kept off the main actor. Port of
  `apps/android/feature/search` (`SearchEngine.kt`, `SearchRows.kt`, `SearchScreen.kt`, `SearchRowViews.kt`).
- **Layer:** 6 (apps/ios/AGENTS.md).
- **May import:** TodopiaKit, TPDesign, TPPlatform, TPComponents.
- **Must not import:** other features, TPAppShell.

## Public API (what the shell calls)

- `SearchModel(context: PlannerContext, seams: SearchSeams, engine: SearchEngine = SearchEngine())` — `@MainActor
  @Observable`; `query`, `answer`, `doneOpen`, `status`, `chips`; `syncIndex()`, `runQuery()` (async), `toggle(id)`,
  `open(id)`, `clear()`. Make one per session and keep it (the index is built once, then updated).
- `SearchSeams(openTask:close:)`; `SearchScreen(model:)` (the shell presents it, a sheet).
- `SearchEngine` (an `actor`): `sync(IndexInput)`, `search(String) -> SearchResult`, `reset()`, `size`.

## Invariants

- **The index lives in the actor.** `IndexInput.of(reader)` copies the three dictionaries on the main actor (copy on
  write: O(1)); the first `sync` builds the index, every later one updates it from `changedTasks` (a task row or a link
  that differs, added or removed; a tag change re-reads the tags). The screen's `.task(id: indexKey)` syncs whenever the
  tasks', tags' or links' revision moves; `.task(id: query + indexed)` asks again; a stale answer (typed on meanwhile)
  is dropped. Measured: a query over 10 000 tasks, median 4.7 ms in a debug build (spec: < 10 ms).
- Result rows skip a hit whose task is gone or trashed by now, so an answer never shows a deleted task.
- **A result row's body reads `rowRevision`** (tasks + lists + settings): the hit it holds does not change when its task
  or list is renamed, its date moves or Title case flips, so without it SwiftUI would skip the row and keep the old
  text. The row view stays `.equatable()` over its `TaskRowModel` (`ResultRowObservationTests` renames through a command).

## Non-obvious facts

- Kotlin's `changedTasks` compares rows by identity; a swift-protobuf message compares its storage's identity first, so
  `!=` costs a pointer check for an unchanged row.
- The Kotlin "search unavailable / Try again" state is not ported: nothing in the Swift index throws.
- `IndexReader` answers only what `SearchIndex` reads (tasks, tags, links by task); the tree indexes are empty.
- Tests: `Tests/TPSearchUITests` — `SearchRowsTests`, `SearchEngineTests` (the 10 000-task timing),
  `SearchModelTests` (typing, `#tag`, the Completed section, the checkbox, the incremental update after a change).
