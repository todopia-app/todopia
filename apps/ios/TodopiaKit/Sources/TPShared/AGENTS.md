# TPShared

- **What:** What the app and its extensions exchange in the App Group container: the capture and action queues (`LineQueue`, JSON lines under an `flock`), the widget snapshot and the widgets' page state.
- **Layer:** 1 (apps/ios/AGENTS.md).
- **May import:** Foundation.
- **Must not import:** every other TP module (the widget extension links it: keep it tiny).
- **Invariants:**
  - Only the app drains a queue; anyone may append.
  - The snapshot is written atomically; a widget that reads another version shows its placeholder. A field added
    without a version bump is optional (`WidgetHue.card`, `WidgetTheme.cardInk` / `cardInkMuted` / `wontDo`, Neon
    2026-11-28): an older file decodes and the reader falls back to what it drew before.
  - No user data is ever read by a capture surface: it only appends.
- **Non-obvious facts:**
  - iOS kills a suspended process that holds a file lock in a shared container (`0xdead10cc`). Appends hold an `flock`
    across the write and `fsync`, a drain across the rename and read, a snapshot write across the write: the app calls
    them inside a `UIApplication.beginBackgroundTask` assertion (the shell), extensions finish them within `perform`.
  - One drain of a queue runs at a time per process (a second returns `pending`); a sink must be idempotent by the
    entry's id (a crash between the sink and the batch's deletion redelivers it).
  - The app folds the action queue's pending entries into every snapshot it builds (`WidgetSnapshot.applying`), so a
    widget checkbox's optimistic answer is not undone by a rebuild before the drain.
  - The shared directory is excluded from backups (task titles must not reach a restored device's home screen).
