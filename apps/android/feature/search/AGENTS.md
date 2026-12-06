# :feature:search

**What:** The search screen (spec §8.3): a full-screen field over an in-memory index of the live tasks' titles,
descriptions and tags; results as two-line rows with the matched words marked, "Completed (N)", `#tag` narrowing.

**Layer:** 6 (apps/android/layering.gradle.kts).
**May import:** :components and below, androidx activity-compose (`BackHandler`).
**Must not import:** other features, :app.
**Ports:** `web/src/lib/features/sidebar/SearchResults.svelte` (the rows, A15 unknown tag, A17 "Completed" auto-open),
`results.ts` (`resultRows`, `resultMeta`), `SearchField.svelte`; the index is `:model`'s `search.SearchIndex`
(`web/src/lib/search/client.ts`).

## API

```kotlin
@Composable fun SearchScreen(planner: State<PlannerSnapshot>, runner: Runner, actions: SearchActions, modifier: Modifier = Modifier)
interface SearchActions { fun openTask(taskId: String); fun close(); fun closed(info: Closed) = Unit }
object NoSearchActions
```

A result's checkbox runs `task.toggleDone` (`task.toggleWontDo` on a won't-do row) through the runner; `actions.closed`
carries the `Closed` info (the app plays the sound and shows an occurrence's notice). A tap on a row is `openTask`.

## Files

| File | Role |
|---|---|
| `SearchScreen.kt` | the field (focused on open, keyboard up), the index lifecycle, the answer state, the list |
| `SearchEngine.kt` | `IndexInput` (a shallow copy of the store's tasks / tags / links), `changedTasks` (identity diff), `SearchEngine` (the index on its own dispatcher: `sync`, `search`) |
| `SearchRows.kt` | pure: `ResultRow`, `resultRows`, `ResultMeta`, `resultMeta` |
| `SearchRowViews.kt` | `HitRow` (checkbox, title with marks, meta line with the list dot), `CompletedToggle`, `MoreFooter`, `marked` |

## Invariants

- See apps/android/AGENTS.md (main-thread store, commands only, the UI never waits on the network).
- **The store stays on the main thread; the index does not touch it.** On open and after every revision of the
  snapshot the screen copies the three maps the index reads on the main thread (a few hundred microseconds at
  10 000 tasks; the rows are immutable messages), and the build / update runs on a single-parallelism background
  dispatcher. The update is incremental: `changedTasks` finds the tasks whose row object was replaced, added or removed
  (the store replaces a message on every change) and the task of each changed link; tags are re-read by `SearchIndex.update`.
- **A query runs on the same thread** (the index is confined to it); typing only writes the field's state. The answer
  is a snapshot: the last one stays until the next arrives; a query is asked again after each index update.
- Rows read the live store: a hit whose task was trashed or deleted since the answer is skipped, a hit's checkbox shows the
  task's status now. Membership and order change only with the next answer.
- A task closed from here keeps its row (its box plays the completion moment) until the moment ends: the next answer is
  held back for the moment's length plus a few frames; a repeating task celebrates instead of closing.
- Not here: the device archive of old closed tasks (spec §3), drag to the calendar, selection.

## Non-obvious facts

- **A dated result has a calendar button** at its end (`SearchActions.showInCalendar`, owner 2026-11-24); a note or an
  undated task has none.
- **Search unavailable** (reliability spec §B; the owner's phone, 2026-11-23: a background index build threw and
  ended the process): the index's build, update and query run under `Faults.guard` (`SEARCH_AREA` = `search.index`);
  a failure is reported and the screen says "Search is unavailable right now" with Try again, which `reset`s the engine
  (a half-updated index is dropped) and builds it afresh. The field keeps working; nothing is asked of a broken index.
  The internal `SearchScreen(…, engine)` and `SearchEngine(dispatcher, build)` let a test fake the index
  (`SearchFailureTest`).

- `SearchIndex.search` parses the `#tag` tokens itself; the screen matches them against the live tags on the main thread
  only to name an unknown tag ("No tag matches #x") and to show the chips of the matched tags.
- Cap: 100 open and 100 closed hits (the web's), the rest is the footer's count. "Completed" starts expanded when
  nothing open matches, once per query text.
- `HitRow` is not `:components`' `TaskRow`: a result has two lines and marks matched words, which `TaskRow` (one line,
  a `String` title) cannot show. It uses the same `:ui` primitives and the same checkbox rules, and the same closed look:
  muted, no strike-through (owner 2026-11-24).
- Tests are Robolectric on the real background thread (`waitUntil`); `SearchStore` applies the runner's mutations with the
  sync layer's pure rebase and publishes a new snapshot after each, as the app does.

- The query is `rememberTextFieldState` (saved across a rotation and process death).
