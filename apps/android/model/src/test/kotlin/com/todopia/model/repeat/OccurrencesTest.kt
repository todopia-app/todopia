package com.todopia.model.repeat

import com.todopia.core.atWallTime
import com.todopia.core.epochDayOfIso
import com.todopia.core.isoOfEpochDay
import com.todopia.core.localDay
import com.todopia.core.minuteOfDay
import com.todopia.model.allDay
import com.todopia.model.pbReminders
import com.todopia.model.reminder
import com.todopia.model.reminders.NO_DEFAULTS
import com.todopia.model.reminders.ReminderDefaults
import com.todopia.model.schedule.Schedule
import com.todopia.model.timed
import java.time.LocalDate
import java.time.ZoneId
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue
import todopia.sync.v1.RepeatMode as PbRepeatMode
import todopia.sync.v1.Task
import todopia.sync.v1.TaskStatus

// Port of the occurrence operations of web/src/lib/model/repeat.test.ts, as the pure value results they are here
// (the mutation builders and their masks come with A2.1).
class OccurrencesTest {
    private val berlin = ZoneId.of("Europe/Berlin")
    private val ny = ZoneId.of("America/New_York")
    private val done = TaskStatus.TASK_STATUS_DONE
    private val wontDo = TaskStatus.TASK_STATUS_WONT_DO
    private val todo = TaskStatus.TASK_STATUS_TODO
    private val completion = PbRepeatMode.REPEAT_MODE_COMPLETION
    private fun day(s: String) = requireNotNull(epochDayOfIso(s)) { s }
    private val today = day("2026-11-16")
    private fun date(iso: String) = Schedule.AllDay(iso, iso)

    private fun timedAt(
        rule: String,
        iso: String,
        minute: Int,
        durationMin: Long,
        zone: ZoneId = berlin,
        reminders: List<String> = emptyList()
    ): Task {
        val start = atWallTime(LocalDate.parse(iso), minute, zone)
        return timed(
            rule,
            start.toString(),
            start.plusSeconds(durationMin * 60).toString(),
            zone.id
        ).copy(reminders = pbReminders(*reminders.toTypedArray()))
    }

    private fun wall(s: Schedule): Pair<String, Int> {
        val t = s as Schedule.Timed
        val zone = ZoneId.of(t.tz)
        return localDay(t.startAt, zone).toString() to minuteOfDay(t.startAt, zone)
    }

    /** What the builder writes into the series: the update applied to the task's repeat and schedule fields. */
    private fun apply(t: Task, u: SeriesUpdate): Task {
        var r = t
        when (val s = u.schedule) {
            is Schedule.AllDay -> r = r.copy(start_date = s.start, end_date = s.end)
            is Schedule.Timed -> r = r.copy(start_at = s.startAt, end_at = s.endAt, tz = s.tz)
            else -> Unit
        }
        u.rule?.let {
            r =
                r.copy(
                    rrule = it.rrule,
                    repeat_mode = if (it.mode ==
                        RepeatMode.COMPLETION
                    ) {
                        completion
                    } else {
                        PbRepeatMode.REPEAT_MODE_DUE
                    }
                )
        }
        u.exdates?.let { r = r.copy(exdates = it) }
        return r
    }

    // ---- closeOccurrence ----

    private fun weekly() = allDay("FREQ=WEEKLY;BYDAY=MO;COUNT=3", "2026-11-16", exdates = listOf("2026-11-23"))

    @Test
    fun closingTheCurrentOccurrenceMakesADoneCopyAndAdvancesTheSeries() {
        val o = assertNotNull(closeOccurrence(weekly(), done, today))
        assertEquals(day("2026-11-30"), o.next)
        assertEquals(OccurrenceCopy(date("2026-11-16"), done, emptyList(), ""), o.copy)
        // COUNT decremented by the rule dates passed (the exdated one counting), the exdate dropped, subtasks reopened.
        assertEquals(
            SeriesUpdate(
                schedule = date("2026-11-30"),
                rule = RuleWrite("FREQ=WEEKLY;BYDAY=MO;COUNT=1", RepeatMode.DUE),
                exdates = emptyList()
            ),
            o.update
        )
        assertTrue(o.reopensClosedSubtasks)
        assertNull(o.closeSeriesAs)
    }

    @Test
    fun closingAVirtualOccurrenceMakesACopyAtThatDateAndAnExdateTheSeriesStays() {
        val t = allDay("FREQ=WEEKLY;BYDAY=MO", "2026-11-16", exdates = listOf("2026-12-14"))
        val o = assertNotNull(closeOccurrence(t, done, today, "2026-11-30"))
        assertEquals(OccurrenceCopy(date("2026-11-30"), done, emptyList(), ""), o.copy)
        assertEquals(SeriesUpdate(exdates = listOf("2026-11-30", "2026-12-14")), o.update)
        assertEquals(day("2026-12-07"), o.next) // the next occurrence after the completed one
        assertFalse(o.reopensClosedSubtasks)
    }

    @Test
    fun closingTheLastOccurrenceClosesTheTaskAsAnyTask() {
        val o = assertNotNull(closeOccurrence(allDay("FREQ=DAILY;COUNT=1", "2026-11-16"), done, today))
        assertEquals(OccurrenceOutcome(null, null, done, false, null), o)
    }

    @Test
    fun completionModeTheNextStartIsTodayPlusTheInterval() {
        val t = allDay("FREQ=MONTHLY", "2027-01-20", mode = completion)
        val o = assertNotNull(closeOccurrence(t, done, day("2027-01-31")))
        assertEquals("2027-02-28", isoOfEpochDay(assertNotNull(o.next)))
        assertEquals(date("2027-01-20"), o.copy?.schedule) // the copy is the occurrence as it was
        assertEquals(SeriesUpdate(schedule = date("2027-02-28")), o.update)
    }

    @Test
    fun completionModeDecrementsCountByOnePerCompletionAndWritesTheModeWithTheRule() {
        val t = allDay("FREQ=MONTHLY;COUNT=3", "2027-01-20", mode = completion)
        val o = assertNotNull(closeOccurrence(t, done, day("2027-01-25")))
        assertEquals(
            SeriesUpdate(
                schedule = date("2027-02-25"),
                rule = RuleWrite("FREQ=MONTHLY;COUNT=2", RepeatMode.COMPLETION)
            ),
            o.update
        )
    }

    @Test
    fun anAdvanceWritingTheRuleKeepsItWithItsMode() {
        val b = allDay("FREQ=WEEKLY;BYDAY=MO,TH;COUNT=4", "2026-11-16")
        val o = assertNotNull(closeOccurrence(b, done, today))
        assertEquals(RuleWrite("FREQ=WEEKLY;BYDAY=MO,TH;COUNT=3", RepeatMode.DUE), o.update?.rule)
        assertEquals(date("2026-11-19"), o.update?.schedule)
    }

    @Test
    fun aTimedSeriesAdvancingOntoASpringForwardGapKeepsTheShiftedWallTime() {
        // Known cost: only the current occurrence is stored, so the shifted wall time carries on.
        var t = timedAt("FREQ=DAILY", "2027-03-27", 2 * 60 + 30, 30)
        for ((iso, minute) in listOf("2027-03-28" to 3 * 60 + 30, "2027-03-29" to 3 * 60 + 30)) {
            val o = assertNotNull(closeOccurrence(t, done, today))
            t = apply(t, assertNotNull(o.update))
            assertEquals(iso to minute, wall(Schedule.Timed(t.start_at!!, t.end_at!!, t.tz)))
        }
    }

    @Test
    fun aTimedSeriesAdvancesOnItsOwnWallClock() {
        val t = timedAt("FREQ=WEEKLY;BYDAY=MO", "2026-11-16", 22 * 60, 60, ny)
        val o = assertNotNull(closeOccurrence(t, done, today))
        val next = assertNotNull(o.update?.schedule)
        assertEquals("2026-11-23" to 22 * 60, wall(next))
        assertEquals("America/New_York", (next as Schedule.Timed).tz)
        assertEquals(Schedule.Timed(t.start_at!!, t.end_at!!, t.tz), o.copy?.schedule)
    }

    @Test
    fun closingIsNullForADateThatIsNotAnOccurrenceOrATaskThatIsNotASeries() {
        val t = allDay("FREQ=WEEKLY;BYDAY=MO", "2026-11-16")
        assertNull(closeOccurrence(t, done, today, "2026-11-17"))
        assertNull(closeOccurrence(allDay("", "2026-11-16"), done, today))
    }

    @Test
    fun closingAsWontDoMakesAWontDoCopyWithoutRemindersAndTheAdvance() {
        val t = timedAt("FREQ=WEEKLY;BYDAY=MO", "2026-11-16", 10 * 60, 30, reminders = listOf("b15"))
        val o = assertNotNull(closeOccurrence(t, wontDo, today))
        assertEquals(day("2026-11-23"), o.next)
        assertEquals(wontDo, o.copy?.status)
        assertEquals(emptyList(), o.copy?.reminders)
        assertEquals("2026-11-23" to 10 * 60, wall(assertNotNull(o.update?.schedule)))
        // The last occurrence: the task's own closing, won't do.
        assertEquals(wontDo, closeOccurrence(allDay("FREQ=DAILY;COUNT=1", "2026-11-16"), wontDo, today)?.closeSeriesAs)
        val v =
            assertNotNull(closeOccurrence(allDay("FREQ=WEEKLY;BYDAY=MO", "2026-11-16"), wontDo, today, "2026-11-30"))
        assertEquals(wontDo, v.copy?.status)
        assertEquals(listOf("2026-11-30"), v.update?.exdates)
    }

    // ---- skipOccurrence ----

    @Test
    fun skippingTheCurrentOccurrenceIsTheAdvanceAloneWithNoCopy() {
        val t = allDay("FREQ=DAILY", "2026-11-16", exdates = listOf("2026-11-17"))
        val o = assertNotNull(skipOccurrence(t, today))
        assertEquals(day("2026-11-18"), o.next)
        assertNull(o.copy)
        assertEquals(SeriesUpdate(schedule = date("2026-11-18"), exdates = emptyList()), o.update)
        assertTrue(o.reopensClosedSubtasks)
    }

    @Test
    fun anAdvanceKeepsTheExdatesAfterTheNextDate() {
        val t = allDay("FREQ=DAILY", "2026-11-16", exdates = listOf("2026-11-20"))
        val o = assertNotNull(skipOccurrence(t, today))
        assertEquals(day("2026-11-17"), o.next)
        assertEquals(SeriesUpdate(schedule = date("2026-11-17")), o.update) // exdates not written
    }

    @Test
    fun skippingAVirtualOccurrenceIsAnExdate() {
        val o = assertNotNull(skipOccurrence(allDay("FREQ=DAILY", "2026-11-16"), today, "2026-11-18"))
        assertEquals(SeriesUpdate(exdates = listOf("2026-11-18")), o.update)
        assertEquals(day("2026-11-19"), o.next)
    }

    @Test
    fun completionModeSkipAheadOfTodayStepsFromTheOccurrenceNotFromToday() {
        // Just completed: the current occurrence is today + 3. From today it would be today + 2 (backward).
        val t = allDay("FREQ=DAILY;INTERVAL=2;COUNT=5", "2026-11-19", mode = completion)
        val o = assertNotNull(skipOccurrence(t, today))
        assertEquals("2026-11-21", isoOfEpochDay(assertNotNull(o.next)))
        assertEquals(RuleWrite("FREQ=DAILY;INTERVAL=2;COUNT=4", RepeatMode.COMPLETION), o.update?.rule)
        assertEquals(date("2026-11-21"), o.update?.schedule)
        // An overdue one still steps from today.
        val late = allDay("FREQ=DAILY;INTERVAL=2", "2026-11-10", mode = completion)
        assertEquals("2026-11-18", isoOfEpochDay(assertNotNull(skipOccurrence(late, today)?.next)))
    }

    @Test
    fun skippingIsNullAtTheLastOccurrenceOrForAStaleDate() {
        val t = allDay("FREQ=DAILY;UNTIL=20261116", "2026-11-16")
        assertNull(skipOccurrence(t, today))
        assertNull(skipOccurrence(t, today, "2026-11-17"))
    }

    // ---- detachOccurrence ----

    private val moved = date("2026-11-19")

    @Test
    fun detachingAVirtualOccurrenceMakesATodoCopyAtTheNewScheduleAndAnExdate() {
        val t = allDay("FREQ=WEEKLY;BYDAY=MO", "2026-11-16")
        val o = assertNotNull(detachOccurrence(t, today, "2026-11-23", moved))
        assertEquals(OccurrenceCopy(moved, todo, emptyList(), ""), o.copy)
        assertEquals(SeriesUpdate(exdates = listOf("2026-11-23")), o.update)
        assertFalse(o.reopensClosedSubtasks)
    }

    @Test
    fun detachPassesTheHeaderKeyToTheCopy() {
        val t = allDay("FREQ=WEEKLY;BYDAY=MO", "2026-11-16")
        assertEquals("a5", detachOccurrence(t, today, "2026-11-23", moved, headerSortKey = "a5")?.copy?.headerSortKey)
        assertEquals("", detachOccurrence(t, today, "2026-11-23", moved)?.copy?.headerSortKey)
    }

    @Test
    fun theLastOccurrenceTakesTheHeaderKeyInItsOwnUpdate() {
        val t = allDay("FREQ=WEEKLY;BYDAY=MO;COUNT=1", "2026-11-16")
        val o = assertNotNull(detachOccurrence(t, today, schedule = moved, headerSortKey = "a5"))
        assertNull(o.copy)
        assertEquals("a5", o.update?.headerSortKey)
    }

    @Test
    fun withoutAScheduleTheCopyTakesTheOccurrencesOwn() {
        val t = allDay("FREQ=WEEKLY;BYDAY=MO", "2026-11-16")
        assertEquals(date("2026-11-30"), detachOccurrence(t, today, "2026-11-30")?.copy?.schedule)
    }

    @Test
    fun detachingTheCurrentOccurrenceMakesATodoCopyAndAdvancesTheSeries() {
        val t = allDay("FREQ=WEEKLY;BYDAY=MO", "2026-11-16")
        val o = assertNotNull(detachOccurrence(t, today, schedule = moved))
        assertEquals(OccurrenceCopy(moved, todo, emptyList(), ""), o.copy)
        assertEquals(SeriesUpdate(schedule = date("2026-11-23")), o.update)
        assertTrue(o.reopensClosedSubtasks)
        assertEquals(day("2026-11-23"), o.next)
    }

    @Test
    fun completionModeDetachAheadOfTodayAdvancesFromTheOccurrenceNotFromToday() {
        val t = allDay("FREQ=DAILY", "2026-11-20", mode = completion)
        // From today it would be 17 Nov, before the current occurrence.
        assertEquals(date("2026-11-21"), detachOccurrence(t, today, schedule = moved)?.update?.schedule)
    }

    @Test
    fun completionModeCompletingKeepsTodayAsTheBaseEvenAheadOfTheCurrentOccurrence() {
        val t = allDay("FREQ=DAILY;INTERVAL=2", "2026-11-19", mode = completion)
        assertEquals("2026-11-18", isoOfEpochDay(assertNotNull(closeOccurrence(t, done, today)?.next)))
    }

    @Test
    fun theLastOccurrenceDetachedIsOneUpdateMovingTheTaskWithTheRepeatCleared() {
        val t = allDay("FREQ=WEEKLY;BYDAY=MO;COUNT=1", "2026-11-16")
        val o = assertNotNull(detachOccurrence(t, today, schedule = moved))
        assertNull(o.copy)
        assertEquals(SeriesUpdate(schedule = moved, clearRepeat = true), o.update)
        assertNull(o.next)
    }

    @Test
    fun detachIsNullForNoDateAStaleOccurrenceOrANonSeries() {
        val t = allDay("FREQ=WEEKLY;BYDAY=MO", "2026-11-16")
        assertNull(detachOccurrence(t, today, "2026-11-23", Schedule.None))
        assertNull(detachOccurrence(t, today, "2026-11-24"))
        assertNull(detachOccurrence(allDay("", "2026-11-16"), today))
    }

    // ---- endBefore ----

    @Test
    fun endBeforeEndsTheRuleTheDayBeforeAVirtualOccurrence() {
        val t = allDay("FREQ=WEEKLY;BYDAY=MO;COUNT=5", "2026-11-16")
        val u = assertNotNull(endBefore(t, "2026-11-30"))
        assertEquals(SeriesUpdate(rule = RuleWrite("FREQ=WEEKLY;BYDAY=MO;UNTIL=20261129", RepeatMode.DUE)), u)
        val after = Series.of(apply(t, u))
        assertEquals(
            listOf("2026-11-23"),
            assertNotNull(after).futureOccurrences(today, today + 60).map(::isoOfEpochDay)
        )
    }

    @Test
    fun endBeforeWritesAnUnspecifiedModeAsDue() {
        val t = allDay("FREQ=WEEKLY;BYDAY=MO", "2026-11-16", mode = PbRepeatMode.REPEAT_MODE_UNSPECIFIED)
        assertEquals(RepeatMode.DUE, endBefore(t, "2026-11-30")?.rule?.mode)
    }

    @Test
    fun endBeforeIsNullAtTheCurrentOccurrenceOrADateThatIsNotOne() {
        val t = allDay("FREQ=WEEKLY;BYDAY=MO", "2026-11-16")
        assertNull(endBefore(t, "2026-11-16"))
        assertNull(endBefore(t, "2026-11-17"))
    }

    // ---- setRepeat ----

    private val todayIso = "2026-11-16"

    private fun plain(status: TaskStatus = todo) = Task(id = "a", status = status)

    @Test
    fun anUndatedTaskIsDatedTodayInTheSameUpdateABacklogOneBecomesTodo() {
        val u = assertNotNull(setRepeat(plain(), "FREQ=DAILY", RepeatMode.DUE, todayIso))
        assertEquals(
            SeriesUpdate(
                schedule = date(todayIso),
                rule = RuleWrite("FREQ=DAILY", RepeatMode.DUE),
                exdates = emptyList()
            ),
            u
        )
        val b = assertNotNull(setRepeat(plain(TaskStatus.TASK_STATUS_BACKLOG), "FREQ=DAILY", RepeatMode.DUE, todayIso))
        assertEquals(todo, b.status)
    }

    @Test
    fun theStartSnapsToTheFirstRuleDateOnOrAfterItKeepingTimeOfDayAndDuration() {
        val tue = allDay("", "2026-11-17", "2026-11-18")
        val u = assertNotNull(setRepeat(tue, "FREQ=WEEKLY;BYDAY=MO,WE", RepeatMode.DUE, todayIso))
        assertEquals(Schedule.AllDay("2026-11-18", "2026-11-19"), u.schedule)
        val tt = timedAt("", "2026-11-17", 9 * 60 + 15, 45)
        val s = assertNotNull(
            setRepeat(tt, "FREQ=WEEKLY;BYDAY=MO,WE", RepeatMode.DUE, todayIso)?.schedule
        ) as Schedule.Timed
        assertEquals("2026-11-18" to 9 * 60 + 15, wall(s))
        assertEquals(45 * 60L, s.endAt.epochSecond - s.startAt.epochSecond)
        // On a rule date already: no schedule change.
        val mon = allDay("", "2026-11-16")
        assertNull(setRepeat(mon, "FREQ=WEEKLY;BYDAY=MO,WE", RepeatMode.DUE, todayIso)?.schedule)
    }

    @Test
    fun aNewRuleClearsExdatesAModeChangeAloneIsAChange() {
        val t = allDay("FREQ=WEEKLY;BYDAY=MO", "2026-11-16", exdates = listOf("2026-11-23"))
        assertEquals(emptyList(), setRepeat(t, "FREQ=DAILY", RepeatMode.DUE, todayIso)?.exdates)
        val d = allDay("FREQ=DAILY", "2026-11-16")
        assertEquals(RepeatMode.COMPLETION, setRepeat(d, "FREQ=DAILY", RepeatMode.COMPLETION, todayIso)?.rule?.mode)
    }

    @Test
    fun clearingWritesTheRepeatFieldsClearedNothingToClearIsNull() {
        val t = allDay("FREQ=WEEKLY;BYDAY=MO", "2026-11-16", exdates = listOf("2026-11-23"))
        assertEquals(SeriesUpdate(clearRepeat = true), setRepeat(t, "", RepeatMode.DUE, todayIso))
        assertNull(setRepeat(plain(), "", RepeatMode.DUE, todayIso))
    }

    @Test
    fun setRepeatIsNullWhenUnchangedInvalidCompletionWithByPartsASubtaskOrWithNoRuleDate() {
        val t = allDay("FREQ=WEEKLY;BYDAY=MO", "2026-11-16")
        assertNull(setRepeat(t, "FREQ=WEEKLY;BYDAY=MO", RepeatMode.DUE, todayIso))
        assertNull(setRepeat(t, "FREQ=DAILY;INTERVAL=1", RepeatMode.DUE, todayIso))
        assertNull(setRepeat(t, "FREQ=WEEKLY;BYDAY=MO", RepeatMode.COMPLETION, todayIso))
        assertNull(setRepeat(Task(id = "s", parent_task_id = "p"), "FREQ=DAILY", RepeatMode.DUE, todayIso))
        assertNull(setRepeat(t, "FREQ=WEEKLY;BYDAY=TU;UNTIL=20261116", RepeatMode.DUE, todayIso))
    }

    // ---- repeatPresets ----

    @Test
    fun presetsAreBuiltFromTheStartWithEveryByPartWrittenNoneOnlyWhenItRepeats() {
        val t = allDay("", "2026-11-18")
        assertEquals(
            listOf(
                RepeatPresetRule(RepeatPreset.DAILY, "FREQ=DAILY"),
                RepeatPresetRule(RepeatPreset.WEEKLY, "FREQ=WEEKLY;BYDAY=WE"),
                RepeatPresetRule(RepeatPreset.WEEKDAYS, "FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR"),
                RepeatPresetRule(RepeatPreset.MONTHLY, "FREQ=MONTHLY;BYMONTHDAY=18"),
                RepeatPresetRule(RepeatPreset.YEARLY, "FREQ=YEARLY;BYMONTHDAY=18;BYMONTH=11")
            ),
            repeatPresets(t, "2026-11-16")
        )
        assertEquals(
            "FREQ=WEEKLY;BYDAY=MO",
            repeatPresets(plain(), "2026-11-16").first {
                it.preset ==
                    RepeatPreset.WEEKLY
            }.rrule
        )
        val r = repeatPresets(timedAt("FREQ=DAILY", "2026-11-16", 22 * 60, 60, ny), "2026-11-20")
        assertEquals("FREQ=MONTHLY;BYMONTHDAY=16", r.first { it.preset == RepeatPreset.MONTHLY }.rrule) // the tz date
        assertEquals(RepeatPresetRule(RepeatPreset.NONE, ""), r.last())
    }

    // ---- reminders on copies and repeats ----

    private val defaults = ReminderDefaults(timed = listOf(reminder("b30")), allDay = listOf(reminder("d1m540")))
    private val header = date("2026-11-24")

    @Test
    fun aDetachedOccurrenceKeepsTheSeriesRemindersTheClosedCopyHasNone() {
        val t = allDay("FREQ=WEEKLY;BYDAY=MO", "2026-11-16").copy(reminders = pbReminders("d0m540"))
        val o = assertNotNull(detachOccurrence(t, today, "2026-11-23", date("2026-11-25"), defaults))
        assertEquals(listOf(reminder("d0m540")), o.copy?.reminders)
        val tt = timedAt("FREQ=DAILY", "2026-11-16", 10 * 60, 30, reminders = listOf("b15"))
        assertEquals(listOf(reminder("b15")), detachOccurrence(tt, today, "2026-11-18")?.copy?.reminders)
        for (date in listOf(null, "2026-11-18")) {
            val c = assertNotNull(closeOccurrence(tt, done, today, date)?.copy)
            assertEquals(done, c.status)
            assertEquals(emptyList(), c.reminders)
        }
    }

    @Test
    fun aTimedOccurrenceDetachedIntoTheHeaderGetsTheAllDayDefaultOrTheBasicOneTheSeriesAnExdate() {
        val t = timedAt("FREQ=DAILY", "2026-11-16", 10 * 60, 30, reminders = listOf("b15"))
        val o = assertNotNull(detachOccurrence(t, today, "2026-11-24", header, defaults))
        assertEquals(OccurrenceCopy(header, todo, listOf(reminder("d1m540")), ""), o.copy)
        assertEquals(SeriesUpdate(exdates = listOf("2026-11-24")), o.update)
        val basic = assertNotNull(detachOccurrence(t, today, "2026-11-24", header))
        assertEquals(listOf(reminder("d0m540")), basic.copy?.reminders)
        // The current occurrence: the copy converts, the series advances with its own reminders untouched.
        val cur = assertNotNull(detachOccurrence(t, today, schedule = header, defaults = defaults))
        assertEquals(listOf(reminder("d1m540")), cur.copy?.reminders)
        assertNull(cur.update?.reminders)
    }

    @Test
    fun aSeriesWithoutRemindersDetachesIntoACopyWithoutAny() {
        val t = timedAt("FREQ=DAILY", "2026-11-16", 10 * 60, 30)
        assertEquals(emptyList(), detachOccurrence(t, today, "2026-11-24", header, defaults)?.copy?.reminders)
    }

    @Test
    fun theLastOccurrenceDetachedIntoTheHeaderConvertsTheTasksOwnReminders() {
        val t = timedAt("FREQ=DAILY;COUNT=1", "2026-11-16", 10 * 60, 30, reminders = listOf("b15"))
        val o = assertNotNull(detachOccurrence(t, today, schedule = header, defaults = defaults))
        assertNull(o.copy)
        assertEquals(
            SeriesUpdate(schedule = header, clearRepeat = true, reminders = listOf(reminder("d1m540"))),
            o.update
        )
    }

    @Test
    fun setRepeatDatingAnUndatedTaskAppliesTheDefaultsADatedOneKeepsItsReminders() {
        val u = assertNotNull(setRepeat(plain(), "FREQ=DAILY", RepeatMode.DUE, todayIso, defaults))
        assertEquals(listOf(reminder("d1m540")), u.reminders)
        assertNull(setRepeat(plain(), "FREQ=DAILY", RepeatMode.DUE, todayIso)?.reminders)
        val tue = allDay("", "2026-11-17")
        assertNull(setRepeat(tue, "FREQ=WEEKLY;BYDAY=MO", RepeatMode.DUE, todayIso, defaults)?.reminders)
        assertNull(NO_DEFAULTS.timed.firstOrNull())
    }
}
