package com.todopia.model.repeat

import com.todopia.core.atWallTime
import com.todopia.core.epochDayInt
import com.todopia.core.epochDayOfIso
import com.todopia.core.isoOfEpochDay
import com.todopia.core.localDay
import com.todopia.core.minuteOfDay
import com.todopia.model.allDay
import com.todopia.model.instant
import com.todopia.model.recurrence.parseRule
import com.todopia.model.schedule.Schedule
import com.todopia.model.schedule.scheduleOf
import com.todopia.model.timed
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
import todopia.sync.v1.RepeatMode as PbRepeatMode
import todopia.sync.v1.ScheduleKind
import todopia.sync.v1.Task
import todopia.sync.v1.TaskStatus

// Port of the series cases of web/src/lib/model/repeat.test.ts and server/internal/planner/series/series_test.go
class SeriesTest {
    private val berlin = ZoneId.of("Europe/Berlin")
    private val ny = ZoneId.of("America/New_York")
    private fun day(s: String) = requireNotNull(epochDayOfIso(s)) { s }
    private fun days(ns: List<Int>) = ns.map(::isoOfEpochDay)
    private val today = day("2026-11-16")
    private fun completion() = PbRepeatMode.REPEAT_MODE_COMPLETION

    /** A timed schedule's task: starting at [minute] of [iso] on the wall clock of [zone]. */
    private fun timedAt(
        rule: String,
        iso: String,
        minute: Int,
        durationMin: Long,
        zone: ZoneId = berlin,
        id: String = "t"
    ): Task {
        val start = atWallTime(LocalDate.parse(iso), minute, zone)
        return timed(rule, start.toString(), start.plusSeconds(durationMin * 60).toString(), zone.id, id = id)
    }

    private fun wall(i: Instant, zone: ZoneId) = localDay(i, zone).toString() to minuteOfDay(i, zone)

    @Test
    fun aSeriesNeedsALiveNotClosedScheduledTaskWithAValidRuleASubtaskIsOne() {
        val ok = "2026-11-16"
        assertNotNull(Series.of(allDay("FREQ=DAILY", ok)))
        assertNull(Series.of(allDay("", ok)), "plain")
        assertNull(Series.of(allDay("FREQ=DAILY", ok).copy(status = TaskStatus.TASK_STATUS_DONE)), "done")
        assertNull(Series.of(allDay("FREQ=DAILY", ok).copy(status = TaskStatus.TASK_STATUS_WONT_DO)), "won't do")
        assertNull(Series.of(allDay("FREQ=DAILY", ok).copy(deleted_at = instant("2026-01-01T00:00:00Z"))), "trashed")
        assertNotNull(Series.of(allDay("FREQ=DAILY", ok).copy(parent_task_id = "p")), "a subtask is one (ADR 0068)")
        assertNull(Series.of(Task(id = "u", status = TaskStatus.TASK_STATUS_TODO, rrule = "FREQ=DAILY")), "undated")
        assertNull(Series.of(allDay("FREQ=DAILY;INTERVAL=1", ok)), "unparseable")
        assertNull(Series.of(allDay("FREQ=WEEKLY;BYDAY=MO", ok, mode = completion())), "completion with BY parts")
        assertNull(Series.of(allDay("FREQ=DAILY", ok, end = "2026-11-15")), "end before start")
        // A row from before M5b (mode unspecified) reads as due.
        assertEquals(
            RepeatMode.DUE,
            Series.of(allDay("FREQ=DAILY", ok, mode = PbRepeatMode.REPEAT_MODE_UNSPECIFIED))?.mode
        )
    }

    @Test
    fun aTimedSeriesNeedsAKnownZoneAndAPositiveDuration() {
        val s = "2026-11-23T09:00:00Z"
        val e = "2026-11-23T10:00:00Z"
        for (tz in listOf("Mars/Olympus", "", "Local", "Europe/./Berlin", "Europe//Berlin")) {
            assertNull(Series.of(timed("FREQ=DAILY", s, e, tz)), "zone '$tz'")
        }
        assertNull(Series.of(timed("FREQ=DAILY", s, s, "UTC")), "empty")
        assertNotNull(Series.of(timed("FREQ=DAILY", s, e, "Europe/Berlin")))
    }

    @Test
    fun readsTheAnchorSpanExdatesAndLastOfAnAllDaySeries() {
        val s =
            assertNotNull(
                Series.of(
                    allDay(
                        "FREQ=WEEKLY;BYDAY=MO;COUNT=3",
                        "2026-11-16",
                        "2026-11-18",
                        exdates = listOf("2026-11-23", "junk")
                    )
                )
            )
        assertEquals(day("2026-11-16"), s.anchor)
        assertEquals(2, s.spanDays)
        assertNull(s.timed)
        assertEquals(setOf(day("2026-11-23")), s.exdates)
        assertEquals(day("2026-11-30"), s.last) // the current + 2 rule dates, the exdated one counting
        assertEquals(parseRule("FREQ=WEEKLY;BYDAY=MO;COUNT=3"), s.rule)
        assertEquals(day("2026-12-31"), Series.of(allDay("FREQ=DAILY;UNTIL=20261231", "2026-11-16"))?.last)
        assertNull(Series.of(allDay("FREQ=DAILY", "2026-11-16"))?.last)
    }

    @Test
    fun aTimedSeriesIsReadOnTheWallClockOfItsZone() {
        // 22:00 in New York on Monday 16 Nov is 04:00 on Tuesday in Berlin.
        val t = timedAt("FREQ=WEEKLY;BYDAY=MO", "2026-11-16", 22 * 60, 90, ny)
        val s = assertNotNull(Series.of(t))
        assertEquals(day("2026-11-16"), s.anchor)
        val shape = assertNotNull(s.timed)
        assertEquals(22 * 60, shape.startMinute)
        assertEquals(Duration.ofMinutes(90), shape.duration)
        assertEquals("America/New_York", shape.tz)
        assertEquals(0, s.spanDays)
        assertEquals("2026-11-16", currentOccurrence(t))
        // Ending at 00:30 the next day.
        assertEquals(1, Series.of(timedAt("FREQ=DAILY", "2026-11-16", 23 * 60, 90, ny))?.spanDays)
        // A timed task ending at midnight closes its day.
        assertEquals(0, Series.of(timedAt("FREQ=DAILY", "2026-11-16", 23 * 60, 60))?.spanDays)
        assertNull(currentOccurrence(allDay("", "2026-11-16")))
    }

    @Test
    fun theSeriesShapeOfAnAnchorFromTheServersTestOfShape() {
        val t =
            timed(
                "FREQ=WEEKLY;BYDAY=MO;COUNT=3",
                "2026-11-23T08:45:00Z",
                "2026-11-24T00:15:00Z",
                "Europe/Berlin",
                listOf("2026-11-30")
            )
        val s = assertNotNull(Series.of(t))
        assertEquals("Europe/Berlin", s.timed?.zone?.id)
        assertEquals(9 * 60 + 45, s.timed?.startMinute)
        assertEquals(Duration.ofHours(15).plusMinutes(30), s.timed?.duration)
        assertEquals(day("2026-11-23"), s.anchor)
        assertEquals(1, s.spanDays)
        assertEquals(setOf(day("2026-11-30")), s.exdates)
        assertEquals(day("2026-12-07"), s.last) // the anchor and two rule dates, the exdated one counting
        // An end at midnight closes the day before; an all-day span is end - start.
        val m = Series.of(timed("FREQ=DAILY", "2026-11-23T22:00:00Z", "2026-11-23T23:00:00Z", "Europe/Berlin"))
        assertEquals(0, m?.spanDays)
        assertEquals(day("2026-11-23"), m?.anchor)
        val a = assertNotNull(Series.of(allDay("FREQ=MONTHLY;UNTIL=20270131", "2026-11-23", "2026-11-25")))
        assertEquals(2, a.spanDays)
        assertNull(a.timed)
        assertEquals(day("2027-01-31"), a.last)
        // An empty mode reads as due; completion mode with COUNT=1 ends at the anchor, a larger COUNT at some completion.
        val unspecified =
            assertNotNull(Series.of(allDay("FREQ=DAILY", "2026-11-23", mode = PbRepeatMode.REPEAT_MODE_UNSPECIFIED)))
        assertEquals(RepeatMode.DUE, unspecified.mode)
        assertNull(unspecified.last)
        val one = assertNotNull(Series.of(allDay("FREQ=DAILY;COUNT=1", "2026-11-23", mode = completion())))
        assertEquals(one.anchor, one.last)
        assertNull(Series.of(allDay("FREQ=DAILY;COUNT=3", "2026-11-23", mode = completion()))?.last)
    }

    @Test
    fun theCurrentOccurrenceIsTheStartEvenOffTheRulesDays() {
        val t = allDay("FREQ=WEEKLY;BYDAY=MO,WE;UNTIL=20261209", "2026-11-17", exdates = listOf("2026-11-23"))
        assertEquals("2026-11-17", currentOccurrence(t))
        assertTrue(isOccurrence(t, "2026-11-17"))
    }

    @Test
    fun aRuleDateAfterTheStartNotAnExdateWithinUntilIsAnOccurrence() {
        val t = allDay("FREQ=WEEKLY;BYDAY=MO,WE;UNTIL=20261209", "2026-11-17", exdates = listOf("2026-11-23"))
        assertTrue(isOccurrence(t, "2026-11-18"))
        assertTrue(isOccurrence(t, "2026-11-25"))
        assertTrue(isOccurrence(t, "2026-12-09")) // UNTIL inclusive
        assertFalse(isOccurrence(t, "2026-11-23")) // exdate
        assertFalse(isOccurrence(t, "2026-11-19")) // off the rule
        assertFalse(isOccurrence(t, "2026-11-16")) // before the start
        assertFalse(isOccurrence(t, "2026-12-14")) // after UNTIL
        assertFalse(isOccurrence(t, "2026-02-31"))
        assertFalse(isOccurrence(t, ""))
    }

    @Test
    fun countEndsItAndCompletionModeHasOnlyTheCurrentOccurrence() {
        val c = allDay("FREQ=DAILY;COUNT=3", "2026-11-16")
        assertEquals(listOf(true, false), listOf(isOccurrence(c, "2026-11-18"), isOccurrence(c, "2026-11-19")))
        val m = allDay("FREQ=DAILY", "2026-11-16", mode = completion())
        assertEquals(listOf(true, false), listOf(isOccurrence(m, "2026-11-16"), isOccurrence(m, "2026-11-17")))
    }

    @Test
    fun theAnchorIsTheCurrentOccurrenceEvenWhenMovedOrExdatedAndAfterSkipsExdates() {
        val s =
            assertNotNull(
                Series.of(allDay("FREQ=WEEKLY;BYDAY=MO,WE;COUNT=5", "2026-11-23", exdates = listOf("2026-11-25")))
            )
        // Rule dates: 23 (anchor), 25 (exdated), 30, 2 Dec, 7 Dec = the 5th, the last.
        val expected =
            mapOf(
                "2026-11-23" to true,
                "2026-11-25" to false,
                "2026-11-30" to true,
                "2026-12-02" to true,
                "2026-12-07" to true,
                "2026-12-09" to false, // after Last
                "2026-11-24" to false, // no rule date
                "2026-11-16" to false // before the anchor
            )
        for ((d, want) in expected) assertEquals(want, s.isOccurrence(day(d)), d)
        assertEquals("2026-11-30", s.after(day("2026-11-23"))?.let(::isoOfEpochDay))
        assertNull(s.after(day("2026-12-07")))
        val moved =
            assertNotNull(Series.of(allDay("FREQ=WEEKLY;BYDAY=MO", "2026-11-24", exdates = listOf("2026-11-24"))))
        assertTrue(
            moved.isOccurrence(day("2026-11-24")) && !moved.isOccurrence(day("2026-11-23")) &&
                moved.isOccurrence(day("2026-11-30"))
        )
        val comp = assertNotNull(Series.of(allDay("FREQ=DAILY", "2026-11-23", mode = completion())))
        assertTrue(comp.isOccurrence(comp.anchor) && !comp.isOccurrence(comp.anchor + 1))
        assertNull(comp.after(comp.anchor))
    }

    @Test
    fun futureOccurrencesAreTheDatesAfterTheAnchorInTheWindowMinusExdatesUpToCountOrUntil() {
        val s =
            assertNotNull(Series.of(allDay("FREQ=WEEKLY;BYDAY=TU,TH", "2026-11-17", exdates = listOf("2026-11-19"))))
        assertEquals(
            listOf("2026-11-24", "2026-11-26"),
            days(s.futureOccurrences(day("2026-11-01"), day("2026-11-30")))
        )
        assertEquals(
            listOf("2026-11-26", "2026-12-01", "2026-12-03"),
            days(s.futureOccurrences(day("2026-11-26"), day("2026-12-03")))
        )
        assertEquals(emptyList(), s.futureOccurrences(day("2026-11-27"), day("2026-11-30")))
        val c = assertNotNull(Series.of(allDay("FREQ=DAILY;COUNT=4", "2026-11-16", exdates = listOf("2026-11-17"))))
        assertEquals(
            listOf("2026-11-18", "2026-11-19"),
            days(c.futureOccurrences(day("2026-11-16"), day("2026-12-31")))
        )
        val u = assertNotNull(Series.of(allDay("FREQ=DAILY;UNTIL=20261118", "2026-11-16")))
        assertEquals(
            listOf("2026-11-17", "2026-11-18"),
            days(u.futureOccurrences(day("2026-11-01"), day("2026-12-31")))
        )
    }

    @Test
    fun noFutureOccurrencesInCompletionMode() {
        val s = assertNotNull(Series.of(allDay("FREQ=DAILY", "2026-11-16", mode = completion())))
        assertEquals(emptyList(), s.futureOccurrences(day("2026-11-16"), day("2026-12-31")))
    }

    @Test
    fun anAllDayOccurrenceKeepsTheSpan() {
        val s = assertNotNull(Series.of(allDay("FREQ=WEEKLY;BYDAY=MO", "2026-11-16", "2026-11-17")))
        assertEquals(Schedule.AllDay("2026-11-30", "2026-12-01"), s.occurrenceSchedule(day("2026-11-30")))
    }

    @Test
    fun aTimedOccurrenceStartsAtTheWallTimeInTzAndLastsTheDurationShownFromAnotherZone() {
        val t = timedAt("FREQ=WEEKLY;BYDAY=MO", "2026-11-16", 22 * 60, 90, ny)
        val s = assertNotNull(Series.of(t))
        val o = s.occurrenceSchedule(day("2026-11-23")) as Schedule.Timed
        assertEquals("America/New_York", o.tz)
        assertEquals("2026-11-23" to 22 * 60, wall(o.startAt, ny))
        assertEquals("2026-11-24" to 4 * 60, wall(o.startAt, berlin))
        assertEquals(Duration.ofMinutes(90), Duration.between(o.startAt, o.endAt))
        // The current occurrence is the task's own schedule.
        assertEquals(scheduleOf(t), s.occurrenceSchedule(s.anchor))
    }

    @Test
    fun theSpringForwardGapMovesTheStartForwardTheFallBackOverlapTakesTheEarlierInstant() {
        val gap = assertNotNull(Series.of(timedAt("FREQ=WEEKLY;BYDAY=SU", "2027-03-21", 2 * 60 + 30, 60)))
        val g = gap.occurrenceSchedule(day("2027-03-28")) as Schedule.Timed
        assertEquals("2027-03-28" to 3 * 60 + 30, wall(g.startAt, berlin))
        assertEquals("2027-03-28" to 4 * 60 + 30, wall(g.endAt, berlin))
        val overlap = assertNotNull(Series.of(timedAt("FREQ=WEEKLY;BYDAY=SU", "2026-10-18", 2 * 60 + 30, 60)))
        val o = overlap.occurrenceSchedule(day("2026-10-25")) as Schedule.Timed
        assertEquals(instant("2026-10-25T00:30:00Z"), o.startAt) // 02:30 CEST, the first of the two
        assertEquals(instant("2026-10-25T01:30:00Z"), o.endAt) // an hour later: 02:30 CET
    }

    @Test
    fun aTimedOccurrenceDateOnAnotherClockIsItsStartInstantsDateThere() {
        // 09:00 in Tokyo on Tuesday 17 Nov is 19:00 on Monday 16 Nov in New York.
        val s =
            assertNotNull(Series.of(timedAt("FREQ=WEEKLY;BYDAY=TU", "2026-11-17", 9 * 60, 60, ZoneId.of("Asia/Tokyo"))))
        assertEquals("2026-11-16", isoOfEpochDay(s.occurrenceDayIn(day("2026-11-17"), ny)))
        assertEquals("2026-11-23", isoOfEpochDay(s.occurrenceDayIn(day("2026-11-24"), ny)))
        assertEquals("2026-11-24", isoOfEpochDay(s.occurrenceDayIn(day("2026-11-24"), ZoneId.of("Asia/Tokyo"))))
        val a = assertNotNull(Series.of(allDay("FREQ=DAILY", "2026-11-16")))
        assertEquals("2026-11-18", isoOfEpochDay(a.occurrenceDayIn(day("2026-11-18"), ny)))
    }

    @Test
    fun nextStartInDueModeIsTheNextOccurrenceSkippingExdatesWithinCount() {
        assertEquals(
            day("2026-11-30"),
            Series.of(allDay("FREQ=WEEKLY;BYDAY=MO", "2026-11-16", exdates = listOf("2026-11-23")))?.nextStart(today)
        )
        assertNull(Series.of(allDay("FREQ=DAILY;COUNT=1", "2026-11-16"))?.nextStart(today))
    }

    @Test
    fun nextStartInCompletionModeIsTodayPlusTheIntervalClampedAndCountOneAndUntilEndIt() {
        fun m(rrule: String) = assertNotNull(Series.of(allDay(rrule, "2027-01-31", mode = completion())))
        assertEquals("2027-02-28", isoOfEpochDay(assertNotNull(m("FREQ=MONTHLY").nextStart(day("2027-01-31")))))
        assertEquals(
            "2027-02-13",
            isoOfEpochDay(assertNotNull(m("FREQ=DAILY;INTERVAL=3").nextStart(day("2027-02-10"))))
        )
        assertNull(m("FREQ=MONTHLY;COUNT=1").nextStart(day("2027-01-31")))
        assertNull(m("FREQ=MONTHLY;UNTIL=20270227").nextStart(day("2027-01-31")))
        assertEquals(day("2027-02-28"), m("FREQ=MONTHLY;UNTIL=20270228").nextStart(day("2027-01-31")))
    }

    @Test
    fun todayIsTheDevicesDateForAnAllDaySeriesAndTheDateInTzForATimedOne() {
        val now = atWallTime(LocalDate.of(2026, 11, 17), 3 * 60, berlin) // 03:00 Tue in Berlin = 21:00 Mon in New York
        assertEquals("2026-11-17", isoOfEpochDay(seriesToday(allDay("FREQ=DAILY", "2026-11-16"), now, berlin)))
        assertEquals(
            "2026-11-16",
            isoOfEpochDay(seriesToday(timedAt("FREQ=DAILY", "2026-11-16", 9 * 60, 30, ny), now, berlin))
        )
        // A zone this device does not know: the device's date, no throw.
        val unknown = timedAt("FREQ=DAILY", "2026-11-16", 9 * 60, 30, ny).copy(tz = "Nowhere/Unknown")
        assertEquals("2026-11-17", isoOfEpochDay(seriesToday(unknown, now, berlin)))
    }

    @Test
    fun anAllDayTaskStaysAllDayWhenItsScheduleKindIsAllDay() {
        assertEquals(ScheduleKind.SCHEDULE_KIND_ALL_DAY, allDay("FREQ=DAILY", "2026-11-16").schedule_kind)
        assertEquals(LocalDate.of(2026, 11, 16).epochDayInt, day("2026-11-16"))
    }
}
