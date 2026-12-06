@file:Suppress("ktlint:standard:max-line-length") // the Go case tables, one case per line

package com.todopia.model.reminders

import com.todopia.core.epochDayOfIso
import com.todopia.model.allDay
import com.todopia.model.instant
import com.todopia.model.pbReminders
import com.todopia.model.repeat.Series
import com.todopia.model.timed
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

// Port of server/internal/planner/series/fire_test.go (TestFireAt, TestNextFire, TestNextFireReachesPastThePeriod,
// TestDesired, TestNextFireAgreesWithAWalk, TestMayKeepDue), the semantics of docs/specs/2026-11-17-m5c-reminders-design.md §4
class ReminderFiresTest {
    private val berlin = ZoneId.of("Europe/Berlin")
    private val none: ZoneId? = null

    private fun before(m: Int) = Reminder.Timed(m)

    private fun onDay(days: Int, minute: Int) = Reminder.AllDay(days, minute)

    private fun date(s: String) = LocalDate.parse(s)

    private fun berlinTimed(
        rule: String,
        start: String,
        end: String,
        vararg exdates: String,
        tz: String = "Europe/Berlin"
    ) = timed(rule, start, end, tz, exdates.toList())

    private fun withReminders(t: Task, vararg r: Reminder): Task = t.copy(reminders = toPb(r.toList()))

    // ---- FireAt ----

    private class FireAtCase(
        val name: String,
        val t: Task,
        val day: String,
        val r: Reminder,
        val zone: ZoneId?,
        val want: String?
    )

    @Test
    fun fireAtTable() {
        val plain = berlinTimed("", "2026-11-23T09:00:00Z", "2026-11-23T10:00:00Z")
        val done = plain.copy(status = TaskStatus.TASK_STATUS_DONE)
        val trashed = plain.copy(deleted_at = Instant.EPOCH)
        val daily = berlinTimed("FREQ=DAILY", "2026-11-23T09:00:00Z", "2026-11-23T10:00:00Z", "2026-11-24")
        val cases =
            listOf(
                FireAtCase("timed 15 min before", plain, "2026-11-23", before(15), berlin, "2026-11-23T08:45:00Z"),
                FireAtCase("timed needs no zone", plain, "2026-11-23", before(0), none, "2026-11-23T09:00:00Z"),
                FireAtCase(
                    "all-day the day before at 09:00",
                    allDay("", "2026-11-23"),
                    "2026-11-23",
                    onDay(1, 540),
                    berlin,
                    "2026-11-22T08:00:00Z"
                ),
                FireAtCase(
                    "all-day in the spring gap moves forward",
                    allDay("", "2026-03-29"),
                    "2026-03-29",
                    onDay(0, 150),
                    berlin,
                    "2026-03-29T01:30:00Z"
                ),
                FireAtCase(
                    "timed in the fall overlap takes the earlier",
                    berlinTimed("FREQ=DAILY", "2026-10-24T00:30:00Z", "2026-10-24T01:00:00Z"),
                    "2026-10-25",
                    before(0),
                    berlin,
                    "2026-10-25T00:30:00Z"
                ),
                FireAtCase(
                    "all-day in the fall overlap takes the earlier",
                    allDay("", "2026-10-25"),
                    "2026-10-25",
                    onDay(0, 150),
                    berlin,
                    "2026-10-25T00:30:00Z"
                ),
                FireAtCase("all-day without a zone", allDay("", "2026-11-23"), "2026-11-23", onDay(0, 540), none, null),
                FireAtCase(
                    "timed reminder on an all-day task",
                    allDay("", "2026-11-23"),
                    "2026-11-23",
                    before(15),
                    berlin,
                    null
                ),
                FireAtCase("all-day reminder on a timed task", plain, "2026-11-23", onDay(0, 540), berlin, null),
                FireAtCase("a plain task's other day", plain, "2026-11-24", before(15), berlin, null),
                FireAtCase("done", done, "2026-11-23", before(15), berlin, null),
                FireAtCase("trashed", trashed, "2026-11-23", before(15), berlin, null),
                FireAtCase("a series' anchor", daily, "2026-11-23", before(15), berlin, "2026-11-23T08:45:00Z"),
                FireAtCase(
                    "a series' later occurrence",
                    daily,
                    "2026-11-25",
                    before(15),
                    berlin,
                    "2026-11-25T08:45:00Z"
                ),
                FireAtCase("a series' exdate", daily, "2026-11-24", before(15), berlin, null),
                FireAtCase("before a series' anchor", daily, "2026-11-22", before(15), berlin, null)
            )
        for (c in cases) {
            assertEquals(c.want?.let(::instant), ReminderFires.fireAt(c.t, date(c.day), c.r, c.zone), c.name)
        }
    }

    // ---- NextFire ----

    private class NextCase(
        val name: String,
        val t: Task,
        val r: Reminder,
        val zone: ZoneId?,
        val after: String,
        val occ: String?,
        val fire: String?
    )

    @Test
    fun nextFireTable() {
        val plain = berlinTimed("", "2026-11-23T09:00:00Z", "2026-11-23T10:00:00Z")
        val weekly = berlinTimed("FREQ=WEEKLY;COUNT=4", "2026-11-23T09:00:00Z", "2026-11-23T10:00:00Z", "2026-11-30")
        val completion =
            berlinTimed(
                "FREQ=DAILY",
                "2026-11-23T09:00:00Z",
                "2026-11-23T10:00:00Z"
            ).copy(repeat_mode = PbRepeatMode.REPEAT_MODE_COMPLETION)
        val overdue = berlinTimed("FREQ=DAILY", "2026-11-20T09:00:00Z", "2026-11-20T10:00:00Z")
        val twice = berlinTimed("FREQ=DAILY;COUNT=2", "2026-11-23T09:00:00Z", "2026-11-23T10:00:00Z")
        val yearly = allDay("FREQ=YEARLY", "2027-01-10")
        val done = berlinTimed(
            "FREQ=DAILY",
            "2026-11-23T09:00:00Z",
            "2026-11-23T10:00:00Z"
        ).copy(status = TaskStatus.TASK_STATUS_DONE)
        val trashed = berlinTimed(
            "FREQ=DAILY",
            "2026-11-23T09:00:00Z",
            "2026-11-23T10:00:00Z"
        ).copy(deleted_at = Instant.EPOCH)
        val unscheduled = Task(status = TaskStatus.TASK_STATUS_TODO, schedule_kind = ScheduleKind.SCHEDULE_KIND_NONE)
        val cases =
            listOf(
                NextCase(
                    "plain, before its fire",
                    plain,
                    before(15),
                    berlin,
                    "2026-11-23T08:00:00Z",
                    "2026-11-23",
                    "2026-11-23T08:45:00Z"
                ),
                NextCase("plain, at its fire", plain, before(15), berlin, "2026-11-23T08:45:00Z", null, null),
                NextCase("plain, after its fire", plain, before(15), berlin, "2026-11-23T08:50:00Z", null, null),
                NextCase(
                    "multi-day all-day reminds of its start",
                    allDay("", "2026-11-23", "2026-11-25"),
                    onDay(0, 540),
                    berlin,
                    "2026-11-20T00:00:00Z",
                    "2026-11-23",
                    "2026-11-23T08:00:00Z"
                ),
                NextCase(
                    "multi-day all-day, start passed",
                    allDay("", "2026-11-23", "2026-11-25"),
                    onDay(0, 540),
                    berlin,
                    "2026-11-23T08:00:00Z",
                    null,
                    null
                ),
                NextCase(
                    "all-day without a zone",
                    allDay("", "2026-11-23"),
                    onDay(0, 540),
                    none,
                    "2026-11-20T00:00:00Z",
                    null,
                    null
                ),
                NextCase(
                    "all-day series without a zone",
                    yearly,
                    onDay(0, 540),
                    none,
                    "2026-11-20T00:00:00Z",
                    null,
                    null
                ),
                NextCase(
                    "weekly: the anchor",
                    weekly,
                    before(15),
                    berlin,
                    "2026-11-23T08:00:00Z",
                    "2026-11-23",
                    "2026-11-23T08:45:00Z"
                ),
                NextCase(
                    "weekly: past the exdate",
                    weekly,
                    before(15),
                    berlin,
                    "2026-11-23T08:45:00Z",
                    "2026-12-07",
                    "2026-12-07T08:45:00Z"
                ),
                NextCase(
                    "weekly: the last by COUNT",
                    weekly,
                    before(15),
                    berlin,
                    "2026-12-07T08:45:00Z",
                    "2026-12-14",
                    "2026-12-14T08:45:00Z"
                ),
                NextCase("weekly: after COUNT", weekly, before(15), berlin, "2026-12-14T08:45:00Z", null, null),
                NextCase(
                    "completion: the anchor",
                    completion,
                    before(15),
                    berlin,
                    "2026-11-23T08:00:00Z",
                    "2026-11-23",
                    "2026-11-23T08:45:00Z"
                ),
                NextCase(
                    "completion: the anchor only",
                    completion,
                    before(15),
                    berlin,
                    "2026-11-23T08:45:00Z",
                    null,
                    null
                ),
                NextCase(
                    "overdue current occurrence",
                    overdue,
                    before(15),
                    berlin,
                    "2026-11-23T12:00:00Z",
                    "2026-11-24",
                    "2026-11-24T08:45:00Z"
                ),
                NextCase(
                    "28 days before across a year end",
                    yearly,
                    onDay(28, 540),
                    berlin,
                    "2026-12-01T00:00:00Z",
                    "2027-01-10",
                    "2026-12-13T08:00:00Z"
                ),
                NextCase(
                    "28 days before, the next year",
                    yearly,
                    onDay(28, 540),
                    berlin,
                    "2026-12-13T08:00:00Z",
                    "2028-01-10",
                    "2027-12-13T08:00:00Z"
                ),
                NextCase(
                    "COUNT=2: the last",
                    twice,
                    before(15),
                    berlin,
                    "2026-11-24T08:44:00Z",
                    "2026-11-24",
                    "2026-11-24T08:45:00Z"
                ),
                NextCase("COUNT=2: after the last", twice, before(15), berlin, "2026-11-24T08:45:00Z", null, null),
                NextCase("done", done, before(15), berlin, "2026-11-01T00:00:00Z", null, null),
                NextCase("trashed", trashed, before(15), berlin, "2026-11-01T00:00:00Z", null, null),
                NextCase("unscheduled", unscheduled, before(15), berlin, "2026-11-01T00:00:00Z", null, null),
                NextCase("the other kind", plain, onDay(0, 540), berlin, "2026-11-01T00:00:00Z", null, null)
            )
        for (c in cases) {
            val e = ReminderFires.nextFire(c.t, c.r, c.zone, instant(c.after))
            if (c.occ == null) {
                assertNull(e, "${c.name}: got $e, want none")
            } else {
                assertNotNull(e, c.name)
                assertEquals(c.r.code, e.reminderCode, c.name)
                assertEquals(date(c.occ), e.occurrence, c.name)
                assertEquals(instant(requireNotNull(c.fire)), e.fireAt, c.name)
            }
        }
    }

    @Test
    fun aFireCarriesTheOccurrencesStartAndWhetherItBelongsToADueSeries() {
        val daily = berlinTimed("FREQ=DAILY", "2026-11-23T09:00:00Z", "2026-11-23T10:00:00Z")
        val f =
            assertNotNull(
                ReminderFires.nextFire(daily.copy(id = "x"), before(15), berlin, instant("2026-11-23T09:00:00Z"))
            )
        assertEquals("x", f.taskId)
        assertEquals(
            OccurrenceStart.Timed(date("2026-11-24"), instant("2026-11-24T09:00:00Z"), instant("2026-11-24T10:00:00Z")),
            f.start
        )
        assertTrue(f.dueSeries)
        val plain =
            assertNotNull(
                ReminderFires.nextFire(
                    berlinTimed("", "2026-11-23T09:00:00Z", "2026-11-23T10:00:00Z"),
                    before(15),
                    berlin,
                    Instant.EPOCH
                )
            )
        assertFalse(plain.dueSeries)
        val comp = daily.copy(repeat_mode = PbRepeatMode.REPEAT_MODE_COMPLETION)
        assertFalse(assertNotNull(ReminderFires.nextFire(comp, before(15), berlin, Instant.EPOCH)).dueSeries)
        val allDayFire =
            assertNotNull(ReminderFires.nextFire(allDay("", "2026-11-23"), onDay(0, 540), berlin, Instant.EPOCH))
        assertEquals(OccurrenceStart.AllDay(date("2026-11-23")), allDayFire.start)
    }

    // ---- a reach longer than the period: every fire comes, in order, none skipped ----

    private fun steps(t: Task, r: Reminder, after: Instant, n: Int): List<Fire> {
        var cur = after
        return List(n) {
            val e = assertNotNull(ReminderFires.nextFire(t, r, berlin, cur), "no fire after $cur")
            assertTrue(e.fireAt.isAfter(cur), "fire ${e.fireAt} not after $cur")
            cur = e.fireAt
            e
        }
    }

    @Test
    fun dailyTwoDaysBefore() {
        val t = berlinTimed("FREQ=DAILY", "2026-11-17T09:00:00Z", "2026-11-17T09:30:00Z")
        val got = steps(t, before(2880), instant("2026-11-17T09:00:00Z"), 20)
        got.forEachIndexed { i, e ->
            assertEquals(date("2026-11-20").plusDays(i.toLong()), e.occurrence, "step $i")
            assertEquals(instant("2026-11-18T09:00:00Z").plusSeconds(86_400L * i), e.fireAt, "step $i")
        }
    }

    @Test
    fun weeklyAllDay28DaysBefore() {
        val t = allDay("FREQ=WEEKLY", "2026-11-17")
        val got = steps(t, onDay(28, 540), instant("2026-11-17T07:00:00Z"), 6)
        got.forEachIndexed { i, e ->
            assertEquals(date("2026-12-15").plusDays(7L * i), e.occurrence, "step $i") // four occurrences ahead of the anchor
            assertEquals(instant("2026-11-17T08:00:00Z").plusSeconds(7 * 86_400L * i), e.fireAt, "step $i")
        }
    }

    @Test
    fun timedDailyAcrossTheSpringGap() {
        val t = berlinTimed("FREQ=DAILY", "2026-03-27T01:30:00Z", "2026-03-27T02:00:00Z")
        val got = steps(t, before(0), instant("2026-03-27T01:00:00Z"), 5)
        val wall = listOf("02:30", "02:30", "03:30", "02:30", "02:30")
        got.forEachIndexed { i, e ->
            assertEquals(date("2026-03-27").plusDays(i.toLong()), e.occurrence, "step $i")
            assertEquals(wall[i], e.fireAt.atZone(berlin).toLocalTime().toString(), "step $i")
        }
    }

    // ---- Desired ----

    private val now = instant("2026-11-23T08:50:00Z")

    private fun fire(code: String, occ: String, at: String) =
        Fire("t", code, date(occ), instant(at), OccurrenceStart.AllDay(date(occ)), false)

    /** The (code, occurrence, instant) of each desired row. */
    private fun rows(fires: List<Fire>) =
        fires.map { Triple(it.reminderCode, it.occurrence.toString(), it.fireAt.toString()) }

    @Test
    fun keepDueAcrossATitleChange() {
        val tk =
            withReminders(
                berlinTimed("", "2026-11-23T09:00:00Z", "2026-11-23T10:00:00Z").copy(title = "renamed"),
                before(15)
            )
        val row = fire("b15", "2026-11-23", "2026-11-23T08:45:00Z")
        assertEquals(
            listOf(Triple("b15", "2026-11-23", "2026-11-23T08:45:00Z")),
            rows(ReminderFires.desired(tk, berlin, now, mapOf("b15" to row)))
        )
    }

    @Test
    fun aDueRowIsReplacedAfterAMove() {
        val tk = withReminders(berlinTimed("", "2026-11-23T10:00:00Z", "2026-11-23T11:00:00Z"), before(15))
        val row = fire("b15", "2026-11-23", "2026-11-23T08:45:00Z")
        assertEquals(
            listOf(Triple("b15", "2026-11-23", "2026-11-23T09:45:00Z")),
            rows(ReminderFires.desired(tk, berlin, now, mapOf("b15" to row)))
        )
    }

    @Test
    fun aRowNotYetDueIsRecomputed() {
        val tk = withReminders(berlinTimed("", "2026-11-23T10:00:00Z", "2026-11-23T11:00:00Z"), before(15))
        val row = fire("b15", "2026-11-23", "2026-11-23T09:00:00Z")
        assertEquals(
            listOf(Triple("b15", "2026-11-23", "2026-11-23T09:45:00Z")),
            rows(ReminderFires.desired(tk, berlin, now, mapOf("b15" to row)))
        )
    }

    @Test
    fun aRowIsDroppedWhenItsOccurrenceWasExdated() {
        val later = instant("2026-11-23T09:05:00Z")
        val row = fire("b1440", "2026-11-24", "2026-11-23T09:00:00Z")
        val kept =
            withReminders(berlinTimed("FREQ=DAILY", "2026-11-23T09:00:00Z", "2026-11-23T10:00:00Z"), before(1440))
        assertEquals(
            listOf(Triple("b1440", "2026-11-24", "2026-11-23T09:00:00Z")),
            rows(ReminderFires.desired(kept, berlin, later, mapOf("b1440" to row)))
        )
        val skipped =
            withReminders(
                berlinTimed("FREQ=DAILY", "2026-11-23T09:00:00Z", "2026-11-23T10:00:00Z", "2026-11-24"),
                before(1440)
            )
        assertEquals(
            listOf(Triple("b1440", "2026-11-25", "2026-11-24T09:00:00Z")),
            rows(ReminderFires.desired(skipped, berlin, later, mapOf("b1440" to row)))
        )
    }

    @Test
    fun aRowIsDroppedWhenTheTaskCompleted() {
        val tk = withReminders(
            berlinTimed("", "2026-11-23T09:00:00Z", "2026-11-23T10:00:00Z"),
            before(15)
        ).copy(status = TaskStatus.TASK_STATUS_DONE)
        val row = fire("b15", "2026-11-23", "2026-11-23T08:45:00Z")
        assertEquals(emptyList(), ReminderFires.desired(tk, berlin, now, mapOf("b15" to row)))
    }

    @Test
    fun aScheduledTaskWithoutRemindersWantsNoRow() {
        val tk = berlinTimed("", "2026-11-23T09:00:00Z", "2026-11-23T10:00:00Z")
        assertEquals(emptyList(), ReminderFires.next(tk, berlin, now))
        assertEquals(emptyList(), ReminderFires.desired(tk, berlin, now, emptyMap()))
    }

    @Test
    fun aSeriesCompletedOccurrenceMovesToTheNext() {
        // The series advanced from 2026-11-23 to 2026-11-24: the old row's occurrence is gone.
        val tk = withReminders(berlinTimed("FREQ=DAILY", "2026-11-24T09:00:00Z", "2026-11-24T10:00:00Z"), before(15))
        val row = fire("b15", "2026-11-23", "2026-11-23T08:45:00Z")
        assertEquals(
            listOf(Triple("b15", "2026-11-24", "2026-11-24T08:45:00Z")),
            rows(ReminderFires.desired(tk, berlin, now, mapOf("b15" to row)))
        )
    }

    @Test
    fun aReminderTheTaskNoLongerHasIsNotDesiredAndTheOrderIsTheTasks() {
        val tk = withReminders(berlinTimed("", "2026-11-23T10:00:00Z", "2026-11-23T11:00:00Z"), before(30), before(15))
        val old = fire("b60", "2026-11-23", "2026-11-23T08:00:00Z")
        assertEquals(
            listOf(
                Triple("b30", "2026-11-23", "2026-11-23T09:30:00Z"),
                Triple("b15", "2026-11-23", "2026-11-23T09:45:00Z")
            ),
            rows(ReminderFires.desired(tk, berlin, now, mapOf("b60" to old)))
        )
    }

    @Test
    fun aPassedFireNeverFiresAPlainTaskASeriesGetsTheNextOccurrence() {
        val tk = withReminders(berlinTimed("", "2026-11-23T09:00:00Z", "2026-11-23T10:00:00Z"), before(15)) // 10 minutes before the start
        assertEquals(emptyList(), ReminderFires.desired(tk, berlin, now, emptyMap()))
        val series = tk.copy(rrule = "FREQ=DAILY")
        assertEquals(
            listOf(Triple("b15", "2026-11-24", "2026-11-24T08:45:00Z")),
            rows(ReminderFires.desired(series, berlin, now, emptyMap()))
        )
    }

    @Test
    fun anAllDayTaskWithoutAZoneHasNoFires() {
        val tk = withReminders(allDay("", "2026-11-24"), onDay(0, 540))
        assertEquals(emptyList(), ReminderFires.desired(tk, none, now, emptyMap()))
    }

    @Test
    fun nextIsOneFirePerReminderInTheTasksOrderTheEarliestIsTheOneToArm() {
        val tk =
            withReminders(
                berlinTimed("", "2026-11-23T10:00:00Z", "2026-11-23T11:00:00Z"),
                before(30),
                before(15),
                before(0)
            )
        val fires = ReminderFires.next(tk, berlin, now)
        assertEquals(listOf("b30", "b15", "b0"), fires.map { it.reminderCode })
        assertEquals("b30", fires.minBy { it.fireAt }.reminderCode)
        assertEquals(emptyList(), ReminderFires.next(Task(id = "p", reminders = pbReminders("b5")), berlin, now))
    }

    // ---- the 1-hour-late rules ----

    @Test
    fun aFireMoreThanAnHourLateIsNotDeliveredAndAfterASendTheNextIsComputedAfterMaxOfFireAtAndNowMinusAnHour() {
        val tk = withReminders(berlinTimed("FREQ=DAILY", "2026-11-23T09:00:00Z", "2026-11-23T10:00:00Z"), before(0))
        val first = fire("b0", "2026-11-23", "2026-11-23T09:00:00Z")
        assertFalse(ReminderFires.isTooLate(first, instant("2026-11-23T10:00:00Z")))
        assertTrue(ReminderFires.isTooLate(first, instant("2026-11-23T10:00:01Z")))
        // On time: the next after the sent fire.
        val onTime =
            assertNotNull(ReminderFires.nextAfterSend(tk, before(0), berlin, first, instant("2026-11-23T09:00:05Z")))
        assertEquals(date("2026-11-24"), onTime.occurrence)
        // A device off for three days: the next after now - 1 h, not the missed days one by one.
        val off =
            assertNotNull(ReminderFires.nextAfterSend(tk, before(0), berlin, first, instant("2026-11-26T12:00:00Z")))
        assertEquals(instant("2026-11-27T09:00:00Z"), off.fireAt)
        // Within the hour after a late wake: the sent fire's own occurrence is still the floor.
        val late =
            assertNotNull(ReminderFires.nextAfterSend(tk, before(0), berlin, first, instant("2026-11-23T09:50:00Z")))
        assertEquals(date("2026-11-24"), late.occurrence)
    }

    // ---- NextFire's search start against a walk from the anchor ----

    @Test
    fun nextFireAgreesWithAWalkFromTheAnchor() {
        val tasks =
            listOf(
                berlinTimed("FREQ=DAILY", "2026-01-05T01:30:00Z", "2026-01-05T02:00:00Z", "2026-03-29", "2026-06-01"),
                berlinTimed("FREQ=WEEKLY;BYDAY=MO,WE,FR", "2026-01-05T22:15:00Z", "2026-01-05T23:45:00Z"),
                berlinTimed(
                    "FREQ=MONTHLY;BYMONTHDAY=-1;COUNT=9",
                    "2026-01-31T08:00:00Z",
                    "2026-01-31T09:00:00Z",
                    tz = "America/New_York"
                ),
                allDay("FREQ=WEEKLY;INTERVAL=2", "2026-01-06", "2026-01-08", listOf("2026-02-03")),
                allDay("FREQ=MONTHLY;BYDAY=-1FR", "2026-01-30"),
                allDay("FREQ=YEARLY", "2026-02-10")
            )
        val timedR = listOf(0, 15, 1439, 1440, 2880, 10080, 40320).map(::before)
        val allDayR = listOf(onDay(0, 0), onDay(0, 150), onDay(1, 1439), onDay(2, 540), onDay(7, 540), onDay(28, 540))

        fun walkFire(tk: Task, r: Reminder, after: Instant): Pair<LocalDate, Instant>? {
            val s = assertNotNull(Series.of(tk))
            var d: Int? = s.anchor
            while (d != null) {
                val day = LocalDate.ofEpochDay(d.toLong())
                val f = ReminderFires.fireAt(tk, day, r, berlin)
                if (f != null && f.isAfter(after)) return day to f
                d = s.after(d)
            }
            return null
        }
        val start = instant("2025-12-01T00:00:00Z")
        val end = start.atZone(ZoneId.of("UTC")).plusYears(1).plusMonths(2).toInstant()
        for (tk in tasks) {
            val rs = if (tk.schedule_kind == ScheduleKind.SCHEDULE_KIND_ALL_DAY) allDayR else timedR
            for (r in rs) {
                var after = start
                while (after.isBefore(end)) {
                    val got = ReminderFires.nextFire(tk, r, berlin, after)
                    val want = walkFire(tk, r, after)
                    assertEquals(want?.first, got?.occurrence, "${tk.rrule} ${r.code} after $after")
                    assertEquals(want?.second, got?.fireAt, "${tk.rrule} ${r.code} after $after")
                    after = after.plusSeconds(11 * 3600)
                }
            }
        }
        assertNotNull(epochDayOfIso("2026-01-01"))
    }

    // ---- MayKeepDue ----

    @Test
    fun mayKeepDue() {
        val at = instant("2026-11-23T10:00:00Z")
        // Future timed series: earliest fire is 14:30Z > 10:00Z -> false.
        val future =
            withReminders(
                berlinTimed("FREQ=WEEKLY", "2026-11-23T15:00:00Z", "2026-11-23T16:00:00Z"),
                before(30),
                before(15)
            )
        assertFalse(ReminderFires.mayKeepDue(future, berlin, at))
        // Past/due anchor: earliest fire is 09:45Z <= 10:00Z -> true.
        val due = withReminders(berlinTimed("FREQ=WEEKLY", "2026-11-23T10:00:00Z", "2026-11-23T11:00:00Z"), before(15))
        assertTrue(ReminderFires.mayKeepDue(due, berlin, at))
        // Exact boundary (fire == now) must report true because keep-due uses <= now.
        val edge = withReminders(berlinTimed("", "2026-11-23T10:15:00Z", "2026-11-23T11:00:00Z"), before(15))
        assertTrue(ReminderFires.mayKeepDue(edge, berlin, at))
        // All-day task without zone cannot keep due.
        val ad = withReminders(allDay("", "2026-11-20"), onDay(0, 540))
        assertFalse(ReminderFires.mayKeepDue(ad, none, at))
        assertTrue(ReminderFires.mayKeepDue(ad, berlin, at))
        assertFalse(ReminderFires.mayKeepDue(Task(status = TaskStatus.TASK_STATUS_TODO), berlin, at))
    }
}
