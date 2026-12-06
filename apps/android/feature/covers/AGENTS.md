# :feature:covers

**What:** The cover picker for a phone (task cover spec §5.1, list covers spec §4.4): a sheet with Unsplash's editorial
grid and search through the server's proxy, for a task (the editor's ⋯ "Set cover…" / "Change cover…" and its strip's
Change) or a list (its row's ⋯ in the Tasks screen). The app hosts it over everything, the editor included.

**Layer:** 6 (apps/android/layering.gradle.kts).
**May import:** :components (and through it :ui, :commands, :model), :auth (`Photos`, `Photo`, `PhotoError`).
**Must not import:** other features, :app.
**Ports:** web/src/lib/widgets/cover/CoverPicker.svelte (search, paging, tiles, credit, choose / remove, the download
trigger with its one retry).

## Public API (`com.todopia.feature.covers`)

- `CoverPickerSheet(planner, runner, target: CoverTarget, photos: Photos, onChosen: (Photo) -> Unit, onClose, modifier)`:
  fills its parent; place it at the root while `target` is open (key it by the target).
- `CoverTarget.Task(id)` / `CoverTarget.List(id)`.
- `CoroutineScope.sendDownloadTrigger(photos, photo)`: Unsplash's download trigger, fire and forget, one retry after
  30 s on a network or upstream failure; the app calls it in its own scope (it outlives the sheet).

## Invariants

- See apps/android/AGENTS.md (main-thread store, commands only, the UI never waits on the network).
- **Writes only through the runner:** a tile runs the internal `task.setCover` / `list.setCover` (focal point 50 / 50,
  the photo's colour, id and credit), "Remove cover" `task.removeCover` / `list.removeCover` (shown while the command
  is available: a task while a cover shows, own or its list's). A search is not user data: it may fail and says why.
- **Search (`PhotoSearch`, the web's script):** the editorial grid (the empty query) at open; typing searches 400 ms after
  the last change with 2+ characters, the keyboard's Search at once; a newer search drops an older answer; the next page
  when the grid's end is near, three pages at most; the field's first value is not a change (it would cancel the
  editorial search).
- Tiles paint the photo's colour, then the 200 px rendition through `:components`' shared `CoverImages`.

## Non-obvious facts

- **The field starts with the task's title or the list's name** (`suggestedQuery`: one line, at most 60 characters cut
  at a word; owner 2026-11-24), and the first search is that query; a cleared field is the editorial grid.
- **A pick closes the sheet** (a phone's picker: the user wants to see the result), unlike the web's popover, which stays
  open on the chosen tile. "Remove cover" closes it too. The sheet slides out before `onClose`.
- **Attribution on a phone:** there is no hover, so every tile shows its photographer's name under it (a link to their
  Unsplash profile with the UTM parameters); the footer links Unsplash. Tiles are named "Photo by <name>: <alt>".
- No Reposition anywhere on the phone: the stored focal point is honoured, the picker sets the centre.
- A search whose answer throws (a client bug, not the network: `PhotoResult` is never an exception) is reported
  (`cover.search`) and shown as a failed search (`UPSTREAM`); the download trigger runs in the app's `mainScope`, whose
  handler reports a failure (reliability spec §B).
- Strings are `values/` and `values-ru/`. Tests: `PhotoSearchTest` (debounce, pages, stale answers, the trigger's
  retry, on a test dispatcher), `CoverPickerTest` (a tile sets a list's cover and closes; Remove under a list cover
  writes `NONE`) over a fake store that applies each step with `:sync`'s rebase (`Fakes.kt`), on a tall window.
