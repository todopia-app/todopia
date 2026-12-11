// Port of web/src/lib/model/repeat.ts (advance, closeOccurrence, skipOccurrence, detachOccurrence, endBefore,
// setRepeat, repeatPresets), as pure value results. The web builds the mutations in the same functions; here the
// builders (A2.1) turn the values into masked Task patches: see [SeriesUpdate] for how each field maps to a mask path.
package com.todopia.model.repeat

import com.todopia.core.civilOfEpochDay
import com.todopia.core.epochDayInt
import com.todopia.core.epochDayOfIso
import com.todopia.core.isoOfEpochDay
import com.todopia.core.localDateOfEpochDay
import com.todopia.core.weekdayOfEpochDay
import com.todopia.model.recurrence.Freq
import com.todopia.model.recurrence.Rule
import com.todopia.model.recurrence.formatRule
import com.todopia.model.recurrence.matches
import com.todopia.model.recurrence.nextDate
import com.todopia.model.recurrence.parseRule
import com.todopia.model.reminders.NO_DEFAULTS
import com.todopia.model.reminders.Reminder
import com.todopia.model.reminders.ReminderDefaults
import com.todopia.model.reminders.ReminderKind
import com.todopia.model.reminders.convertReminders
import com.todopia.model.reminders.remindersFor
import com.todopia.model.reminders.remindersOf
import com.todopia.model.schedule.Schedule
import com.todopia.model.schedule.scheduleOf
import java.time.DayOfWeek
import todopia.sync.v1.Task
import todopia.sync.v1.TaskStatus

// Every step (complete, skip, detach, end, set) is a copy of the occurrence and/or one update of the series, which the
// command runner makes one undo step. The fields of a copy that do not depend on the occurrence come from the series
// task by the builder: the series' list and parent, title, description, priority, cover, its live tags, no subtasks,
// no rule, a sort key at the end of its siblings (the store's index, not a pure value).

/** `rrule` and `repeat_mode` written together, so field-level LWW keeps a rule with its mode across devices. */
data class RuleWrite(val rrule: String, val mode: RepeatMode)

/**
 * A new task made from an occurrence, beside the series (its sibling: top-level, or under the series' parent).
 * [status] is DONE or WONT_DO for a closed copy (it carries no reminders: a closed task never fires) and TODO for a
 * detached copy, which keeps the series' reminders, converted when its [schedule] is of the other kind (an empty list:
 * write none). [headerSortKey] "" means do not write it.
 */
data class OccurrenceCopy(
    val schedule: Schedule,
    val status: TaskStatus,
    val reminders: List<Reminder>,
    val headerSortKey: String
)

/**
 * One UPDATE of the series; a null field is not written (not in the mask).
 * - [schedule]: the six schedule fields (`schedule_kind`, `start_date`, `end_date`, `start_at`, `end_at`, `tz`).
 * - [rule]: `rrule` and `repeat_mode`.
 * - [exdates]: the whole list.
 * - [clearRepeat]: `rrule` "", `repeat_mode` DUE, `exdates` [] (the three repeat fields cleared).
 * - [reminders]: the whole list ([] clears it).
 * - [headerSortKey], [status]: as named.
 */
data class SeriesUpdate(
    val schedule: Schedule? = null,
    val rule: RuleWrite? = null,
    val exdates: List<String>? = null,
    val clearRepeat: Boolean = false,
    val reminders: List<Reminder>? = null,
    val headerSortKey: String? = null,
    val status: TaskStatus? = null
)

/**
 * What closing, skipping or detaching an occurrence does: an optional [copy], an optional [update] of the series,
 * [closeSeriesAs] (the last occurrence closes the task itself as done / won't do: the builder runs the close of the
 * task's subtree), [reopensClosedSubtasks] (the advance starts the occurrence's checklist again: the builder reopens
 * every closed live descendant, parents first, a trashed subtree skipped), and [next], the series' next occurrence
 * (epoch day; null when it ends).
 */
data class OccurrenceOutcome(
    val copy: OccurrenceCopy?,
    val update: SeriesUpdate?,
    val closeSeriesAs: TaskStatus?,
    val reopensClosedSubtasks: Boolean,
    val next: Int?
)

/** The advance of the current occurrence: the series moves to [next] (its [schedule]); COUNT decremented in [rule]; [exdates] pruned. */
internal class Advance(val next: Int, val update: SeriesUpdate)

private fun ruleWrite(s: Series, rule: Rule) = RuleWrite(formatRule(rule), s.mode)

/**
 * The advance of the current occurrence: the schedule of the next occurrence, the rule (and its mode) when COUNT is
 * decremented by the rule dates passed, the exdates when some on or before the next one are dropped. Null when the
 * series ends.
 */
private fun advance(s: Series, today: Int): Advance? {
    val next: Int?
    var passed = 1
    if (s.mode == RepeatMode.DUE) {
        val n = s.nextOccurrence(s.anchor)
        next = n?.day
        passed = n?.passed ?: 0
    } else {
        next = s.nextStart(today)
    }
    if (next == null) return null
    val rule = s.rule.count?.let { ruleWrite(s, s.rule.copy(count = it - passed)) }
    val kept = s.task.exdates.filter { (epochDayOfIso(it) ?: Int.MIN_VALUE) > next }
    val exdates = if (kept.size != s.task.exdates.size) kept else null
    return Advance(next, SeriesUpdate(schedule = scheduleAt(s.shape, next), rule = rule, exdates = exdates))
}

/** The occurrence's date inserted into `exdates` (sorted ISO dates sort by day). */
private fun exdate(t: Task, day: Int) = SeriesUpdate(exdates = (t.exdates + isoOfEpochDay(day)).sorted())

/**
 * The base day of a skip or detach of the current occurrence (completion mode; due mode ignores it): today, or the
 * current occurrence when it lies ahead (a series just completed), so the series never stays put nor moves backward.
 * Completing keeps today.
 */
private fun notBefore(s: Series, today: Int) = maxOf(today, s.anchor)

/** The series and the occurrence's day: [date], or the current occurrence when null; null when either is not one. */
private fun resolve(t: Task, date: String?): Pair<Series, Int>? {
    val s = Series.of(t) ?: return null
    if (date == null) return s to s.anchor
    val d = epochDayOfIso(date) ?: return null
    return if (s.isOccurrence(d)) s to d else null
}

private fun closedCopy(schedule: Schedule, status: TaskStatus) = OccurrenceCopy(schedule, status, emptyList(), "")

/**
 * Close the occurrence [date] (the current one when null) as [status] (DONE, or WONT_DO); [today] is the closing day
 * (epoch day). The current one: the closed copy, the series' advance and its closed subtasks reopened, or at the last
 * occurrence the task's own closing; a virtual one: the closed copy and its exdate. Null when [date] is not an
 * occurrence or [t] is no series.
 */
fun closeOccurrence(t: Task, status: TaskStatus, today: Int, date: String? = null): OccurrenceOutcome? {
    require(status == TaskStatus.TASK_STATUS_DONE || status == TaskStatus.TASK_STATUS_WONT_DO) {
        "not a closed status: $status"
    }
    val (s, day) = resolve(t, date) ?: return null
    if (day != s.anchor) {
        return OccurrenceOutcome(
            closedCopy(scheduleAt(s.shape, day), status),
            exdate(t, day),
            null,
            false,
            s.nextOccurrence(day)?.day
        )
    }
    val a = advance(s, today) ?: return OccurrenceOutcome(null, null, status, false, null)
    return OccurrenceOutcome(closedCopy(scheduleOf(t), status), a.update, null, true, a.next)
}

/**
 * Skip the occurrence (an exdate, or the advance of the current one). Null at the last occurrence (the current one
 * with no next) or when [date] is not one.
 */
fun skipOccurrence(t: Task, today: Int, date: String? = null): OccurrenceOutcome? {
    val (s, day) = resolve(t, date) ?: return null
    if (day != s.anchor) return OccurrenceOutcome(null, exdate(t, day), null, false, s.nextOccurrence(day)?.day)
    val a = advance(s, notBefore(s, today)) ?: return null
    return OccurrenceOutcome(null, a.update, null, true, a.next)
}

/**
 * Detach the occurrence [date] into a todo copy with [schedule] (default: the occurrence's own), plus its exdate
 * (virtual) or the series' advance (current); the last occurrence takes the change itself and drops its repeat (one
 * update, no copy). The copy keeps the series' reminders, converted with the user's [defaults] when [schedule]
 * changes their kind (the last occurrence's own update likewise). Null when [date] is not an occurrence or the
 * schedule is none (the caller checks the schedule is valid). [headerSortKey] (ADR 0021): the holder's header key,
 * written on the copy or on the last occurrence's update.
 */
fun detachOccurrence(
    t: Task,
    today: Int,
    date: String? = null,
    schedule: Schedule? = null,
    defaults: ReminderDefaults = NO_DEFAULTS,
    headerSortKey: String = ""
): OccurrenceOutcome? {
    val (s, day) = resolve(t, date) ?: return null
    val target = schedule ?: s.occurrenceSchedule(day)
    if (target == Schedule.None) return null
    val copy =
        OccurrenceCopy(
            target,
            TaskStatus.TASK_STATUS_TODO,
            convertReminders(remindersOf(t.reminders), kindOf(target), defaults),
            headerSortKey
        )
    if (day != s.anchor) return OccurrenceOutcome(copy, exdate(t, day), null, false, s.nextOccurrence(day)?.day)
    val a = advance(s, notBefore(s, today))
    if (a == null) {
        val own =
            SeriesUpdate(
                schedule = target,
                clearRepeat = true,
                reminders = remindersFor(t, target, defaults),
                headerSortKey = headerSortKey.ifEmpty { null }
            )
        return OccurrenceOutcome(null, own, null, false, null)
    }
    return OccurrenceOutcome(copy, a.update, null, true, a.next)
}

private fun kindOf(s: Schedule) = if (s is Schedule.Timed) ReminderKind.TIMED else ReminderKind.ALL_DAY

/**
 * "All future" at a virtual occurrence: the rule ends the day before [date] (UNTIL, COUNT dropped; with its mode).
 * Null at the current occurrence or a date that is not one.
 */
fun endBefore(t: Task, date: String): SeriesUpdate? {
    val (s, day) = resolve(t, date) ?: return null
    if (day == s.anchor) return null
    return SeriesUpdate(rule = ruleWrite(s, s.rule.copy(count = null, until = localDateOfEpochDay(day - 1))))
}

/**
 * Set (or with [rrule] "" clear) the repeat. An undated task is dated [today] (an ISO date; all-day; a backlog one
 * becomes to-do) and gets the user's [defaults] like any first date; the start snaps to the first rule date on or
 * after it, keeping its time of day and duration; `exdates` are cleared. Null when unchanged or invalid: not in the
 * subset, completion mode with a non-simple rule, or no rule date from the start on (UNTIL before it). A subtask
 * repeats as any task (ADR 0068).
 */
fun setRepeat(
    t: Task,
    rrule: String,
    mode: RepeatMode,
    today: String,
    defaults: ReminderDefaults = NO_DEFAULTS
): SeriesUpdate? {
    if (rrule.isEmpty()) return if (t.rrule.isEmpty()) null else SeriesUpdate(clearRepeat = true)
    val rule = parseRule(rrule) ?: return null
    if (mode == RepeatMode.COMPLETION && !rule.isSimple) return null
    if (t.rrule == rrule && repeatModeOf(t) == mode) return null
    val current = scheduleOf(t)
    val undated = current == Schedule.None
    val shape = shapeOf(if (undated) Schedule.AllDay(today, today) else current) ?: return null
    val first = if (matches(
            rule,
            shape.anchor,
            shape.anchor
        )
    ) {
        shape.anchor
    } else {
        nextDate(rule, shape.anchor, shape.anchor)
    }
    if (first == null || (rule.until != null && first > rule.until.epochDayInt)) return null
    var schedule: Schedule? = null
    var status: TaskStatus? = null
    var reminders: List<Reminder>? = null
    if (undated || first != shape.anchor) {
        val next = scheduleAt(shape, first)
        schedule = next
        if (t.status == TaskStatus.TASK_STATUS_BACKLOG) status = TaskStatus.TASK_STATUS_TODO
        reminders = remindersFor(t, next, defaults)
    }
    return SeriesUpdate(
        schedule = schedule,
        status = status,
        reminders = reminders,
        rule = RuleWrite(rrule, mode),
        exdates = emptyList()
    )
}

enum class RepeatPreset { DAILY, WEEKLY, WEEKDAYS, MONTHLY, YEARLY, NONE }

data class RepeatPresetRule(val preset: RepeatPreset, val rrule: String)

private val WEEKDAYS =
    listOf(DayOfWeek.MONDAY, DayOfWeek.TUESDAY, DayOfWeek.WEDNESDAY, DayOfWeek.THURSDAY, DayOfWeek.FRIDAY)

/**
 * The palette presets for a task: each rule built from its start on its wall clock ([today], an ISO date, when
 * undated), every BY part written; "none" only when it repeats. Empty when the schedule cannot be read.
 */
fun repeatPresets(t: Task, today: String): List<RepeatPresetRule> {
    val current = scheduleOf(t)
    val anchor = if (current == Schedule.None) epochDayOfIso(today) else shapeOf(current)?.anchor
    if (anchor == null) return emptyList()
    val (_, month, day) = civilOfEpochDay(anchor)
    val out =
        mutableListOf(
            RepeatPresetRule(RepeatPreset.DAILY, formatRule(Rule(Freq.DAILY))),
            RepeatPresetRule(
                RepeatPreset.WEEKLY,
                formatRule(Rule(Freq.WEEKLY, byDay = listOf(DayOfWeek.of(weekdayOfEpochDay(anchor)))))
            ),
            RepeatPresetRule(RepeatPreset.WEEKDAYS, formatRule(Rule(Freq.WEEKLY, byDay = WEEKDAYS))),
            RepeatPresetRule(RepeatPreset.MONTHLY, formatRule(Rule(Freq.MONTHLY, monthDay = day))),
            RepeatPresetRule(RepeatPreset.YEARLY, formatRule(Rule(Freq.YEARLY, month = month, monthDay = day)))
        )
    if (t.rrule.isNotEmpty()) out.add(RepeatPresetRule(RepeatPreset.NONE, ""))
    return out
}
