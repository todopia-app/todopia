package com.todopia.model.schedule

import com.todopia.core.atWallTime
import com.todopia.core.localDay
import com.todopia.core.minuteOfDay
import com.todopia.core.toIso
import com.todopia.model.applying
import com.todopia.model.mutation.paths
import com.todopia.model.pbReminders
import com.todopia.model.reminder
import com.todopia.model.reminders.NO_DEFAULTS
import com.todopia.model.reminders.ReminderDefaults
import com.todopia.model.reminders.remindersOf
import java.time.Duration
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue
import todopia.sync.v1.Op
import todopia.sync.v1.RepeatMode
import todopia.sync.v1.ScheduleKind
import todopia.sync.v1.Task
import todopia.sync.v1.TaskStatus

// Port of web/src/lib/model/schedule.test.ts and schedule-panel's cases (the panel transitions it covers)
internal const val BERLIN = "Europe/Berlin"
internal const val NY = "America/New_York"
internal val berlin: ZoneId = ZoneId.of(BERLIN)
internal val ny: ZoneId = ZoneId.of(NY)

internal fun d(s: String): LocalDate = LocalDate.parse(s)

internal fun at(day: String, minute: Int, zone: ZoneId = berlin): Instant = atWallTime(d(day), minute, zone)

internal fun timed(day: String, from: Int, to: Int, endDay: String = day, tz: String = BERLIN): Schedule.Timed =
    Schedule.Timed(at(day, from, ZoneId.of(tz)), at(endDay, to, ZoneId.of(tz)), tz)

internal fun allDay(start: String, end: String = start): Schedule = Schedule.AllDay(start, end)

internal fun h(hh: Int, mm: Int = 0) = hh * 60 + mm

internal fun ctx(
    zone: ZoneId = berlin,
    now: Instant = at("2026-11-16", 14 * 60 + 20),
    defaultDurationMin: Int = 60,
    weekStart: Int = 1
) = ScheduleCtx(zone, now, defaultDurationMin, weekStart)

internal data class Wall2(val start: Pair<String, Int>, val end: Pair<String, Int>, val tz: String)

internal fun wall(i: Instant, zone: ZoneId = berlin) = localDay(i, zone).toIso() to minuteOfDay(i, zone)

internal fun timedWall(s: Schedule?, zone: ZoneId = berlin): Wall2 {
    val t = s as? Schedule.Timed ?: error("not timed: $s")
    return Wall2(wall(t.startAt, zone), wall(t.endAt, zone), t.tz)
}

internal fun task(
    id: String,
    status: TaskStatus = TaskStatus.TASK_STATUS_TODO,
    schedule: Schedule = Schedule.None
): Task = Task(id = id, status = status).withSchedule(schedule)

val SCHEDULE_FIELDS = listOf("schedule_kind", "start_date", "end_date", "start_at", "end_at", "tz")

class ScheduleReadTest {
    @Test
    fun readsEachKindFromTheTask() {
        assertEquals(Schedule.None, scheduleOf(Task(id = "a")))
        assertEquals(Schedule.None, scheduleOf(Task(id = "a", schedule_kind = ScheduleKind.SCHEDULE_KIND_NONE)))
        assertEquals(
            allDay("2026-11-16", "2026-11-18"),
            scheduleOf(task("a", schedule = allDay("2026-11-16", "2026-11-18")))
        )
        val s = timed("2026-11-16", h(10), h(11))
        assertEquals(s, scheduleOf(task("a", schedule = s)))
    }

    @Test
    fun comparesKindDatesInstantsAndZone() {
        assertTrue(sameSchedule(Schedule.None, Schedule.None))
        assertFalse(sameSchedule(Schedule.None, allDay("2026-11-16")))
        assertTrue(sameSchedule(allDay("2026-11-16"), allDay("2026-11-16")))
        assertFalse(sameSchedule(allDay("2026-11-16"), allDay("2026-11-16", "2026-11-17")))
        assertTrue(sameSchedule(timed("2026-11-16", h(10), h(11)), timed("2026-11-16", h(10), h(11))))
        assertFalse(sameSchedule(timed("2026-11-16", h(10), h(11)), timed("2026-11-16", h(10), h(12))))
        // The same instants in another zone are another schedule: the zone is part of what is stored.
        val b = timed("2026-11-16", h(10), h(11))
        assertFalse(sameSchedule(b, b.copy(tz = NY)))
    }
}

class ValidScheduleTest {
    @Test
    fun acceptsNoneAndASoundAllDayOrTimedSchedule() {
        assertTrue(validSchedule(Schedule.None))
        assertTrue(validSchedule(allDay("2026-11-16")))
        assertTrue(validSchedule(timed("2026-11-16", h(10), h(11))))
    }

    @Test
    fun allDayEndNotBeforeStartAtMost366DaysApart() {
        assertFalse(validSchedule(allDay("2026-11-17", "2026-11-16")))
        assertTrue(validSchedule(allDay("2026-01-01", "2027-01-02")))
        assertFalse(validSchedule(allDay("2026-01-01", "2027-01-03")))
        assertFalse(validSchedule(allDay("not-a-date", "2026-11-16")))
    }

    @Test
    fun timedEndAfterStartAtMost14DaysAZone() {
        assertFalse(validSchedule(timed("2026-11-16", h(10), h(10))))
        assertFalse(validSchedule(timed("2026-11-16", h(11), h(10))))
        assertTrue(validSchedule(timed("2026-11-16", h(10), h(10), "2026-11-30")))
        assertFalse(validSchedule(timed("2026-11-16", h(10), h(11), "2026-11-30")))
        assertFalse(validSchedule(timed("2026-11-16", h(10), h(11)).copy(tz = "")))
    }
}

class SchedulePanelTest {
    @Test
    fun allDayOffPutsTheFirstDayAtTheNextRoundHourWhenItIsTodayElseAt0900() {
        val today = setAllDay(allDay("2026-11-16"), false, ctx())
        assertEquals(Wall2("2026-11-16" to h(15), "2026-11-16" to h(16), BERLIN), timedWall(today))
        val later = setAllDay(allDay("2026-11-18", "2026-11-19"), false, ctx())
        assertEquals(Wall2("2026-11-18" to h(9), "2026-11-18" to h(10), BERLIN), timedWall(later))
        assertEquals(
            "2026-11-18" to h(10, 30),
            timedWall(setAllDay(allDay("2026-11-18"), false, ctx(defaultDurationMin = 90))).end
        )
    }

    @Test
    fun allDayOffLateInTheEveningStaysOnTheDay() {
        val late = ctx(now = at("2026-11-16", h(23, 30)))
        assertEquals("2026-11-16" to h(23), timedWall(setAllDay(allDay("2026-11-16"), false, late)).start)
    }

    @Test
    fun allDayOnTurnsATimedScheduleIntoTheLocalDatesItCovers() {
        assertEquals(
            allDay("2026-11-16", "2026-11-17"),
            setAllDay(timed("2026-11-16", h(23), h(1), "2026-11-17"), true, ctx())
        )
        assertEquals(allDay("2026-11-16"), setAllDay(timed("2026-11-16", h(10), h(11)), true, ctx()))
        // An end at midnight closes the day before: it does not cover the next one.
        assertEquals(allDay("2026-11-16"), setAllDay(timed("2026-11-16", h(10), 1440), true, ctx()))
    }

    @Test
    fun allDayOnOffThatAlreadyHoldChangeNothing() {
        val a = allDay("2026-11-16")
        val t = timed("2026-11-16", h(10), h(11))
        assertEquals(a, setAllDay(a, true, ctx()))
        assertEquals(t, setAllDay(t, false, ctx()))
    }

    @Test
    fun withNoDateAllDayOnIsTodayAndOffIsTodayAtTheNextRoundHour() {
        assertEquals(allDay("2026-11-16"), setAllDay(Schedule.None, true, ctx()))
        assertEquals("2026-11-16" to h(15), timedWall(setAllDay(Schedule.None, false, ctx())).start)
    }

    @Test
    fun pickDayKeepsTheTimeOfDayAndTheDuration() {
        val s = pickDay(timed("2026-11-16", h(10), h(11)), d("2026-11-18"), ctx())
        assertEquals(Wall2("2026-11-18" to h(10), "2026-11-18" to h(11), BERLIN), timedWall(s))
    }

    @Test
    fun pickDayOnAnAllDayOrEmptyScheduleIsThatSingleDay() {
        assertEquals(allDay("2026-11-18"), pickDay(allDay("2026-11-16", "2026-11-19"), d("2026-11-18"), ctx()))
        assertEquals(allDay("2026-11-18"), pickDay(Schedule.None, d("2026-11-18"), ctx()))
    }

    @Test
    fun pickDayIntoTheSpringForwardGapResolves() {
        val s = pickDay(timed("2026-11-16", h(2, 30), h(3, 30)), d("2026-03-29"), ctx())
        assertTrue(s is Schedule.Timed)
        assertTrue(validSchedule(s))
    }

    @Test
    fun setStartKeepsTheDuration() {
        val s = setStart(timed("2026-11-16", h(10), h(11, 30)), h(14), ctx())
        assertEquals(Wall2("2026-11-16" to h(14), "2026-11-16" to h(15, 30), BERLIN), timedWall(s))
        assertEquals(
            "2026-11-17" to h(0, 30),
            timedWall(setStart(timed("2026-11-16", h(10), h(11)), h(23, 30), ctx())).end
        )
    }

    @Test
    fun setEndMovesTheEndOnItsOwnDayBeforeOrAtTheStartIsRefused() {
        val s = timed("2026-11-16", h(10), h(11))
        assertEquals(Wall2("2026-11-16" to h(10), "2026-11-16" to h(12), BERLIN), timedWall(setEnd(s, h(12), ctx())))
        assertNull(setEnd(s, h(9), ctx()))
        assertNull(setEnd(s, h(10), ctx()))
        assertEquals("2026-11-17" to 0, timedWall(setEnd(s, 1440, ctx())).end)
        val range = timed("2026-11-16", h(10), h(11), "2026-11-18")
        assertEquals("2026-11-18" to h(9), timedWall(setEnd(range, h(9), ctx())).end)
        assertEquals("2026-11-16" to h(12), timedWall(setEnd(timed("2026-11-16", h(10), 1440), h(12), ctx())).end)
    }

    @Test
    fun setStartIgnoresAMinuteOutside0To1439() {
        val s = timed("2026-11-16", h(10), h(11))
        for (m in listOf(-1, 1440)) assertEquals(s, setStart(s, m, ctx()))
    }

    @Test
    fun setStartAndSetEndLeaveAnAllDayScheduleAlone() {
        val a = allDay("2026-11-16")
        assertEquals(a, setStart(a, h(10), ctx()))
        assertEquals(a, setEnd(a, h(10), ctx()))
    }

    @Test
    fun pickRangeOfATimedScheduleIsOneTaskFromTheFirstStartToTheLastEnd() {
        val s = pickRange(timed("2026-11-16", h(10), h(11)), d("2026-11-17"), d("2026-11-20"), ctx())
        assertEquals(Wall2("2026-11-17" to h(10), "2026-11-20" to h(11), BERLIN), timedWall(s))
        assertTrue(validSchedule(s))
        assertEquals(s, pickRange(timed("2026-11-16", h(10), h(11)), d("2026-11-20"), d("2026-11-17"), ctx()))
    }

    @Test
    fun pickRangeOfOneDayIsPickDay() {
        val night = timed("2026-11-16", h(23), h(1), "2026-11-17")
        assertEquals(pickDay(night, d("2026-11-18"), ctx()), pickRange(night, d("2026-11-18"), d("2026-11-18"), ctx()))
    }

    @Test
    fun pickRangeOfAnAllDayOrEmptyScheduleIsTheDates() {
        assertEquals(
            allDay("2026-11-17", "2026-11-19"),
            pickRange(allDay("2026-11-16"), d("2026-11-17"), d("2026-11-19"), ctx())
        )
        assertEquals(
            allDay("2026-11-17", "2026-11-19"),
            pickRange(Schedule.None, d("2026-11-17"), d("2026-11-19"), ctx())
        )
    }

    @Test
    fun rangeLimits() {
        assertFalse(
            validSchedule(pickRange(timed("2026-11-16", h(10), h(11)), d("2026-11-16"), d("2026-11-30"), ctx()))
        )
        assertTrue(validSchedule(pickRange(timed("2026-11-16", h(10), h(11)), d("2026-11-16"), d("2026-11-29"), ctx())))
        fun days(n: Long) = pickRange(allDay("2026-01-01"), d("2026-01-01"), d("2026-01-01").plusDays(n), ctx())
        assertTrue(validSchedule(days(366)))
        assertFalse(validSchedule(days(367)))
    }

    @Test
    fun editsATaskScheduledInAnotherZoneInTheDeviceZonesWallTimeAndWritesThatZone() {
        val inNy = timed("2026-11-16", h(10), h(11), "2026-11-16", NY) // 16:00-17:00 in Berlin
        val moved = pickDay(inNy, d("2026-11-18"), ctx())
        assertEquals(Wall2("2026-11-18" to h(16), "2026-11-18" to h(17), BERLIN), timedWall(moved))
        val t = task("a", schedule = inNy)
        assertEquals(BERLIN, setSchedule(t, moved)?.task?.tz)
        // Merely reading is not rewriting: nothing changes until an edit.
        assertNull(setSchedule(t, scheduleOf(t)))
    }

    @Test
    fun quickPresets() {
        val c = ctx()
        assertEquals(allDay("2026-11-16"), preset(SchedulePreset.TODAY, Schedule.None, c))
        assertEquals(allDay("2026-11-17"), preset(SchedulePreset.TOMORROW, Schedule.None, c))
        assertEquals(allDay("2026-11-23"), preset(SchedulePreset.NEXT_WEEK, Schedule.None, c))
        assertEquals(allDay("2026-11-22"), preset(SchedulePreset.NEXT_WEEK, Schedule.None, ctx(weekStart = 7)))
        assertEquals(allDay("2026-11-18"), preset(SchedulePreset.NEXT_WEEK, Schedule.None, ctx(weekStart = 3)))
        assertEquals(Schedule.None, preset(SchedulePreset.CLEAR, allDay("2026-11-16"), c))
        val s = preset(SchedulePreset.TOMORROW, timed("2026-11-16", h(10), h(11)), c)
        assertEquals(Wall2("2026-11-17" to h(10), "2026-11-17" to h(11), BERLIN), timedWall(s))
    }

    @Test
    fun presetsFollowTheDeviceZonesToday() {
        val c = ctx(now = at("2026-11-17", h(0, 30)))
        assertEquals(allDay("2026-11-17"), preset(SchedulePreset.TODAY, Schedule.None, c))
        val inNy = ctx(zone = ny, now = at("2026-11-17", h(0, 30)))
        assertEquals(allDay("2026-11-16"), preset(SchedulePreset.TODAY, Schedule.None, inNy))
    }
}

class SetScheduleTest {
    @Test
    fun isOneUpdateMaskingExactlyTheSixScheduleFields() {
        val m = assertNotNull(setSchedule(task("a"), allDay("2026-11-16", "2026-11-17")))
        assertEquals(Op.OP_UPDATE, m.op)
        assertEquals("a", m.id)
        assertEquals(SCHEDULE_FIELDS, m.paths)
        val t = assertNotNull(m.task)
        assertEquals(ScheduleKind.SCHEDULE_KIND_ALL_DAY, t.schedule_kind)
        assertEquals("2026-11-16", t.start_date)
        assertEquals("2026-11-17", t.end_date)
        assertEquals("", t.tz)
    }

    @Test
    fun clearsTheFieldsOfTheOtherKind() {
        val s = timed("2026-11-16", h(10), h(11))
        val a = task("a", schedule = allDay("2026-11-16"))
        val toTimed = a.applying(assertNotNull(setSchedule(a, s)))
        assertEquals(ScheduleKind.SCHEDULE_KIND_TIMED, toTimed.schedule_kind)
        assertEquals("", toTimed.start_date)
        assertEquals("", toTimed.end_date)
        assertEquals(BERLIN, toTimed.tz)
        assertEquals(s.startAt, toTimed.start_at)
        val toAllDay = toTimed.applying(assertNotNull(setSchedule(toTimed, allDay("2026-11-20"))))
        assertEquals(ScheduleKind.SCHEDULE_KIND_ALL_DAY, toAllDay.schedule_kind)
        assertEquals("2026-11-20", toAllDay.start_date)
        assertEquals("", toAllDay.tz)
        assertNull(toAllDay.start_at)
        assertNull(toAllDay.end_at)
        val cleared = toAllDay.applying(assertNotNull(setSchedule(toAllDay, Schedule.None)))
        assertEquals(ScheduleKind.SCHEDULE_KIND_NONE, cleared.schedule_kind)
        assertEquals("", cleared.start_date)
        assertEquals("", cleared.tz)
    }

    @Test
    fun anUnchangedScheduleIsNoMutation() {
        assertNull(setSchedule(task("a"), Schedule.None))
        val t = task("a", schedule = allDay("2026-11-16"))
        assertNull(setSchedule(t, allDay("2026-11-16")))
        assertNotNull(setSchedule(t, allDay("2026-11-17")))
    }

    @Test
    fun givesABacklogTaskADateAndStatusTodoClearingKeepsTheBacklog() {
        val backlog = task("a", TaskStatus.TASK_STATUS_BACKLOG)
        val m = assertNotNull(setSchedule(backlog, allDay("2026-11-16")))
        assertEquals(SCHEDULE_FIELDS + "status", m.paths)
        assertEquals(TaskStatus.TASK_STATUS_TODO, m.task?.status)
        val scheduled = task("b", TaskStatus.TASK_STATUS_BACKLOG, allDay("2026-11-16"))
        assertEquals(SCHEDULE_FIELDS, setSchedule(scheduled, Schedule.None)?.paths)
        assertEquals(SCHEDULE_FIELDS, setSchedule(task("c", TaskStatus.TASK_STATUS_DONE), allDay("2026-11-16"))?.paths)
    }

    private val series = Task(
        id = "r",
        status = TaskStatus.TASK_STATUS_TODO,
        rrule = "FREQ=WEEKLY;BYDAY=MO",
        exdates = listOf("2026-11-23")
    ).withSchedule(allDay("2026-11-16"))

    @Test
    fun clearingTheDateClearsTheRepeatInTheSameUpdateSoUndoRestoresIt() {
        val m = assertNotNull(setSchedule(series, Schedule.None))
        assertEquals(listOf("rrule", "repeat_mode", "exdates"), REPEAT_PATHS)
        assertEquals(SCHEDULE_FIELDS + REPEAT_PATHS, m.paths)
        val after = series.applying(m)
        assertEquals(ScheduleKind.SCHEDULE_KIND_NONE, after.schedule_kind)
        assertEquals("", after.rrule)
        assertEquals(emptyList(), after.exdates)
        assertEquals(RepeatMode.REPEAT_MODE_DUE, after.repeat_mode)
    }

    @Test
    fun aNewDateMovesTheSeriesStartAndKeepsTheRule() {
        val m = assertNotNull(setSchedule(series, allDay("2026-11-18")))
        assertEquals(SCHEDULE_FIELDS, m.paths)
        val after = series.applying(m)
        assertEquals("FREQ=WEEKLY;BYDAY=MO", after.rrule)
        assertEquals("2026-11-18", after.start_date)
    }

    @Test
    fun aPlainTasksClearMasksNoRepeatPath() {
        val plain = task("p", schedule = allDay("2026-11-16"))
        assertEquals(SCHEDULE_FIELDS, setSchedule(plain, Schedule.None)?.paths)
    }

    private val defaults = ReminderDefaults(timed = listOf(reminder("b15")), allDay = listOf(reminder("d1m540")))

    private fun dated(vararg codes: String) =
        task("a", schedule = allDay("2026-11-16")).copy(reminders = pbReminders(*codes))

    @Test
    fun aFirstDateAppliesTheKindsDefaultMaskingRemindersWithScheduleKind() {
        val m = assertNotNull(setSchedule(task("a"), timed("2026-11-16", h(10), h(11)), defaults))
        assertEquals(SCHEDULE_FIELDS + "reminders", m.paths)
        assertEquals(listOf(reminder("b15")), remindersOf(m.task!!.reminders))
        val b = assertNotNull(setSchedule(task("b", TaskStatus.TASK_STATUS_BACKLOG), allDay("2026-11-16"), defaults))
        assertEquals(SCHEDULE_FIELDS + "status" + "reminders", b.paths)
        assertEquals(listOf(reminder("d1m540")), remindersOf(b.task!!.reminders))
    }

    @Test
    fun withoutDefaultsAFirstDateWritesNoReminders() {
        assertEquals(SCHEDULE_FIELDS, setSchedule(task("a"), allDay("2026-11-16"))?.paths)
        assertEquals(SCHEDULE_FIELDS, setSchedule(task("a"), allDay("2026-11-16"), NO_DEFAULTS)?.paths)
    }

    @Test
    fun aDateClearOnATaskWithRemindersMasksRemindersEmpty() {
        val t = dated("d1m540")
        val m = assertNotNull(setSchedule(t, Schedule.None, defaults))
        assertEquals(SCHEDULE_FIELDS + "reminders", m.paths)
        val after = t.applying(m)
        assertEquals(ScheduleKind.SCHEDULE_KIND_NONE, after.schedule_kind)
        assertEquals(emptyList(), after.reminders)
        val r = Task(
            id = "r",
            rrule = "FREQ=DAILY",
            reminders = pbReminders("d0m540")
        ).withSchedule(allDay("2026-11-16"))
        assertEquals(SCHEDULE_FIELDS + REPEAT_PATHS + "reminders", setSchedule(r, Schedule.None)?.paths)
    }

    @Test
    fun aMoveKeepsTheRemindersAKindChangeConvertsThem() {
        val t = dated("d1m540")
        assertEquals(SCHEDULE_FIELDS, setSchedule(t, allDay("2026-11-20"), defaults)?.paths)
        val toTimed = assertNotNull(setSchedule(t, timed("2026-11-16", h(10), h(11)), defaults))
        assertEquals(SCHEDULE_FIELDS + "reminders", toTimed.paths)
        assertEquals(listOf(reminder("b15")), remindersOf(toTimed.task!!.reminders))
        assertEquals(
            listOf(reminder("b0")),
            remindersOf(setSchedule(t, timed("2026-11-16", h(10), h(11)))!!.task!!.reminders)
        )
        assertEquals(SCHEDULE_FIELDS, setSchedule(dated(), timed("2026-11-16", h(10), h(11)), defaults)?.paths)
    }
}

class DaysOfTest {
    private fun span(s: Schedule, zone: ZoneId = berlin) = daysOf(s, zone)?.let { it.from.toIso() to it.to.toIso() }

    @Test
    fun isTheInclusiveDaysOfAnAllDayScheduleNoneForNoDate() {
        assertNull(span(Schedule.None))
        assertEquals("2026-11-16" to "2026-11-16", span(allDay("2026-11-16")))
        assertEquals("2026-11-16" to "2026-11-18", span(allDay("2026-11-16", "2026-11-18")))
    }

    @Test
    fun isTheDaysATimedScheduleShowsOnTheZonesWallClockAnEndAtMidnightClosesTheDayBefore() {
        assertEquals("2026-11-16" to "2026-11-16", span(timed("2026-11-16", h(10), h(11))))
        assertEquals("2026-11-16" to "2026-11-16", span(timed("2026-11-16", h(22), h(24))))
        assertEquals("2026-11-16" to "2026-11-18", span(timed("2026-11-16", h(10), h(11), "2026-11-18")))
        assertEquals("2026-11-16" to "2026-11-16", span(timed("2026-11-16", h(23, 30), h(24)), ny))
    }
}

class ScheduleLabelTest {
    private fun label(s: Schedule, zone: ZoneId = berlin, today: String? = null) =
        scheduleLabel(s, zone, today?.let(::d))

    @Test
    fun noDateIsNull() {
        assertNull(label(Schedule.None))
    }

    @Test
    fun aDayARangeAndATimedDay() {
        val day = assertNotNull(label(allDay("2026-11-16")))
        assertEquals(LabelDay(d("2026-11-16"), DayName.DATE), day.from)
        assertFalse(day.isRange)
        assertNull(day.times)
        val range = assertNotNull(label(allDay("2026-11-16", "2026-11-18")))
        assertTrue(range.isRange)
        assertEquals(d("2026-11-18"), range.to.date)
        val timed = assertNotNull(label(timed("2026-11-16", h(10), h(11))))
        assertEquals(LabelTimes(h(10), h(11)), timed.times)
        assertFalse(timed.isRange)
    }

    @Test
    fun aMultiDayTimedScheduleKeepsEachEndsOwnTime() {
        val l = assertNotNull(label(timed("2026-11-30", h(22), h(8), "2026-12-01")))
        assertEquals(d("2026-11-30"), l.from.date)
        assertEquals(d("2026-12-01"), l.to.date)
        assertEquals(LabelTimes(h(22), h(8)), l.times)
    }

    @Test
    fun theEndOfTheDayIsMinute1440() {
        assertEquals(LabelTimes(h(22), 1440), label(timed("2026-11-16", h(22), h(24)))?.times)
    }

    @Test
    fun aTimedScheduleShowsOnTheGivenZonesWallClock() {
        assertEquals(LabelTimes(h(4), h(5)), label(timed("2026-11-16", h(10), h(11)), ny)?.times)
    }

    @Test
    fun withTodayNamesASingleDayNearItAndKeepsTheDatesOfARangeAndOfFartherDays() {
        fun near(s: Schedule) = label(s, today = "2026-11-17")
        assertEquals(DayName.YESTERDAY, near(allDay("2026-11-16"))?.from?.name)
        assertEquals(DayName.TODAY, near(allDay("2026-11-17"))?.from?.name)
        assertEquals(DayName.TOMORROW, near(allDay("2026-11-18"))?.from?.name)
        assertEquals(DayName.DATE, near(allDay("2026-11-19"))?.from?.name)
        assertEquals(DayName.DATE, near(allDay("2026-11-15"))?.from?.name)
        val range = assertNotNull(near(allDay("2026-11-17", "2026-11-18")))
        assertEquals(DayName.DATE, range.from.name)
        assertEquals(DayName.DATE, range.to.name)
        assertEquals(DayName.TODAY, near(timed("2026-11-17", h(10), h(11)))?.from?.name)
        val across = assertNotNull(near(timed("2026-11-17", h(22), h(2), "2026-11-18")))
        assertEquals(DayName.TODAY, across.from.name)
        assertEquals(DayName.TOMORROW, across.to.name)
    }
}

class ShiftScheduleTest {
    private fun shifted(s: Schedule, minutes: Int = 0, days: Int = 0, zone: ZoneId = berlin) =
        shiftSchedule(s, zone, minutes, days)?.let { timedWall(it, zone) }

    @Test
    fun hasNothingToMoveWithoutADate() {
        assertNull(shiftSchedule(Schedule.None, berlin, days = 1))
        assertNull(shiftSchedule(Schedule.None, berlin, minutes = 15))
    }

    @Test
    fun movesBothDatesOfAnAllDayScheduleByDaysAndRefusesMinutes() {
        assertEquals(
            allDay("2026-11-17", "2026-11-19"),
            shiftSchedule(allDay("2026-11-16", "2026-11-18"), berlin, days = 1)
        )
        assertEquals(allDay("2026-10-31"), shiftSchedule(allDay("2026-11-01"), berlin, days = -1))
        assertNull(shiftSchedule(allDay("2026-11-16"), berlin, minutes = 15))
    }

    @Test
    fun movesATimedScheduleByDaysKeepingItsWallTimesAcrossADstChange() {
        assertEquals(
            Wall2("2026-03-29" to h(10), "2026-03-29" to h(11), BERLIN),
            shifted(timed("2026-03-28", h(10), h(11)), days = 1)
        )
        assertEquals(
            Wall2("2026-10-25" to h(10), "2026-10-25" to h(11), BERLIN),
            shifted(timed("2026-10-24", h(10), h(11)), days = 1)
        )
        assertEquals(
            Wall2("2026-10-24" to h(10), "2026-10-24" to h(11), BERLIN),
            shifted(timed("2026-10-25", h(10), h(11)), days = -1)
        )
        assertEquals(
            Wall2("2026-03-08" to h(9), "2026-03-08" to h(10), NY),
            shifted(timed("2026-03-07", h(9), h(10), "2026-03-07", NY), days = 1, zone = ny)
        )
    }

    @Test
    fun movesAMultiDayTimedScheduleByDaysAndAnEndAtMidnightStaysMidnight() {
        assertEquals(
            Wall2("2026-11-17" to h(22), "2026-11-18" to h(8), BERLIN),
            shifted(timed("2026-11-16", h(22), h(8), "2026-11-17"), days = 1)
        )
        assertEquals(
            Wall2("2026-11-17" to h(22), "2026-11-18" to h(0), BERLIN),
            shifted(timed("2026-11-16", h(22), h(24)), days = 1)
        )
    }

    @Test
    fun writesTheDeviceZoneAsTz() {
        val r = shiftSchedule(timed("2026-11-16", h(10), h(11), "2026-11-16", NY), berlin, days = 1)
        assertEquals(BERLIN, (r as Schedule.Timed).tz)
    }

    @Test
    fun movesTheStartToTheNextGridLineInTheDirectionKeepingTheDuration() {
        assertEquals(
            "2026-11-16" to h(10, 15),
            shifted(timed("2026-11-16", h(10, 7), h(11, 7)), minutes = 15)?.start
        )
        assertEquals("2026-11-16" to h(11, 15), shifted(timed("2026-11-16", h(10, 7), h(11, 7)), minutes = 15)?.end)
        assertEquals("2026-11-16" to h(10), shifted(timed("2026-11-16", h(10, 7), h(11, 7)), minutes = -15)?.start)
        assertEquals("2026-11-16" to h(11), shifted(timed("2026-11-16", h(10, 7), h(11, 7)), minutes = -15)?.end)
        assertEquals("2026-11-16" to h(10, 15), shifted(timed("2026-11-16", h(10), h(11)), minutes = 15)?.start)
        assertEquals("2026-11-16" to h(9, 45), shifted(timed("2026-11-16", h(10), h(11)), minutes = -15)?.start)
        assertEquals("2026-11-16" to h(10, 45), shifted(timed("2026-11-16", h(10), h(11)), minutes = -15)?.end)
    }

    @Test
    fun movesTheEndByTheSameTimeAsTheStartAcrossADstChange() {
        // 25 Oct 2026: 02:50 CEST + 15 minutes of the grid is 03:00 CET, 70 real minutes later.
        val s = timed("2026-10-25", h(2, 50), h(5))
        val r = shiftSchedule(s, berlin, minutes = 15) as Schedule.Timed
        assertEquals("2026-10-25" to h(3), wall(r.startAt))
        assertEquals(Duration.ofMinutes(70), Duration.between(s.startAt, r.startAt))
        assertEquals(Duration.ofMinutes(70), Duration.between(s.endAt, r.endAt))
    }

    @Test
    fun neverMovesTheStartAgainstTheStepAcrossTheRepeatedHour() {
        fun cet(hh: Int, mm: Int) = at("2026-10-25", h(hh, mm)).plusSeconds(3600) // the second 02:xx
        fun run(start: Instant, minutes: Int): Duration {
            val r = shiftSchedule(Schedule.Timed(start, start.plusSeconds(3600), BERLIN), berlin, minutes = minutes)
            return Duration.between(start, (r as Schedule.Timed).startAt)
        }
        assertEquals(Duration.ofMinutes(5), run(cet(2, 10), 15)) // 02:10 CET -> 02:15 CET, not the earlier 02:15 CEST
        assertEquals(Duration.ofMinutes(-5), run(cet(2, 20), -15)) // 02:20 CET -> 02:15 CET
        assertEquals(Duration.ofMinutes(10), run(at("2026-10-25", h(2, 20)), 15)) // 02:20 CEST -> 02:30 CEST
    }

    @Test
    fun isNullWhenTheShiftedEndLandsOnTheNextDayAcrossTheRepeatedHour() {
        assertNull(shiftSchedule(timed("2026-10-25", h(2, 50), h(23, 50)), berlin, minutes = 15))
    }

    @Test
    fun isNullForNoMove() {
        val s = timed("2026-11-16", h(10), h(11))
        assertNull(shiftSchedule(s, berlin))
        assertNull(shiftSchedule(s, berlin, minutes = 0, days = 0))
        assertNull(shiftSchedule(allDay("2026-11-16"), berlin, days = 0))
    }

    @Test
    fun isNullForAOneDayTaskWhoseStartWouldMoveToTheNextDay() {
        assertNull(shiftSchedule(timed("2026-11-16", h(23, 45), h(24)), berlin, minutes = 15))
    }

    @Test
    fun staysInsideTheDayOfAScheduleThatIsInsideOne() {
        assertNull(shiftSchedule(timed("2026-11-16", h(23, 30), h(24)), berlin, minutes = 15))
        assertNull(shiftSchedule(timed("2026-11-16", h(0), h(1)), berlin, minutes = -15))
        val a = shifted(timed("2026-11-16", h(22, 45), h(23, 45)), minutes = 15)
        assertEquals("2026-11-16" to h(23), a?.start)
        assertEquals("2026-11-17" to h(0), a?.end)
        assertEquals("2026-11-16" to h(0), shifted(timed("2026-11-16", h(0, 15), h(1)), minutes = -15)?.start)
    }

    @Test
    fun movesAScheduleThatCrossesMidnightFreelyByTheSnappedStep() {
        val a = shifted(timed("2026-11-16", h(22, 7), h(1), "2026-11-17"), minutes = 15)
        assertEquals("2026-11-16" to h(22, 15), a?.start)
        assertEquals("2026-11-17" to h(1, 8), a?.end)
        val b = shifted(timed("2026-11-16", h(0), h(2), "2026-11-17"), minutes = -15)
        assertEquals("2026-11-15" to h(23, 45), b?.start)
        assertEquals("2026-11-17" to h(1, 45), b?.end)
    }

    @Test
    fun aMinuteAndADayTogetherMoveBoth() {
        val a = shifted(timed("2026-11-16", h(10), h(11)), minutes = 15, days = 1)
        assertEquals("2026-11-17" to h(10, 15), a?.start)
        assertEquals("2026-11-17" to h(11, 15), a?.end)
    }
}

class SlotScheduleTest {
    @Test
    fun isTheWallTimeOnThatDayForTheDurationInTheZone() {
        val s = slotSchedule(d("2026-11-16"), h(9), 60, berlin)
        assertEquals(Wall2("2026-11-16" to h(9), "2026-11-16" to h(10), BERLIN), timedWall(s))
        assertTrue(validSchedule(s))
    }

    @Test
    fun allowsAnEndAt2400() {
        val s = slotSchedule(d("2026-11-16"), h(23), 60, berlin)
        assertEquals("2026-11-17" to h(0), timedWall(s).end)
        assertTrue(validSchedule(s))
    }

    @Test
    fun readsTheMinuteOnADstDaysWallClock() {
        val w = timedWall(slotSchedule(d("2026-03-29"), h(9), 30, berlin))
        assertEquals("2026-03-29" to h(9), w.start)
        assertEquals("2026-03-29" to h(9, 30), w.end)
    }
}

class OffsetScheduleTest {
    private fun offset(s: Schedule, days: Int, minutes: Int, zone: ZoneId = berlin) =
        offsetSchedule(s, zone, days, minutes)?.let { timedWall(it, zone) }

    @Test
    fun movesATimedScheduleExactlyDaysAndMinutesNoSnapToTheGrid() {
        assertEquals(
            Wall2("2026-11-17" to h(10, 52), "2026-11-17" to h(11, 45), BERLIN),
            offset(timed("2026-11-16", h(10, 7), h(11)), 1, 45)
        )
        val b = offset(timed("2026-11-16", h(10, 7), h(11)), 0, -7)
        assertEquals("2026-11-16" to h(10), b?.start)
        assertEquals("2026-11-16" to h(10, 53), b?.end)
    }

    @Test
    fun keepsTheWallTimesAcrossTheDstChangesOfBerlin() {
        assertEquals("2026-03-29" to h(10), offset(timed("2026-03-28", h(10), h(11)), 1, 0)?.start)
        assertEquals("2026-03-29" to h(11), offset(timed("2026-03-28", h(10), h(11)), 1, 0)?.end)
        assertEquals("2026-10-25" to h(10), offset(timed("2026-10-24", h(10), h(11)), 1, 0)?.start)
        assertEquals("2026-10-24" to h(10), offset(timed("2026-10-25", h(10), h(11)), -1, 0)?.start)
        assertEquals("2026-10-24" to h(11), offset(timed("2026-10-25", h(10), h(11)), -1, 0)?.end)
    }

    @Test
    fun carriesMinutesOverMidnightAndAnEndAtMidnightStaysMidnight() {
        val a = offset(timed("2026-11-16", h(23), h(24)), 0, 60)
        assertEquals("2026-11-17" to 0, a?.start)
        assertEquals("2026-11-17" to h(1), a?.end)
        val b = offset(timed("2026-11-16", h(22), h(24)), 1, 0)
        assertEquals("2026-11-17" to h(22), b?.start)
        assertEquals("2026-11-18" to 0, b?.end)
    }

    @Test
    fun movesATimedScheduleAcrossDaysKeepingItsSpan() {
        val a = offset(timed("2026-11-16", h(22), h(2), "2026-11-17"), 2, 15)
        assertEquals("2026-11-18" to h(22, 15), a?.start)
        assertEquals("2026-11-19" to h(2, 15), a?.end)
    }

    @Test
    fun writesTheZoneAsTz() {
        val r = offsetSchedule(timed("2026-11-16", h(10), h(11), "2026-11-16", NY), berlin, 1, 0)
        assertEquals(BERLIN, (r as Schedule.Timed).tz)
    }

    @Test
    fun movesAnAllDayScheduleByDaysOnlyAndHasNothingToMoveWithoutADate() {
        assertEquals(
            allDay("2026-11-14", "2026-11-16"),
            offsetSchedule(allDay("2026-11-16", "2026-11-18"), berlin, -2, 30)
        )
        assertNull(offsetSchedule(Schedule.None, berlin, 1, 0))
    }
}
