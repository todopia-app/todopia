# TPWidgets

- **What:** The app side of the widgets (ADR 0047 §8): lays the coming days out with the model into TPShared's
  `WidgetSnapshot` (`WidgetSnapshotBuilder`) and writes it into the App Group, reloading the timelines only when what a
  widget draws changed (`WidgetSnapshotWriter`). The widget extension draws the file (TPWidgetsUI); the action queue's
  drain is the shell's (`ActionQueueDrain`).
- **Layer:** 6 (apps/ios/AGENTS.md).
- **May import:** TodopiaKit, TPDesign, TPPlatform, TPComponents, WidgetKit (the reload).
- **Must not import:** other features (TPWidgetsUI included: the theme mapping `WidgetTheme(themeID:)` is passed in
  as `build`'s `theme`), TPAppShell.

## Ports

| Swift | Kotlin (apps/android/feature/appwidget) |
|---|---|
| `WidgetSnapshotBuilder` | `WidgetWindow.kt` (own items + virtual occurrences over one window) and the item half of `WidgetModel.kt` |
| `WidgetSnapshotWriter` | none (Android hands RemoteViews to the launcher in `WidgetUpdater.kt`) |

## Invariants

- **The snapshot is the model's layout, not a second one:** cards by `dayItems` + `occurrenceItems` (own first), the
  cascade by `layoutDay`, the bars' lane order by `layoutHeader` over the whole window (the widget repacks the days it
  shows in that order), the ring by `dayProgress` (won't do in neither number). Item ids are the model's item keys;
  `occurrence` is the item's occurrence date (a due-mode series' current or later occurrence), what the action drain
  passes to `task.toggleDone`.
- **A write changes the file only when a widget would draw something else** (`generatedAt` aside), compared with the
  file each time, never a remembered copy: a widget rewrites the file too (a checkbox's optimistic state). The action
  queue's pending entries are folded into every write (`WidgetSnapshot.applying`).
- Main actor, as the store it reads; the write is one atomic file replace under the snapshot's lock (TPShared).
  `writeInBackground` does the file work (peek, read, compare, replace) off the main actor and reloads back on it: the
  app's path, which the shell runs inside a background-task assertion (`0xdead10cc`). A failed queue peek is reported
  (`widgets.actions.peek`) and the snapshot is written without the pending answers.

## Non-obvious facts

- The window is 14 days from today in the device zone (`windowDays`): the Calendar widget pages within it. The shell
  rebuilds on a store change, on a new day and on a theme or preference change; a widget's day past the window waits
  for that rebuild.
- Titles are as typed (Android's widgets ignore the synced Title case, which is the calendar's and the rows'); a blank
  title is `untitled`.
- The two themes are what a light and a dark appearance resolve to (`resolveTheme` of the synced choice): the same
  theme twice under a Single theme.
