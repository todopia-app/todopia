# :feature:reminders

**What:** Local reminders (spec §11): the device arms one alarm for the earliest fire, posts the notification (the web's
content, Complete and Snooze 10 min, a tap that opens the task), and re-arms after a fire, a boot, an app update and a clock
or zone change. The fire times are `:model`'s `ReminderFires`; this module never computes them.

**Layer:** 6 (apps/android/layering.gradle.kts).
**May import:** :components and below (uses :model's `Fire`, :core's `Clock` and time formats), AndroidX core, coroutines.
**Must not import:** other features, :app, :ui for colour (the notification takes the system's accent).
**Ports:** `web/src/sw/notification.ts` (`ReminderText`, `ReminderNotifier`: title, when, body, tag); semantics of
`server/internal/notify` (a fire more than an hour late is not delivered: `ReminderFires.isTooLate`).

## What the app wires (the seams)

```kotlin
// TodopiaApp.onCreate (before any receiver can run in a cold process):
Reminders.install(object : ReminderHook {
    override suspend fun computeFires(now: Instant): List<Fire> = /* await hydrated; every task: ReminderFires.next(task, ZoneId.systemDefault(), now); empty when signed out or while the account cannot edit at `now` (billing spec §5.4) */
    override suspend fun complete(taskId: String, occurrenceDate: LocalDate?): Boolean = /* await hydrated; the toggle-done command; false when refused (editing paused): the notification stays */
    override fun taskInfo(taskId: String): TaskInfo? = /* TaskInfo(title, list name) from the loaded store, else null */
    override fun hour12(): Boolean? = /* preferences(settings row).hour12 from the loaded store, else null */
})
// After every store change (debounced), when the store hydrates, when a reminder or the zone changes:
Reminders.reschedule(context)
// Sign-out / wipe:
Reminders.clear(context)
// MainActivity: handle ReminderIntents.ACTION_OPEN_TASK (the widgets' action and extras, one parser).
// When the first reminder is set: ReminderPermissions.needsNotificationPermission (ask NOTIFICATION_PERMISSION),
// ReminderPermissions.canScheduleExact / exactAlarmSettingsIntent.
```

## Invariants

- See apps/android/AGENTS.md (main-thread store, commands only, the UI never waits on the network).
- **Everything here runs on the main thread** (`Reminders` scope is `Dispatchers.Main.immediate`): the hook touches the store.
  A receiver `goAsync`s, runs under a 9 s budget, and the hook's suspending calls under 6 s; a hook that does not answer
  (store not hydrated, failing) leaves the alarm re-armed from the stored fires, never cancelled.
- **Delivery needs no store.** `ReminderStore` (a file in `noBackupFilesDir`, atomic writes, the earliest 32 fires with
  their task's title and list and the user's clock style) feeds the alarm; the live words (`taskInfo`, `hour12`) win
  when the store is loaded.
- One alarm for the earliest stored fire strictly after now (`setExactAndAllowWhileIdle` when `canScheduleExact`, else
  the inexact `setAndAllowWhileIdle`: `setWindow` would wait for a Doze maintenance window and come more than an hour late, where a
  fire is dropped; `USE_EXACT_ALARM` is deliberately not requested, it is for alarm and calendar apps under Play's policy);
  `BootReceiver` also listens for `ACTION_SCHEDULE_EXACT_ALARM_PERMISSION_STATE_CHANGED` and re-arms; snoozes have their own alarms
  (one per notification tag), tracked by tag in `ReminderStore` so that `clear` cancels them.
- A delivered fire is removed from the store after it was posted (a crash re-posts: same tag, a replace); a fire more than
  an hour late is dropped unposted. Nothing is posted without the permission or with notifications off, and the fire is still
  consumed.
- **`recompute` delivers what is due first**: the hook's fires are all after now, so a stored fire whose alarm had not run yet
  would be overwritten and lost.
- The hook's `computeFires` returns fires after `now` (`ReminderFires.next`), so a delivered fire never comes back.
- **No reminders while editing is paused** (billing spec §5.4): the app's hook answers none while the account cannot
  edit at the `now` it is asked for (`:app`'s `wiring/AccessGate.kt` `reminderFires`), which cancels the alarm and the
  stored fires; the app calls `Reminders.reschedule` when access changes either way, so they come back when it resumes.
  This module knows nothing of access: an empty answer is all it sees. A notification's Complete the hook refuses
  (`complete` returns false: editing paused) leaves the notification in place, not dismissed as if done.

## Non-obvious facts

- **Failures (reliability spec §B):** the hook's calls run under `Faults.guard` (`reminders.hook`: reported, null, the
  alarm re-armed from the stored fires); the module's main scope has a handler (`Reminders.AREA`) for anything past it.

- **Notification identity** is the web's tag `task:<id>:<occ>` (`occ` only for a due-mode series' occurrence): the tag with
  id 0, so a re-post replaces and two reminders of one occurrence show one notification. Pending intents differ by a data
  URI of the tag (extras do not tell pending intents apart) and are all immutable.
- The tap uses the widgets' action and extra strings (`com.todopia.action.OPEN_TASK`, `…extra.TASK_ID`, `…extra.OCCURRENCE`)
  on an explicit component with `NEW_TASK | SINGLE_TOP`: the activity behind the launcher entry (the entry is an
  `activity-alias` that the app icon switches, app icons spec 2026-11-29 §5, so the intent names the alias's
  `targetActivity`, which stays; a posted notification naming a disabled alias would open nothing). `ReminderLauncherTest`.
- The lock screen: channel and notification are `VISIBILITY_PRIVATE`, the public version reads "todopia — Reminder".
- The "when" is in the device zone (the user zone on Android) and its 12 / 24-hour style is the user's synced
  `time_format` (`Preferences.hour12`: 24-hour unless 12-hour was chosen, owner 2026-12-15), as the server's push reads it,
  never the system's clock. A fire stored without it (an older file) reads 24-hour.
- The boot receiver also handles `TIME_SET`, `TIMEZONE_CHANGED` and `MY_PACKAGE_REPLACED`; it delivers what the device missed
  within the hour before re-arming.
- A snooze alarm does not survive a reboot; Complete and sign-out (`Reminders.clear`) cancel it.
