# TPCommands

- **What:** The command layer (root invariants 2–4), ported file by file and test by test from Android's
  `apps/android/commands` (itself the port of `web/src/lib/commands`): the `Runner` (stamping, the inverse from the
  pre-image, undo / redo, coalescing, `undo: false`, reject handling, failure isolation), the command definitions with
  the web's ids, and the registry `Commands`. Pure Swift (Foundation and Observation).
- **Layer:** 4 (apps/ios/AGENTS.md).
- **May import:** TPCore, TPProto, TPSync (`Rebase`, `Row`, `Rejection`, `MutationError`, `ListenerToken`), TPModel,
  Foundation, Observation.
- **Must not import:** TPAuth, TPShared, any TodopiaUI module, UIKit / SwiftUI / Combine.

## Public API

- `Command<Args>(id, title, isInternal: false, available: nil, run:)`: `run(ctx, args) throws -> CommandResult?`
  returns `.data(mutations:coalesce:undo:info:)`, `.effect(CommandEffect)` or nil; `isAvailable(ctx, args)`. Commands
  without arguments take `Void`. `AnyCommand` (`id`, `title`, `isInternal`) is the registry's element.
- `Runner` (`@MainActor @Observable`): `init(sink:reader:rejections:clock:environment:ids:depth:report:)`; the app
  passes `{ try engine.mutate($0) }`, `{ storePlannerReader }`, `engine.addRejectListener`, the system clock and the
  device / UI state. `execute(cmd, args) -> RunOutcome` (`.unavailable` / `.ran(StepInfo?)` / `.effect(CommandEffect)`
  / `.failed(Error)`), `run(cmd, args) -> Bool`, `available(cmd, args) -> Bool`, `undo()`, `redo()`; observable
  `canUndo`, `canRedo`, `lastUndoLabel: UndoLabel?`; `addHistoryListener`, `addStepListener((UndoStep) -> Void)`,
  `addFailureListener((CommandFailure) -> Void)` returning `ListenerToken`s; `close()`.
- `CommandEnvironment(zone:locale:themeScheme:panel:hideScheduled:)`: the device and UI state the web reads from
  `ctx.ui` / `ctx.view` (the theme catalogue is TPDesign's, passed in). `CommandContext` (built per run): `reader`,
  `clock`, `now`, `zone`, `today`, `prefs`, `defaults`, `idGen`, `inboxId`, `scheduleCtx`.
- Arguments (`Args.swift`), what the UI shows or asks (`Info.swift`: `StepInfo`, `CommandEffect` and their payloads),
  the definitions `TaskEditCommands`, `TaskCloseCommands`, `TaskPlaceCommands`, `TaskScheduleCommands`,
  `TaskRepeatCommands`, `TagCommands`, `ListCommands`, `TrashCommands`, `SettingsCommands`; `Commands.all`,
  `Commands[id]`, `Commands.command(id, Args.self)`.

## Ports (every file's first line names its Kotlin file)

| Swift | Kotlin (apps/android/commands) | Web |
|---|---|---|
| `Runner.swift` | `Runner.kt` | `runner.svelte.ts` |
| `Invert.swift`, `Projection.swift` | `Invert.kt`, `Projection.kt` | `invert.ts`, `model/projection.ts` |
| `Command.swift`, `CommandContext.swift`, `Args.swift`, `Info.swift` | same names | `types.ts` |
| `Commands.swift` | `Commands.kt` | `defs/index.ts`, `registry.ts` |
| `Task*Commands.swift`, `Detach.swift`, `Reads.swift`, `HeaderGroup.swift` | same names | `defs/task.ts`, `convert-step.ts`, `model/header-order.ts` |
| `TagCommands.swift`, `ListCommands.swift`, `TrashCommands.swift`, `SettingsCommands.swift` | same names | `defs/tag.ts`, `defs/list.ts`, `defs/trash.ts`, `defs/settings.ts`, `defs/sidebar.ts`, `defs/calendar.ts` |
| tests (`Tests/TPCommandsTests/*Tests.swift`) | `src/test/kotlin/.../*Test.kt` | `runner.svelte.test.ts`, `invert.test.ts`, `defs/defs.test.ts` |

## TPModel's round two

No stand-in remains: the placement (`siblingsOf`, `placeTask`, `indentMutations`, `outdentMutations`) and the sidebar
facts (`shownOpen`, `underNote`) are TPModel's (`Placement/`, `Sidebar/Facts.swift`), and `HeaderGroup.swift` builds the
start group `task.headerMove` rewrites from TPModel's `dayItems` / `occurrenceItems(calendarSeries(…))` header for the
one day, in `headerOrder` (as Kotlin's `HeaderGroup.kt`). The command tests pin the behaviour.

## Invariants

- **Main-actor confined**, like the store it writes (apps/ios invariant 1). No nested runs: a run, an undo or a redo
  inside a running command (a store listener running a command inside the sink) is a broken contract (ADR 0005) and
  traps.
- **A command never writes**: it reads `ctx.reader` and returns mutations (`client_mut_id` and a DELETE's
  `trash_batch_id` empty); the runner stamps each with a fresh id from `ids` and sends the step in one sink call.
- **The inverse is computed from `reader()` just before the step is sent** (ADR 0004), and recomputed on every undo
  and redo, so `reader` must reflect every step sent so far (the engine's `StorePlannerReader`, or a snapshot rebuilt
  when its revision moved).
- One data run = one undo entry, except coalescing (ADR 0008: same key, straight after the run that opened the entry,
  only UPDATEs within its first inverse's mask paths) and `undo: false` (ADR 0011: no entry, redo kept, an open
  coalescing run stays open). Redo is cleared by any undoable data run. Stacks of 100. A reject drops the entry holding
  the rejected `client_mut_id`.

## Non-obvious facts

- **Hide the night** (spec 2026-11-30 §7): `calendar.toggleNight` and `calendar.nightHours` (`NightHours`, both ends
  in one UPDATE; an invalid range is unavailable) are preferences (`undo: false`); `calendar.toggleNightOpen` is the
  effect `.toggleNightOpen`, carried out by the calendar's host (the open state is the device's, not the store's),
  available only while the night is hidden.
- **`settings.weeklyReport`** ("Weekly report e-mail"): a preference over the row's `weekly_report_off` (inverted, on by
  default), no undo step.
- **Completing never changes a task's date or time** (owner 2026-12-11: the move to today is removed on every client):
  `task.toggleDone` changes the status only, and a completed occurrence's done copy is on the occurrence's own day. The
  synced `done_keeps_date` stays on the wire (TPSync maps it) but nothing reads it.
- The web's `settings.deleteKey` (the synced `delete_needs_mod`) is not ported: iOS binds no bare key to delete a
  selected task (only the editor sheet's ⌘⌫, where a bare ⌫ edits text).
- The web's `settings.tabNavigation` (the synced `tab_navigation_off`) is not ported: a keyboard preference of the web's
  main screen; TPSync maps the field.
- The web's `calendar.toggleStrongerGrid` (the synced `stronger_grid`, the calendar's grid lines drawn clearly) is not
  ported yet: TPSync maps the field, no iOS screen shows it.
- **A subtask repeats** (ADR 0068): `task.setRepeat` takes a subtask (a backlog subtask of a backlog parent none: a
  rule would date it, C4); `canNest` nests a repeating task; an occurrence's copy of a repeating subtask is its sibling
  (TPModel's `copyMutations`).
- **A title is one string.** The web's argument titles ("App icon: Minimal", "Cursor: Big") are its palette's;
  iOS has no palette, so `settings.appIcon` is titled "App icon" and Settings names the styles (`SettingsStrings`).
- **Failures (Android reliability spec §B, apps/ios invariant 7):** everything before a step reaches the engine is
  computation — `available`, `run` (a builder throws on a stored sort key or id it cannot use), the stamping, the
  inverse — and `Engine.mutate` throws only before it applies anything. So every error the runner sees changed nothing:
  it is reported (`report`, by default `Faults`, area `command:<id>`), the failure listeners hear of it (the shell's
  "Couldn't do that") and the outcome is `.failed`; an undo or redo that fails keeps its entry and returns false;
  `available` that throws is false, reported. Kotlin does not isolate the engine's exception (its engine may have
  applied part of a step); the Swift engine validates the whole step first, so its refusal is isolated here.
  Cancellation and VM errors (Kotlin's `Faults.isFatal`) do not arise: nothing here awaits, and Swift traps on a VM
  error.
- **Effects and infos are closed enums** (`CommandEffect`, `StepInfo`), where Kotlin passes `Any?`: the UI switches
  over every case. A step's `info` is what the web's `ctx.ui` calls did (notify, select, completed); an effect is what
  the UI carries out before it runs the internal data half (`.askDeleteScope` → `task.deleteRepeat`,
  `.confirmListDelete` → `list.trash`, `.confirmTagDelete` → `tag.trash`, `.confirmPurge` → `trash.purgeNow`,
  `.confirmEmpty` → `trash.emptyNow`, `.pickList` → `task.move` at `TaskMove.end`). Notice days are epoch days on the
  device's clock.
- **`addStepListener`** fires after a data run pushed a new undo entry (the phone's Undo notice), inside the run: not
  for a merged run, an `undo: false` run, an undo, a redo, or a step without an inverse.
- **Observation:** `canUndo`, `canRedo` and `lastUndoLabel` are written only when they change, so a view that reads
  them is invalidated by a real change only.
- **An index counts the rows the Tasks screen shows** (`placeable`, the web's): the shown open siblings and, under a
  parent while "hide completed subtasks" is off, the closed subtasks too (only "hide notes" leaves one out).
- **Single forms only** (multi-selection is not in v1), so `Projection` is used only where a step is built in parts
  (`task.deleteRepeat`'s follow); an index read after an add rebuilds that key's rows, and `tasks` materialises the
  overlaid map once per add (`task(_:)` reads one row).
- **The inverse's patch** is the pre-image's masked fields laid over an empty row with `Rebase.rebase` (an UPDATE of
  the empty row), so TPSync's mask tables stay internal; a link's two create fields are copied by hand.
- **Link ids** are TPModel's (`linkId`, UUIDv5 of the pair through `TPCore.Ids`): the context has no `uuidv5`.
- **Not ported** (as Android): UI effects (`task.new`, `task.open`, editors, pickers, view state), `app.undo` /
  `app.redo` (the UI calls `Runner.undo` / `redo`), `task.duplicate` / `task.copy`, `task.shift`, attachments,
  account and notification commands. Titles are static English labels.
- **Kept web behaviour:** `task.headerMove` to another day writes no default reminders; where the web asserts
  `headerDropKeys(...)!` for a schedule move, nil (the bar already there) writes the schedule without keys.
- Tests: `Support/Fixtures.swift` is Kotlin's `Fixtures.kt` (a fake store over the pure rebase, the harness,
  `roundTrip`); `Support/EngineRig.swift` drives the real `Engine` (in-memory persistence, a scripted socket on
  virtual time) for `EngineRunnerTests`. The nested-run cases are exit tests (`#expect(processExitsWith:)`).
