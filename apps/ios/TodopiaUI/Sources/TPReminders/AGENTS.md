# TPReminders

- **What:** Local notifications of the iOS client (spec §10, ADR 0018): the plan of the earliest 60 fires kept as pending
  `UNNotificationRequest`s, the Complete and Snooze actions, the tap's deep link, the permission. The port of
  `apps/android/feature/reminders` (alarm → pending requests; `ReminderStore` → the center itself).
- **Layer:** 6 (apps/ios/AGENTS.md).
- **May import:** TodopiaKit (TPCore, TPProto, TPShared, TPSync, TPModel), TPDesign, TPPlatform, TPComponents.
- **Must not import:** other features, TPAppShell, TPCommands (the Complete action goes through `ReminderHost`).

## Files

| File | Role |
|---|---|
| `ReminderText` | the title `"<task> · <when>"` and the when (web's `notification.ts`; Android's `ReminderText`); `ReminderWords` |
| `ReminderRequest` | `ReminderRequest` (id, kind planned / snooze, fire instant, title, list subtitle, `ReminderTarget`), `ReminderTarget` (the deep link `todopia://task/<id>?occ=`), `ReminderIds` |
| `ReminderPlanner` | pure: `plan(tasks:lists:now:limit:format:)` — the earliest `limit` (60) fires of every reminder over `ReminderFires.nextFire` |
| `ReminderCenter` | the seam over `UNUserNotificationCenter` (`ReminderNotificationCenter`, `SystemReminderCenter`), the category, a request ⇄ `UNNotificationRequest` |
| `ReminderScheduler` | `ReminderDiff` (pure) and the replan: debounce, triggers, coalescing, the snoozes, `clear()` |
| `ReminderPermission` | `@Observable` authorization status; asks once at the start (`askAtStart`, `StartAsk`) and when the first reminder is set while never asked |
| `ReminderResponder`, `ReminderNotificationDelegate` | what a tap / Complete / Snooze / a foreground notification does; the `UNUserNotificationCenterDelegate` shim |
| `Reminders` | the module's object the shell makes; `ReminderEnvironment` (zone, locale, words; the clock style is the settings row's) |

## Invariants

- **The pending requests are the stored fires** (Android's `ReminderStore` file is not needed). A replan diffs the plan
  against them: equal ones stay, a changed one is added again under its identifier (the center replaces it in one step),
  a stale one is removed, a new one added — never remove-all-and-re-add. Removals go first (the cap is 64), a request
  firing within 2 s is left alone, and a request that is not ours or cannot be read is never touched.
- **The plan holds occurrences, not just the next fire**: iOS delivers a local notification without running our code, so
  Android's "recompute when the alarm rings" does not exist; a daily series is planned day by day up to the cap, and the
  plan is recomputed whenever the app runs (store change, foreground, zone / locale / clock change, background refresh).
- **Every fire of a series carries its occurrence's day** as `ReminderTarget.anchor` (`userInfo["anchor"]`,
  `YYYY-MM-DD`, the date the identifier carries; due mode and completion mode; not in the deep link). A series that
  repeats after completion stays a to-do when completed, so the day is what tells a late Complete, a snooze or a
  delivered notification that its occurrence has passed. A queued Complete carries it as `ActionEntry.anchor`; the
  host completes only while the series is still on that day.
- **A target is open** (`ReminderTarget.isOpen(in:)`) while its task is a live to-do and its day (`occurrence`, else
  `anchor`) is still an occurrence (`isOccurrence`). A snooze is kept while its target is open; a replan also removes
  the delivered notifications of ours whose target is not (`ReminderDiff.staleDelivered`, read through
  `ReminderNotificationCenter.deliveredRequests`; one that cannot be read back is left alone).
- **Identifier** = `tp.reminder.<task id>.<occurrence date>.<fire epoch seconds>`; a snooze is `tp.snooze.<task id>.<occ|->`
  (one per occurrence). Only `tp.` identifiers are managed. Fire instants are whole seconds, never early
  (`ReminderIds.wholeSeconds`).
- **The trigger is a one-off calendar trigger in UTC** (`DateComponents.timeZone = GMT`): the instant is the same wherever
  the device is when it rings. An all-day reminder is read on the device zone at plan time (ADR 0018, Android's rule: the
  user's zone is the device's; the app writes it to `user_settings.timezone`), so a zone change replans.
- **The "when" is read as of the fire instant** (a reminder a day ahead says "Tomorrow 9:00 AM" when it shows), in the
  device's zone and locale and the user's synced clock style (`preferences(store.settings, locale).hour12`: 24-hour
  unless `time_format` is 12-hour, owner 2026-12-15, as the server's push; never the device's clock). Content is baked at
  plan time: a rename, a list rename, a locale or time format change re-adds the request (the diff compares content; a
  settings change replans).
- **The cap**: `ReminderPlanner.limit` = 60 of iOS's 64; `64 − (snoozes + foreign requests)` when less. A snooze is kept
  across replans while its target is open; it goes when the task is done, won't-do, trashed or gone, or its occurrence
  was completed, skipped or detached.
- **Nothing is planned before the store has hydrated** (`isReady`): an unhydrated store is not "no tasks". Without the
  permission nothing is added and old requests are removed.
- **Complete** runs in the background without unlocking (undoable, not destructive; Android's is the same): the
  responder asks `ReminderHost.completeTask` for 8 s; when the app is not ready (false, no host, a timeout) it appends an
  `ActionEntry` (`complete`, task, occ; the id a UUIDv5 of the notification's identifier, so a retry is the same entry)
  to the App Group action queue, which the app drains. **Snooze 10 min** adds a snooze request with the same content.
- **Lock-screen privacy** is the system's (Show Previews): the category's `hiddenPreviewsBodyPlaceholder` shows instead
  of the task; the title and subtitle are not asked to stay visible. `threadIdentifier` is per task.
- `interruptionLevel` is `.active`: `.timeSensitive` breaks through a Focus and needs the Time Sensitive Notifications
  entitlement — an owner decision.
- A failure is caught at the seam only: a refused `add`, a snooze, a failed prompt, an unqueueable completion report to
  `Faults` (`reminders.add`, `.snooze`, `.permission`, `.complete`) and the next replan tries again.

## What the shell does

`Reminders` (the module's object) is made once the account's store exists:

- before launch finishes: `UNUserNotificationCenter.current().delegate = reminders.delegate` (strong reference kept);
- `reminders.host = <a ReminderHost>`; `reminders.start()`;
- `await reminders.replan()` when the engine has hydrated and in the background refresh task (the module also replans, debounced,
  on store changes, `didBecomeActive`, a zone, locale or clock change);
- `await reminders.clear()` on sign-out, before the store is wiped;
- the signed-in main screen's first appearance (hydrated) → `await reminders.askAtStart(defaults:)`: the prompt once per
  install, only while never asked (`StartAsk.askedKey` is written before it shows; an answer or a refusal is final);
- the editor's "first reminder set" → `await reminders.requestPermission()`; Settings shows `reminders.permission.status` and,
  when `.denied`, opens `Reminders.notificationSettingsURL`;
- the deep link `todopia://task/<id>?occ=` is `ReminderTarget(url:)`; a tap is `host.openTask`.

## Non-obvious

- `UNCalendarNotificationTrigger.nextTriggerDate()` answers nil, or a later date matching the day alone, once the instant
  has passed: a request is read back from the trigger's components (`ReminderRequest(un:)`), which also reads a
  delivered notification's.
- `UNNotificationResponse` / `UNNotification` cannot be made in a test: the delegate shim reads them into plain values and
  hands those to `ReminderResponder`, which the tests drive.
- The system calls the delegate off the main actor with non-Sendable objects: the shim is `nonisolated` and hops with
  `Task { @MainActor }` after reading what it needs.
- Android's per-occurrence notification tag replaced a task's earlier reminder with its later one; here two reminders of one
  occurrence are two requests under one thread (an earlier one stays in the Notification Center).
- A fire more than an hour late is not planned (plans hold future fires only) and is not presented in the foreground; the
  system itself delivers a missed local notification when the device is back on, which this module cannot gate.
