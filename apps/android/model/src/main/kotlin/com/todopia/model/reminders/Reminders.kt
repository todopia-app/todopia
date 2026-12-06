// Port of web/src/lib/model/reminders.ts and of server/internal/planner/reminder/reminder.go (Code, Less, Validate)
package com.todopia.model.reminders

import com.todopia.model.schedule.Schedule
import todopia.sync.v1.DayReminder
import todopia.sync.v1.Reminder as PbReminder
import todopia.sync.v1.ScheduleKind
import todopia.sync.v1.Task
import todopia.sync.v1.UserSettings

// Reminders (M5c, ADR 0018): a task's list relative to its start, and the user's two defaults. The rules mirror
// the server's `planner/reminder` (bounds, at most 5, one kind, the canonical order) and `planner/task.Normalize`
// (no schedule means none, the other kind dropped); the builders write the cleared or converted list explicitly so
// undo restores it. Labels ("1 h before") are presentation and live with the UI (string resources).

enum class ReminderKind { TIMED, ALL_DAY }

sealed interface Reminder {
    val kind: ReminderKind

    /** The reminder's stable key: `b<before_min>` or `d<days_before>m<minute>`. */
    val code: String

    /** Minutes before the start, 0 (at the start) to 40320 (28 days). */
    data class Timed(val beforeMin: Int) : Reminder {
        override val kind get() = ReminderKind.TIMED
        override val code get() = "b$beforeMin"
    }

    /** [daysBefore] 0-28 days before the start date, at [minute] 0-1439 of that day on the user's clock. */
    data class AllDay(val daysBefore: Int, val minute: Int) : Reminder {
        override val kind get() = ReminderKind.ALL_DAY
        override val code get() = "d${daysBefore}m$minute"
    }
}

/** The two default lists of `user_settings` (each canonical and of its kind). */
data class ReminderDefaults(val timed: List<Reminder>, val allDay: List<Reminder>) {
    fun of(kind: ReminderKind): List<Reminder> = if (kind == ReminderKind.TIMED) timed else allDay
}

const val MAX_REMINDERS = 5
const val MAX_BEFORE_MIN = 40_320
const val MAX_DAYS_BEFORE = 28
const val MAX_MINUTE = 1439
private const val NINE_AM = 540

/** Both defaults empty: the default "no reminder", also while the settings row is absent. */
val NO_DEFAULTS = ReminderDefaults(emptyList(), emptyList())

/** The reminder a kind change falls back to when the new kind's default is empty: "At start" / "On the day, 09:00". */
fun basicReminder(kind: ReminderKind): Reminder = if (kind ==
    ReminderKind.TIMED
) {
    Reminder.Timed(0)
} else {
    Reminder.AllDay(0, NINE_AM)
}

/** The pb list as plain reminders; an entry with no arm set is skipped. */
fun remindersOf(list: List<PbReminder>): List<Reminder> = list.mapNotNull { r ->
    val before = r.before_min
    val day = r.day
    when {
        before != null -> Reminder.Timed(before)
        day != null -> Reminder.AllDay(day.days_before, day.minute)
        else -> null
    }
}

fun toPb(list: List<Reminder>): List<PbReminder> = list.map {
    when (it) {
        is Reminder.Timed -> PbReminder(before_min = it.beforeMin)
        is Reminder.AllDay -> PbReminder(day = DayReminder(days_before = it.daysBefore, minute = it.minute))
    }
}

/** Equal lists, order included (both canonical when they come from a row or [canonical]). */
fun sameReminders(a: List<Reminder>, b: List<Reminder>): Boolean =
    a.size == b.size && a.indices.all { a[it].code == b[it].code }

private fun inBounds(r: Reminder): Boolean = when (r) {
    is Reminder.Timed -> r.beforeMin in 0..MAX_BEFORE_MIN
    is Reminder.AllDay -> r.daysBefore in 0..MAX_DAYS_BEFORE && r.minute in 0..MAX_MINUTE
}

/**
 * The canonical order, earliest fire first: timed by `beforeMin` descending; all-day by `daysBefore` descending, then
 * `minute` ascending; across kinds timed first (the server's `reminder.Less`).
 */
val REMINDER_ORDER: Comparator<Reminder> =
    Comparator { a, b ->
        when {
            a is Reminder.Timed && b is Reminder.Timed -> b.beforeMin.compareTo(a.beforeMin)

            a is Reminder.Timed -> -1

            b is Reminder.Timed -> 1

            else -> {
                val x = a as Reminder.AllDay
                val y = b as Reminder.AllDay
                if (x.daysBefore != y.daysBefore) y.daysBefore.compareTo(x.daysBefore) else x.minute.compareTo(y.minute)
            }
        }
    }

/** Sorted canonically, unique, at most 5, one kind, in bounds; null when invalid. */
fun canonical(list: List<Reminder>): List<Reminder>? {
    if (list.size > MAX_REMINDERS || !list.all(::inBounds) || list.any { it.kind != list[0].kind }) return null
    val sorted = list.sortedWith(REMINDER_ORDER)
    for (i in 1 until sorted.size) if (REMINDER_ORDER.compare(sorted[i - 1], sorted[i]) == 0) return null
    return sorted
}

private val TIMED_PRESETS = listOf(0, 5, 10, 15, 30, 60, 120, 1440)
private val ALL_DAY_PRESETS = listOf(0, 1, 2, 7)

/** The "+ Add reminder" menu and the palette's defaults, nearest first. */
fun presets(kind: ReminderKind): List<Reminder> = if (kind == ReminderKind.TIMED) {
    TIMED_PRESETS.map { Reminder.Timed(it) }
} else {
    ALL_DAY_PRESETS.map { Reminder.AllDay(it, NINE_AM) }
}

/** A stored list as a valid list of [kind], else none (the server validates both defaults; a bad row reads as "no reminder"). */
private fun validListOf(list: List<PbReminder>, kind: ReminderKind): List<Reminder> {
    val c = canonical(remindersOf(list))
    return if (c != null && c.all { it.kind == kind }) c else emptyList()
}

/** The user's defaults; empty while the settings row is absent. */
fun reminderDefaults(settings: UserSettings?): ReminderDefaults {
    if (settings == null) return NO_DEFAULTS
    return ReminderDefaults(
        validListOf(settings.default_reminders_timed, ReminderKind.TIMED),
        validListOf(settings.default_reminders_all_day, ReminderKind.ALL_DAY)
    )
}

/** []: []; a list of [kind]: itself; else the kind's default, or the basic reminder when that is empty. */
fun convertReminders(list: List<Reminder>, kind: ReminderKind, d: ReminderDefaults): List<Reminder> {
    if (list.isEmpty()) return emptyList()
    if (list.all { it.kind == kind }) return list
    return d.of(kind).ifEmpty { listOf(basicReminder(kind)) }
}

private fun kindOf(s: Schedule): ReminderKind? = when (s) {
    is Schedule.Timed -> ReminderKind.TIMED
    is Schedule.AllDay -> ReminderKind.ALL_DAY
    Schedule.None -> null
}

/**
 * What a schedule change to [next] writes; null = leave the reminders alone (and unmasked). No date: `[]` when the
 * task has reminders. A task without reminders: the kind's default on its first date (from no schedule), nothing on
 * a move or a kind change. A task with reminders: nothing within their kind, the conversion on a kind change.
 */
fun remindersFor(t: Task, next: Schedule, d: ReminderDefaults): List<Reminder>? {
    val kind = kindOf(next) ?: return if (t.reminders.isNotEmpty()) emptyList() else null
    val list = remindersOf(t.reminders)
    if (list.isEmpty()) {
        val firstDate =
            t.schedule_kind != ScheduleKind.SCHEDULE_KIND_ALL_DAY && t.schedule_kind != ScheduleKind.SCHEDULE_KIND_TIMED
        return if (firstDate && d.of(kind).isNotEmpty()) d.of(kind) else null
    }
    return if (list.all { it.kind == kind }) null else convertReminders(list, kind, d)
}
