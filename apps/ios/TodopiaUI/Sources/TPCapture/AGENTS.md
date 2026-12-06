# TPCapture

- **What:** The capture screen (`CaptureView` + `CaptureModel`) and the queue drain the shell calls (`CaptureDrain`):
  a typed task becomes one line in the App Group capture queue; the app drains it into Inbox (spec §9, ADR 0047 §9).
- **Layer:** 6 (apps/ios/AGENTS.md).
- **May import:** TodopiaKit, TPDesign, TPPlatform, TPComponents.
- **Must not import:** other features, TPAppShell.
- **Invariants:**
  - The capture screen never reads user data: it shows before the store hydrates; its theme comes from the
    environment (`dopeTheme`, set by the shell from the device's theme mirror).
  - A save is one `CaptureEntry(id: UUIDv7, at:, title:)` appended with an `fsync`; blank input writes nothing; a
    refused write keeps the text and says so (`status == .failed`, reported to `Faults` as `capture.save`).
  - Return saves and closes; ＋ saves, clears and stays; Done (or leaving) saves what is typed.
  - Titles are cleaned by `CaptureTitle` (NUL dropped, trimmed, ≤ 500 code points — the server's `maxTitleRunes`),
    at save and again at drain (the queue is written by other processes).
  - `CaptureDrain.drain` hands entries to the sink oldest first; a refusal keeps the whole batch (the sink is
    idempotent by id); entries without a UUID id or a title are dropped and counted.
- **Non-obvious:**
  - The keyboard is up in the first frame: `@FocusState` is set in `onAppear` inside a transaction without animation,
    with `defaultFocus` as well.
  - The title rule is TPShared's `CaptureTitle`, shared with Siri's `AddTaskIntent`.
  - `ImageRenderer` cannot draw a `TextField` (UIKit-backed): the screen's render test checks the frame only.
