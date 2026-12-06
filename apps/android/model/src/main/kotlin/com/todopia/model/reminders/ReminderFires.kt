// Port of server/internal/planner/series/fire.go (FireAt, NextFire, MayKeepDue, Desired, occurrencesOf, fire) and
// wall.go (AtWall, in :core). The web never computes fire times (the server does, for Web Push); the device does it
// for its local alarms, with the server's semantics (ADR 0018, docs/specs/2026-11-17-m5c-reminders-design.md §4).
package com.todopia.model.reminders

import com.todopia.core.atWallTime
import com.todopia.core.epochDayOfIso
import com.todopia.core.localDateOfEpochDay
import com.todopia.core.wallClock
import com.todopia.core.zoneOf
import com.todopia.model.repeat.RepeatMode
import com.todopia.model.repeat.Series
import com.todopia.model.schedule.Schedule
import com.todopia.model.schedule.scheduleOf
import java.time.Duration
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import todopia.sync.v1.ScheduleKind
import todopia.sync.v1.Task
import todopia.sync.v1.TaskStatus

/** Where an occurrence starts: an all-day one's floating date, or a timed one's instants and its date on the series' wall clock. */
sealed interface OccurrenceStart {
    val day: LocalDate

    data class AllDay(override val day: LocalDate) : OccurrenceStart

    data class Timed(override val day: LocalDate, val at: Instant, val end: Instant) : OccurrenceStart
}

/**
 * One reminder's fire: the reminder's [reminderCode], the [occurrence] it reminds of (a plain task's start date), the
 * [start] of that occurrence and the instant [fireAt]. [dueSeries] is true for an occurrence of a due-mode series:
 * only then the notification names the occurrence (the server's payload `occ`), otherwise it names the task alone.
 */
data class Fire(
    val taskId: String,
    val reminderCode: String,
    val occurrence: LocalDate,
    val fireAt: Instant,
    val start: OccurrenceStart,
    val dueSeries: Boolean
)

object ReminderFires {
    /** A fire more than this late is not delivered (O9, A7). */
    val LATE_WINDOW: Duration = Duration.ofHours(1)

    private const val MINUTES_PER_DAY = 24 * 60

    /** What the fires of one task read, computed once per call: its series, or a plain task's own start. */
    private class Plan(val kind: ReminderKind, val series: Series?, val own: OccurrenceStart?)

    /**
     * The task's occurrences; null when it takes no fires: trashed, not to do (done, won't do, note, or the backlog,
     * which has no schedule) or without a readable schedule.
     */
    private fun planOf(t: Task): Plan? {
        val kind =
            when (t.schedule_kind) {
                ScheduleKind.SCHEDULE_KIND_TIMED -> ReminderKind.TIMED
                ScheduleKind.SCHEDULE_KIND_ALL_DAY -> ReminderKind.ALL_DAY
                else -> return null
            }
        if (t.deleted_at != null || t.status != TaskStatus.TASK_STATUS_TODO) return null
        Series.of(t)?.let { return Plan(kind, it, null) }
        return Plan(kind, null, ownStart(t) ?: return null)
    }

    /** A scheduled task's own start (a series' current occurrence); null without a schedule or with an unknown zone. */
    private fun ownStart(t: Task): OccurrenceStart? = when (val s = scheduleOf(t)) {
        Schedule.None -> null

        is Schedule.AllDay -> epochDayOfIso(s.start)?.let { OccurrenceStart.AllDay(localDateOfEpochDay(it)) }

        is Schedule.Timed -> {
            val zone = zoneOf(s.tz)
            if (zone ==
                null
            ) {
                null
            } else {
                OccurrenceStart.Timed(localDateOfEpochDay(wallClock(s.startAt, zone).day), s.startAt, s.endAt)
            }
        }
    }

    /** The start of the occurrence on [day]: the task's own for the anchor, a later one at the wall start minute in the zone. */
    private fun seriesStart(s: Series, day: Int): OccurrenceStart {
        if (day == s.anchor) return ownStart(s.task) ?: error("a series has a readable start")
        val timed = s.timed ?: return OccurrenceStart.AllDay(localDateOfEpochDay(day))
        val at = atWallTime(day, timed.startMinute, timed.zone)
        return OccurrenceStart.Timed(localDateOfEpochDay(day), at, at.plus(timed.duration))
    }

    /** The start of the occurrence on [day]; null when [day] is none. */
    private fun startOn(p: Plan, day: Int): OccurrenceStart? {
        val s = p.series ?: return p.own?.takeIf { it.day.toEpochDay().toInt() == day }
        return if (s.isOccurrence(day)) seriesStart(s, day) else null
    }

    private fun fits(p: Plan, r: Reminder) = r.kind == p.kind

    /**
     * r's instant for an occurrence starting at [st]: timed, the start minus before_min; all-day, the start date minus
     * days_before at minute on [userZone]'s wall clock (none without a zone: an all-day reminder needs the user's zone).
     */
    private fun fire(st: OccurrenceStart, r: Reminder, userZone: ZoneId?): Instant? = when {
        r is Reminder.Timed && st is OccurrenceStart.Timed -> st.at.minusSeconds(r.beforeMin * 60L)

        r is Reminder.AllDay && userZone != null -> atWallTime(
            st.day.minusDays(r.daysBefore.toLong()),
            r.minute,
            userZone
        )

        else -> null
    }

    private fun entry(t: Task, p: Plan, r: Reminder, day: Int, st: OccurrenceStart, at: Instant): Fire =
        Fire(t.id, r.code, localDateOfEpochDay(day), at, st, p.series?.mode == RepeatMode.DUE)

    /**
     * The fire instant of [reminder] for the occurrence on [occurrence] (a plain task's is its start date); null when
     * the task takes no fires, [occurrence] is none, the reminder is not of the schedule's kind, or an all-day
     * reminder has no [userZone].
     */
    fun fireAt(task: Task, occurrence: LocalDate, reminder: Reminder, userZone: ZoneId?): Instant? {
        val p = planOf(task) ?: return null
        if (!fits(p, reminder)) return null
        val st = startOn(p, occurrence.toEpochDay().toInt()) ?: return null
        return fire(st, reminder, userZone)
    }

    /**
     * The first (occurrence, fire) of [reminder] strictly after [after]; null when the task takes no fires, the
     * reminder does not fit it, or nothing is left. Only the next fire per (task, reminder code) matters.
     */
    fun nextFire(task: Task, reminder: Reminder, userZone: ZoneId?, after: Instant): Fire? {
        val p = planOf(task) ?: return null
        if (!fits(p, reminder)) return null
        return next(task, p, reminder, userZone, after)
    }

    private fun next(t: Task, p: Plan, r: Reminder, userZone: ZoneId?, after: Instant): Fire? {
        if (r is Reminder.AllDay && userZone == null) return null
        val s = p.series
        if (s == null) {
            val own = p.own ?: return null
            val f = fire(own, r, userZone)
            if (f == null || !f.isAfter(after)) return null
            return entry(t, p, r, own.day.toEpochDay().toInt(), own, f)
        }
        // A fire grows with its occurrence's date, so the first fire after `after` is found walking forward from any
        // occurrence whose fire is not later. The search starts at the occurrence on or after w - reach - 2, w the wall
        // day of `after`: safe but loose (an occurrence on a wall day before w already fires before w). The walk then
        // goes occurrence by occurrence (a reach longer than the period may land two or more periods ahead), up to the
        // series' last.
        val loc: ZoneId
        val reach: Int
        when (r) {
            is Reminder.Timed -> {
                loc = s.timed?.zone ?: return null
                reach = (r.beforeMin + MINUTES_PER_DAY - 1) / MINUTES_PER_DAY
            }

            is Reminder.AllDay -> {
                loc = userZone ?: return null
                reach = r.daysBefore
            }
        }
        val w = wallClock(after, loc).day
        var d = s.after(w - reach - 2)
        while (d != null) {
            val st = seriesStart(s, d)
            val f = fire(st, r, userZone)
            if (f != null && f.isAfter(after)) return entry(t, p, r, d, st, f)
            d = s.after(d)
        }
        return null
    }

    /** The next fire of every reminder of the task after [now], in the task's reminder order (the earliest is the one to arm). */
    fun next(task: Task, userZone: ZoneId?, now: Instant): List<Fire> = desired(task, userZone, now, emptyMap())

    /**
     * The queue rows the task wants at [now], one per reminder that has a fire, in the task's order. Keep-due: a row of
     * [existing] (by reminder code) that is already due (fireAt <= now) stays while its occurrence is still one and its
     * instant still matches, so editing a title at 09:59:59 never loses the 10:00 reminder; any other reminder gets
     * the next fire after [now]. Rows of reminders the task no longer has are not desired.
     */
    fun desired(task: Task, userZone: ZoneId?, now: Instant, existing: Map<String, Fire>): List<Fire> {
        // Most tasks have no reminder: answer before reading the schedule (the device asks for every task at start).
        if (task.reminders.isEmpty()) return emptyList()
        val p = planOf(task) ?: return emptyList()
        val out = ArrayList<Fire>()
        for (r in remindersOf(task.reminders)) {
            if (!fits(p, r)) continue
            val e = existing[r.code]
            if (e != null && !e.fireAt.isAfter(now)) {
                val day = e.occurrence.toEpochDay().toInt()
                val st = startOn(p, day)
                val f = st?.let { fire(it, r, userZone) }
                if (st != null && f != null && f == e.fireAt) {
                    out.add(entry(task, p, r, day, st, e.fireAt))
                    continue
                }
            }
            next(task, p, r, userZone, now)?.let(out::add)
        }
        return out
    }

    /**
     * Whether [desired] can depend on `existing`: true when at least one fitting reminder has its earliest possible
     * fire at or before [now] (so a due row already in the queue might still match). False guarantees
     * `desired(..., existing) == desired(..., emptyMap())`.
     */
    fun mayKeepDue(task: Task, userZone: ZoneId?, now: Instant): Boolean {
        if (task.reminders.isEmpty()) return false
        val p = planOf(task) ?: return false
        val earliest = p.series?.let { seriesStart(it, it.anchor) } ?: p.own ?: return false
        return remindersOf(task.reminders).any { r ->
            fits(p, r) && fire(earliest, r, userZone)?.let { !it.isAfter(now) } == true
        }
    }

    /** Whether a fire is too late to deliver at [now]: more than [LATE_WINDOW] after its instant. */
    fun isTooLate(fire: Fire, now: Instant): Boolean = now.isAfter(fire.fireAt.plus(LATE_WINDOW))

    /**
     * The reminder's next fire after [sent] was delivered (or skipped as too late): the next fire after
     * max(fireAt, now - 1 h), so a device that was off for hours does not replay every missed occurrence.
     */
    fun nextAfterSend(task: Task, reminder: Reminder, userZone: ZoneId?, sent: Fire, now: Instant): Fire? {
        val floor = now.minus(LATE_WINDOW)
        return nextFire(task, reminder, userZone, if (sent.fireAt.isAfter(floor)) sent.fireAt else floor)
    }
}
