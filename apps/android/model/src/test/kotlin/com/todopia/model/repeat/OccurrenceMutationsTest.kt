package com.todopia.model.repeat

import com.todopia.core.atWallTime
import com.todopia.core.epochDayOfIso
import com.todopia.core.isoOfEpochDay
import com.todopia.core.localDay
import com.todopia.core.minuteOfDay
import com.todopia.core.toIso
import com.todopia.model.REPEAT_MASK
import com.todopia.model.SCHEDULE_MASK
import com.todopia.model.applying
import com.todopia.model.link
import com.todopia.model.lst
import com.todopia.model.mutation.paths
import com.todopia.model.pbReminders
import com.todopia.model.reader
import com.todopia.model.reminder
import com.todopia.model.reminders.ReminderDefaults
import com.todopia.model.reminders.remindersOf
import com.todopia.model.schedule.Schedule
import com.todopia.model.schedule.withSchedule
import com.todopia.model.store.MapPlannerReader
import com.todopia.model.testUuidV5
import com.todopia.model.tg
import com.todopia.model.tk
import java.time.Instant
import java.time.ZoneId
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue
import todopia.sync.v1.EntityKind
import todopia.sync.v1.Mutation
import todopia.sync.v1.Op
import todopia.sync.v1.RepeatMode as PbRepeatMode
import todopia.sync.v1.ScheduleKind
import todopia.sync.v1.Task
import todopia.sync.v1.TaskCover
import todopia.sync.v1.TaskStatus

// The mutation shapes of web/src/lib/model/repeat.test.ts (closeOccurrence, skipOccurrence, detachOccurrence, endBefore,
// setRepeat, the won't-do variants, covers and reminders on copies); the values themselves are in OccurrencesTest.
private const val BERLIN = "Europe/Berlin"
private const val NY = "America/New_York"
private const val COPY = "0193a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b"
private const val G1 = "0193a1b2-c3d4-7e5f-8a9b-000000000001"
private const val G2 = "0193a1b2-c3d4-7e5f-8a9b-000000000002"
private const val G3 = "0193a1b2-c3d4-7e5f-8a9b-000000000003"
private val TODAY = epochDayOfIso("2026-11-16")!!
private val DONE = TaskStatus.TASK_STATUS_DONE
private val WONT = TaskStatus.TASK_STATUS_WONT_DO
private val TODO = TaskStatus.TASK_STATUS_TODO

private fun day(iso: String) = epochDayOfIso(iso)!!

private fun allDay(iso: String, end: String = iso): Schedule = Schedule.AllDay(iso, end)

private fun timed(iso: String, minute: Int, durationMin: Long, zone: String = BERLIN): Schedule.Timed {
    val start = atWallTime(java.time.LocalDate.parse(iso), minute, ZoneId.of(zone))
    return Schedule.Timed(start, start.plusSeconds(durationMin * 60), zone)
}

private fun repeating(
    id: String,
    rrule: String,
    schedule: Schedule,
    title: String = "",
    mode: PbRepeatMode = PbRepeatMode.REPEAT_MODE_DUE,
    exdates: List<String> = emptyList(),
    key: String = "a",
    status: TaskStatus = TODO
): Task = tk(
    id,
    status,
    key = key,
    schedule = schedule,
    rrule = rrule
).copy(title = title, repeat_mode = mode, exdates = exdates)

/** A list with an earlier task, tags on the series (one trashed), subtasks: s1 done (child s4 done), s2 open, s3 done in the trash. */
private fun workspace(series: Task): MapPlannerReader = reader(
    tk("other", key = "m"),
    series,
    tk("s1", DONE, parent = series.id, key = "a"),
    tk("s2", TODO, parent = series.id, key = "b"),
    tk("s3", DONE, parent = series.id, key = "c", deleted = true),
    tk("s4", DONE, parent = "s1", key = "a"),
    lists = listOf(lst("l1")),
    tags = listOf(tg(G1, "a"), tg(G2, "b"), tg(G3, "c", deleted = true)),
    links = listOf(link("k1", series.id, G1), link("k2", series.id, G2), link("k3", series.id, G3))
)

private fun wall(i: Instant, zone: String) = localDay(i, ZoneId.of(zone)).toIso() to minuteOfDay(i, ZoneId.of(zone))

private fun close(e: MapPlannerReader, t: Task, status: TaskStatus = DONE, today: Int = TODAY, date: String? = null) =
    closeOccurrenceMutations(e, t, status, today, COPY, ::testUuidV5, date)

private fun detach(
    e: MapPlannerReader,
    t: Task,
    date: String? = null,
    schedule: Schedule? = null,
    defaults: ReminderDefaults = ReminderDefaults(emptyList(), emptyList()),
    headerSortKey: String = ""
) = detachOccurrenceMutations(e, t, TODAY, COPY, ::testUuidV5, date, schedule, defaults, headerSortKey)

private fun Mutation.row() = checkNotNull(task)

class CloseOccurrenceMutationsTest {
    private fun series() = repeating(
        "r",
        "FREQ=WEEKLY;BYDAY=MO;COUNT=3",
        allDay("2026-11-16"),
        title = "Report",
        key = "c",
        exdates = listOf("2026-11-23")
    ).copy(description_md = "notes", priority = 2)

    @Test
    fun theCurrentOccurrenceADoneCopyWithItsTagsTheSeriesAdvancedAndDoneSubtasksReopened() {
        val t = series()
        val r = assertNotNull(close(workspace(t), t))
        assertEquals(day("2026-11-30"), r.next)
        assertEquals(6, r.mutations.size)
        val (copy, l1, l2, adv) = r.mutations
        assertEquals(Op.OP_CREATE, copy.op)
        assertEquals(COPY, copy.id)
        val c = copy.row()
        assertEquals("l1", c.list_id)
        assertEquals("", c.parent_task_id)
        assertEquals("Report", c.title)
        assertEquals("notes", c.description_md)
        assertEquals(2, c.priority)
        assertEquals(DONE, c.status)
        assertEquals(ScheduleKind.SCHEDULE_KIND_ALL_DAY, c.schedule_kind)
        assertEquals("2026-11-16", c.start_date)
        assertEquals("", c.rrule)
        assertTrue(c.sort_key > "m") // the end of the list
        assertTrue("description_md" in copy.paths)
        assertFalse("parent_task_id" in copy.paths)
        assertFalse("rrule" in copy.paths)
        assertEquals(
            listOf(
                Triple(EntityKind.ENTITY_KIND_TASK_TAG, Op.OP_CREATE, COPY to G1),
                Triple(EntityKind.ENTITY_KIND_TASK_TAG, Op.OP_CREATE, COPY to G2)
            ),
            listOf(l1, l2).map { Triple(it.entity, it.op, it.task_tag!!.task_id to it.task_tag!!.tag_id) }
        )
        assertEquals(Op.OP_UPDATE, adv.op)
        assertEquals("r", adv.id)
        assertEquals(SCHEDULE_MASK + listOf("rrule", "repeat_mode", "exdates"), adv.paths)
        val a = adv.row()
        assertEquals("2026-11-30", a.start_date)
        assertEquals("2026-11-30", a.end_date)
        assertEquals("FREQ=WEEKLY;BYDAY=MO;COUNT=1", a.rrule)
        assertEquals(PbRepeatMode.REPEAT_MODE_DUE, a.repeat_mode)
        assertEquals(emptyList(), a.exdates)
        assertEquals(
            listOf(Triple("s1", TODO, listOf("status")), Triple("s4", TODO, listOf("status"))),
            r.mutations.drop(4).map { Triple(it.id, it.row().status, it.paths) }
        )
    }

    @Test
    fun aVirtualOccurrenceADoneCopyAtThatDateAndAnExdateTheSeriesStays() {
        val t = repeating("r", "FREQ=WEEKLY;BYDAY=MO", allDay("2026-11-16"), exdates = listOf("2026-12-14"))
        val r = assertNotNull(close(workspace(t), t, date = "2026-11-30"))
        assertEquals(
            listOf(
                Triple(EntityKind.ENTITY_KIND_TASK, Op.OP_CREATE, COPY),
                Triple(EntityKind.ENTITY_KIND_TASK_TAG, Op.OP_CREATE, "link"),
                Triple(EntityKind.ENTITY_KIND_TASK_TAG, Op.OP_CREATE, "link"),
                Triple(EntityKind.ENTITY_KIND_TASK, Op.OP_UPDATE, "r")
            ),
            r.mutations.map { Triple(it.entity, it.op, if (it.id == COPY || it.id == "r") it.id else "link") }
        )
        assertEquals(DONE, r.mutations[0].row().status)
        assertEquals("2026-11-30", r.mutations[0].row().start_date)
        assertEquals(listOf("exdates"), r.mutations[3].paths)
        assertEquals(listOf("2026-11-30", "2026-12-14"), r.mutations[3].row().exdates)
        assertEquals(day("2026-12-07"), r.next)
    }

    @Test
    fun theLastOccurrenceCompletesTheTaskAsAnyTaskWithItsOpenSubtasks() {
        val t = repeating("r", "FREQ=DAILY;COUNT=1", allDay("2026-11-16"))
        val r = assertNotNull(close(workspace(t), t))
        assertNull(r.next)
        assertEquals(listOf("r" to DONE, "s2" to DONE), r.mutations.map { it.id to it.row().status })
    }

    @Test
    fun completionModeTheNextStartIsTodayPlusTheInterval() {
        val t = repeating("r", "FREQ=MONTHLY", allDay("2027-01-20"), mode = PbRepeatMode.REPEAT_MODE_COMPLETION)
        val r = assertNotNull(close(workspace(t), t, today = day("2027-01-31")))
        assertEquals("2027-02-28", isoOfEpochDay(r.next!!))
        assertEquals("2027-01-20", r.mutations[0].row().start_date) // the copy is the occurrence as it was
        assertEquals("2027-02-28", r.mutations[3].row().start_date)
        assertEquals("2027-02-28", r.mutations[3].row().end_date)
        assertEquals(SCHEDULE_MASK, r.mutations[3].paths)
    }

    @Test
    fun completionModeDecrementsCountByOnePerCompletion() {
        val t = repeating("r", "FREQ=MONTHLY;COUNT=3", allDay("2027-01-20"), mode = PbRepeatMode.REPEAT_MODE_COMPLETION)
        val r = assertNotNull(close(workspace(t), t, today = day("2027-01-25")))
        val adv = r.mutations[3]
        assertEquals("2027-02-25", adv.row().start_date)
        assertEquals("FREQ=MONTHLY;COUNT=2", adv.row().rrule)
        assertEquals(PbRepeatMode.REPEAT_MODE_COMPLETION, adv.row().repeat_mode)
        assertEquals(SCHEDULE_MASK + listOf("rrule", "repeat_mode"), adv.paths)
    }

    @Test
    fun anAdvanceWritingTheRuleKeepsItWithItsModeUnderLwwAModeSwitchOnAnotherDevice() {
        // Device B completes a due COUNT series with BY parts offline; device A meanwhile switched it to a simple
        // completion rule. B's advance arrives later: rule and mode travel together, so the merge is B's due series.
        val b = repeating("r", "FREQ=WEEKLY;BYDAY=MO,TH;COUNT=4", allDay("2026-11-16"))
        val r = assertNotNull(close(workspace(b), b))
        val a = b.applying(assertNotNull(setRepeatMutation(b, "FREQ=WEEKLY", RepeatMode.COMPLETION, "2026-11-16")))
        assertEquals(PbRepeatMode.REPEAT_MODE_COMPLETION, a.repeat_mode)
        val merged = a.applying(r.mutations.first { it.id == "r" })
        assertEquals("FREQ=WEEKLY;BYDAY=MO,TH;COUNT=3", merged.rrule)
        assertEquals(PbRepeatMode.REPEAT_MODE_DUE, merged.repeat_mode)
        assertEquals("2026-11-19", merged.start_date)
        assertNotNull(Series.of(merged))
    }

    @Test
    fun aTimedSeriesThatAdvancesOntoASpringForwardGapKeepsTheShiftedWallTime() {
        var t = repeating("r", "FREQ=DAILY", timed("2027-03-27", 2 * 60 + 30, 30))
        for ((iso, minute) in listOf("2027-03-28" to 3 * 60 + 30, "2027-03-29" to 3 * 60 + 30)) {
            val r = assertNotNull(close(workspace(t), t))
            t = t.applying(r.mutations.first { it.id == "r" })
            assertEquals(iso to minute, wall(t.start_at!!, BERLIN))
        }
    }

    @Test
    fun aTimedSeriesAdvancesOnItsOwnWallClock() {
        val t = repeating("r", "FREQ=WEEKLY;BYDAY=MO", timed("2026-11-16", 22 * 60, 60, NY))
        val r = assertNotNull(close(workspace(t), t))
        val adv = t.applying(r.mutations[3])
        assertEquals("2026-11-23" to 22 * 60, wall(adv.start_at!!, NY))
        assertEquals(NY, adv.tz)
        assertEquals(t.start_at, r.mutations[0].row().start_at)
    }

    @Test
    fun nullForADateThatIsNotAnOccurrenceOrATaskThatIsNotASeries() {
        val t = repeating("r", "FREQ=WEEKLY;BYDAY=MO", allDay("2026-11-16"))
        val e = workspace(t)
        assertNull(close(e, t, date = "2026-11-17"))
        assertNull(close(e, tk("x")))
    }

    @Test
    fun wontDoTheCurrentOccurrenceACopyWithItsScheduleAndTagsNoRemindersPlusTheAdvance() {
        val t = repeating(
            "r",
            "FREQ=WEEKLY;BYDAY=MO",
            timed("2026-11-16", 10 * 60, 30),
            title = "Report"
        ).copy(reminders = pbReminders("b15"))
        val r = assertNotNull(close(workspace(t), t, WONT))
        assertEquals(day("2026-11-23"), r.next)
        val (copy, l1, l2, adv) = r.mutations
        assertEquals(Op.OP_CREATE, copy.op)
        val c = copy.row()
        assertEquals(
            listOf(COPY, "Report", WONT, ScheduleKind.SCHEDULE_KIND_TIMED, BERLIN, ""),
            listOf(c.id, c.title, c.status, c.schedule_kind, c.tz, c.rrule)
        )
        assertEquals(t.start_at, c.start_at)
        assertFalse("reminders" in copy.paths)
        assertEquals(emptyList(), c.reminders)
        assertEquals(listOf(G1, G2), listOf(l1, l2).map { it.task_tag!!.tag_id })
        assertEquals("r", adv.id)
        assertEquals(SCHEDULE_MASK, adv.paths)
        assertEquals("2026-11-23" to 10 * 60, wall(adv.row().start_at!!, BERLIN))
    }

    @Test
    fun wontDoAVirtualOccurrenceTheCopyAtThatDateAndItsExdate() {
        val t = repeating("r", "FREQ=WEEKLY;BYDAY=MO", allDay("2026-11-16"))
        val r = assertNotNull(close(workspace(t), t, WONT, date = "2026-11-30"))
        assertEquals(
            listOf(
                EntityKind.ENTITY_KIND_TASK to Op.OP_CREATE,
                EntityKind.ENTITY_KIND_TASK_TAG to Op.OP_CREATE,
                EntityKind.ENTITY_KIND_TASK_TAG to Op.OP_CREATE,
                EntityKind.ENTITY_KIND_TASK to Op.OP_UPDATE
            ),
            r.mutations.map { it.entity to it.op }
        )
        assertEquals(WONT, r.mutations[0].row().status)
        assertEquals("2026-11-30", r.mutations[0].row().start_date)
        assertEquals(listOf("2026-11-30"), r.mutations[3].row().exdates)
        assertEquals(day("2026-12-07"), r.next)
    }

    @Test
    fun wontDoTheLastOccurrenceIsTheTasksOwnCloseTreeNextNull() {
        val t = repeating("r", "FREQ=DAILY;COUNT=1", allDay("2026-11-16"))
        val r = assertNotNull(close(workspace(t), t, WONT))
        assertNull(r.next)
        assertEquals(listOf("r" to WONT, "s2" to WONT), r.mutations.map { it.id to it.row().status })
    }

    @Test
    fun theAdvanceReopensAWontDoSubtaskAsItReopensADoneOne() {
        val t = repeating("r", "FREQ=DAILY", allDay("2026-11-16"))
        val e = reader(
            t,
            tk("d", DONE, parent = "r", key = "a"),
            tk("w", WONT, parent = "r", key = "b"),
            tk("ww", WONT, parent = "d", key = "a"),
            tk("n", TaskStatus.TASK_STATUS_NOTE, parent = "r", key = "c")
        )
        for (status in listOf(DONE, WONT)) {
            val r = assertNotNull(close(e, t, status))
            assertEquals(
                listOf(
                    Triple("d", TODO, listOf("status")),
                    Triple("ww", TODO, listOf("status")),
                    Triple("w", TODO, listOf("status"))
                ),
                r.mutations.filter { it.id != COPY && it.id != "r" }.map { Triple(it.id, it.row().status, it.paths) }
            )
        }
    }
}

class SkipOccurrenceMutationsTest {
    private fun skip(e: MapPlannerReader, t: Task, date: String? = null, today: Int = TODAY) =
        skipOccurrenceMutations(e, t, today, date)

    @Test
    fun theCurrentOccurrenceTheAdvanceAloneNoCopyDoneSubtasksReopened() {
        val t = repeating("r", "FREQ=DAILY", allDay("2026-11-16"), exdates = listOf("2026-11-17"))
        val r = assertNotNull(skip(workspace(t), t))
        assertEquals(day("2026-11-18"), r.next)
        assertEquals(listOf("r", "s1", "s4"), r.mutations.map { it.id })
        assertEquals("2026-11-18", r.mutations[0].row().start_date)
        assertEquals(emptyList(), r.mutations[0].row().exdates)
    }

    @Test
    fun anAdvanceKeepsTheExdatesAfterTheNextDateNotInTheMask() {
        val t = repeating("r", "FREQ=DAILY", allDay("2026-11-16"), exdates = listOf("2026-11-20"))
        val r = assertNotNull(skip(workspace(t), t))
        assertEquals(day("2026-11-17"), r.next)
        assertEquals(SCHEDULE_MASK, r.mutations[0].paths)
        val after = t.applying(r.mutations[0])
        assertEquals("2026-11-17", after.start_date)
        assertEquals(listOf("2026-11-20"), after.exdates)
    }

    @Test
    fun aVirtualOccurrenceAnExdate() {
        val t = repeating("r", "FREQ=DAILY", allDay("2026-11-16"))
        val r = assertNotNull(skip(workspace(t), t, "2026-11-18"))
        assertEquals(1, r.mutations.size)
        assertEquals(listOf("exdates"), r.mutations[0].paths)
        assertEquals(listOf("2026-11-18"), r.mutations[0].row().exdates)
        assertEquals(day("2026-11-19"), r.next)
    }

    @Test
    fun completionModeSkippingACurrentOccurrenceAheadOfTodayStepsFromItNotFromToday() {
        val t =
            repeating(
                "r",
                "FREQ=DAILY;INTERVAL=2;COUNT=5",
                allDay("2026-11-19"),
                mode = PbRepeatMode.REPEAT_MODE_COMPLETION
            )
        val r = assertNotNull(skip(workspace(t), t))
        assertEquals("2026-11-21", isoOfEpochDay(r.next!!))
        assertEquals("2026-11-21", r.mutations[0].row().start_date)
        assertEquals("FREQ=DAILY;INTERVAL=2;COUNT=4", r.mutations[0].row().rrule)
        val late =
            repeating("r", "FREQ=DAILY;INTERVAL=2", allDay("2026-11-10"), mode = PbRepeatMode.REPEAT_MODE_COMPLETION)
        assertEquals("2026-11-18", isoOfEpochDay(skip(workspace(late), late)!!.next!!))
    }

    @Test
    fun nullAtTheLastOccurrenceOrForAStaleDate() {
        val t = repeating("r", "FREQ=DAILY;UNTIL=20261116", allDay("2026-11-16"))
        assertNull(skip(workspace(t), t))
        assertNull(skip(workspace(t), t, "2026-11-17"))
    }
}

class DetachOccurrenceMutationsTest {
    private val moved = allDay("2026-11-19")

    @Test
    fun aVirtualOccurrenceATodoCopyAtTheNewScheduleAndAnExdate() {
        val t = repeating("r", "FREQ=WEEKLY;BYDAY=MO", allDay("2026-11-16"), title = "Gym")
        val ms = assertNotNull(detach(workspace(t), t, "2026-11-23", moved))
        assertEquals(
            listOf(
                EntityKind.ENTITY_KIND_TASK to Op.OP_CREATE,
                EntityKind.ENTITY_KIND_TASK_TAG to Op.OP_CREATE,
                EntityKind.ENTITY_KIND_TASK_TAG to Op.OP_CREATE,
                EntityKind.ENTITY_KIND_TASK to Op.OP_UPDATE
            ),
            ms.map { it.entity to it.op }
        )
        val c = ms[0].row()
        assertEquals(
            listOf(COPY, "Gym", TODO, "2026-11-19", ""),
            listOf(c.id, c.title, c.status, c.start_date, c.rrule)
        )
        assertEquals(listOf("2026-11-23"), ms[3].row().exdates)
    }

    @Test
    fun passesTheHeaderSortKeyToTheCopyWrittenAndMaskedNoneWhenAbsent() {
        val t = repeating("r", "FREQ=WEEKLY;BYDAY=MO", allDay("2026-11-16"))
        val ms = assertNotNull(detach(workspace(t), t, "2026-11-23", moved, headerSortKey = "a5"))
        assertEquals("a5", ms[0].row().header_sort_key)
        assertTrue("header_sort_key" in ms[0].paths)
        assertFalse("header_sort_key" in assertNotNull(detach(workspace(t), t, "2026-11-23", moved))[0].paths)
    }

    @Test
    fun theLastOccurrenceTakesTheHeaderKeyInItsOwnUpdate() {
        val t = repeating("r", "FREQ=WEEKLY;BYDAY=MO;COUNT=1", allDay("2026-11-16"))
        val ms = assertNotNull(detach(workspace(t), t, null, moved, headerSortKey = "a5"))
        assertEquals(1, ms.size)
        assertEquals("a5", ms[0].row().header_sort_key)
        assertTrue("header_sort_key" in ms[0].paths)
    }

    @Test
    fun withoutAScheduleTheCopyTakesTheOccurrencesOwn() {
        val t = repeating("r", "FREQ=WEEKLY;BYDAY=MO", allDay("2026-11-16"))
        val c = assertNotNull(detach(workspace(t), t, "2026-11-30"))[0].row()
        assertEquals("2026-11-30", c.start_date)
        assertEquals("2026-11-30", c.end_date)
    }

    @Test
    fun theCurrentOccurrenceATodoCopyAndTheSeriesAdvance() {
        val t = repeating("r", "FREQ=WEEKLY;BYDAY=MO", allDay("2026-11-16"))
        val ms = assertNotNull(detach(workspace(t), t, null, moved))
        assertEquals(
            listOf(COPY, "link", "link", "r", "s1", "s4"),
            ms.map { if (it.id == COPY || it.id == "r" || it.id.startsWith("s")) it.id else "link" }
        )
        assertEquals(TODO, ms[0].row().status)
        assertEquals("2026-11-19", ms[0].row().start_date)
        assertEquals("2026-11-23", ms[3].row().start_date)
    }

    @Test
    fun completionModeDetachingACurrentOccurrenceAheadOfTodayAdvancesFromItNotFromToday() {
        val t = repeating("r", "FREQ=DAILY", allDay("2026-11-20"), mode = PbRepeatMode.REPEAT_MODE_COMPLETION)
        val ms = assertNotNull(detach(workspace(t), t, null, moved))
        assertEquals("2026-11-21", ms[3].row().start_date)
    }

    @Test
    fun completionModeCompletingKeepsTodayAsTheBaseEvenAheadOfTheCurrentOccurrence() {
        val t =
            repeating("r", "FREQ=DAILY;INTERVAL=2", allDay("2026-11-19"), mode = PbRepeatMode.REPEAT_MODE_COMPLETION)
        assertEquals("2026-11-18", isoOfEpochDay(close(workspace(t), t)!!.next!!))
    }

    @Test
    fun theLastOccurrenceOneUpdateMovingTheTaskWithTheRepeatCleared() {
        val t = repeating("r", "FREQ=WEEKLY;BYDAY=MO;COUNT=1", allDay("2026-11-16"))
        val ms = assertNotNull(detach(workspace(t), t, null, moved))
        assertEquals(1, ms.size)
        assertEquals("r", ms[0].id)
        assertEquals(SCHEDULE_MASK + REPEAT_MASK, ms[0].paths)
        val after = t.applying(ms[0])
        assertEquals("2026-11-19", after.start_date)
        assertEquals("", after.rrule)
        assertEquals(emptyList(), after.exdates)
        assertEquals(PbRepeatMode.REPEAT_MODE_DUE, after.repeat_mode)
    }

    @Test
    fun nullForNoDateAStaleOccurrenceOrANonSeries() {
        val t = repeating("r", "FREQ=WEEKLY;BYDAY=MO", allDay("2026-11-16"))
        val e = workspace(t)
        assertNull(detach(e, t, "2026-11-23", Schedule.None))
        assertNull(detach(e, t, "2026-11-24"))
        assertNull(detach(e, tk("x")))
    }

    private val cover = TaskCover(photo_id = "series-photo")

    @Test
    fun aCopyCarriesTheSeriesCoverCompletedAndDetachedCurrentOrVirtual() {
        val t = repeating("r", "FREQ=WEEKLY;BYDAY=MO", allDay("2026-11-16")).copy(cover = cover)
        for (date in listOf(null, "2026-11-23")) {
            val copy = close(workspace(t), t, date = date)!!.mutations[0]
            assertEquals(COPY, copy.id)
            assertTrue("cover" in copy.paths)
            assertEquals(cover, copy.row().cover)
        }
        for (date in listOf(null, "2026-11-30")) {
            val copy = detach(workspace(t), t, date)!![0]
            assertTrue("cover" in copy.paths)
            assertEquals(cover, copy.row().cover)
        }
        val plain = repeating("r", "FREQ=WEEKLY;BYDAY=MO", allDay("2026-11-16"))
        val copy = close(workspace(plain), plain)!!.mutations[0]
        assertFalse("cover" in copy.paths)
        assertNull(copy.row().cover)
    }

    private val d = ReminderDefaults(timed = listOf(reminder("b30")), allDay = listOf(reminder("d1m540")))
    private val header = allDay("2026-11-24")

    @Test
    fun aDetachedVirtualOccurrenceKeepsTheSeriesRemindersTheDoneCopyOfACompletionHasNone() {
        val t = repeating("r", "FREQ=WEEKLY;BYDAY=MO", allDay("2026-11-16")).copy(reminders = pbReminders("d0m540"))
        val ms = assertNotNull(detach(workspace(t), t, "2026-11-23", allDay("2026-11-25"), d))
        assertTrue("reminders" in ms[0].paths)
        assertEquals(listOf(reminder("d0m540")), remindersOf(ms[0].row().reminders))
        val tt = repeating("t", "FREQ=DAILY", timed("2026-11-16", 10 * 60, 30)).copy(reminders = pbReminders("b15"))
        val kept = assertNotNull(detach(workspace(tt), tt, "2026-11-18"))
        assertEquals(listOf(reminder("b15")), remindersOf(kept[0].row().reminders))
        for (date in listOf(null, "2026-11-18")) {
            val done = close(workspace(tt), tt, date = date)!!
            assertEquals(DONE, done.mutations[0].row().status)
            assertFalse("reminders" in done.mutations[0].paths)
            assertEquals(emptyList(), done.mutations[0].row().reminders)
        }
    }

    @Test
    fun aTimedOccurrenceDetachedIntoTheHeaderGetsTheAllDayDefaultOrTheBasicOneTheSeriesAnExdate() {
        val t = repeating("t", "FREQ=DAILY", timed("2026-11-16", 10 * 60, 30)).copy(reminders = pbReminders("b15"))
        val ms = assertNotNull(detach(workspace(t), t, "2026-11-24", header, d))
        val c = ms[0].row()
        assertEquals(
            listOf(COPY, ScheduleKind.SCHEDULE_KIND_ALL_DAY, "2026-11-24"),
            listOf(c.id, c.schedule_kind, c.start_date)
        )
        assertEquals(listOf(reminder("d1m540")), remindersOf(c.reminders))
        val series = ms.last()
        assertEquals("t", series.id)
        assertEquals(listOf("exdates"), series.paths)
        assertEquals(listOf("2026-11-24"), series.row().exdates)
        val basic = assertNotNull(detach(workspace(t), t, "2026-11-24", header))
        assertEquals(listOf(reminder("d0m540")), remindersOf(basic[0].row().reminders))
        val cur = assertNotNull(detach(workspace(t), t, null, header, d))
        assertEquals(listOf(reminder("d1m540")), remindersOf(cur[0].row().reminders))
        assertFalse("reminders" in cur.filter { it.id == "t" }.flatMap { it.paths })
    }

    @Test
    fun aSeriesWithoutRemindersDetachesIntoACopyWithoutAny() {
        val t = repeating("t", "FREQ=DAILY", timed("2026-11-16", 10 * 60, 30))
        val ms = assertNotNull(detach(workspace(t), t, "2026-11-24", header, d))
        assertFalse("reminders" in ms[0].paths)
    }

    @Test
    fun theLastOccurrenceDetachedIntoTheHeaderConvertsTheTasksOwnReminders() {
        val t = repeating(
            "t",
            "FREQ=DAILY;COUNT=1",
            timed("2026-11-16", 10 * 60, 30)
        ).copy(reminders = pbReminders("b15"))
        val ms = assertNotNull(detach(workspace(t), t, null, header, d))
        assertEquals(1, ms.size)
        assertEquals(SCHEDULE_MASK + REPEAT_MASK + "reminders", ms[0].paths)
        assertEquals(listOf(reminder("d1m540")), remindersOf(ms[0].row().reminders))
    }
}

class EndBeforeAndSetRepeatMutationsTest {
    @Test
    fun endBeforeEndsTheRuleTheDayBeforeAVirtualOccurrenceUntilCountDropped() {
        val t = repeating("r", "FREQ=WEEKLY;BYDAY=MO;COUNT=5", allDay("2026-11-16"))
        val m = assertNotNull(endBeforeMutation(t, "2026-11-30"))
        assertEquals(listOf("rrule", "repeat_mode"), m.paths)
        assertEquals("FREQ=WEEKLY;BYDAY=MO;UNTIL=20261129", m.row().rrule)
        assertEquals(PbRepeatMode.REPEAT_MODE_DUE, m.row().repeat_mode)
        val s = assertNotNull(Series.of(t.applying(m)))
        assertEquals(listOf("2026-11-23"), s.futureOccurrences(TODAY, TODAY + 60).map(::isoOfEpochDay))
    }

    @Test
    fun aPreM5bRowModeUnspecifiedIsWrittenAsDueAndTheRuleKeepsItsModeAcrossAMerge() {
        val t =
            repeating("r", "FREQ=WEEKLY;BYDAY=MO", allDay("2026-11-16"), mode = PbRepeatMode.REPEAT_MODE_UNSPECIFIED)
        val m = assertNotNull(endBeforeMutation(t, "2026-11-30"))
        assertEquals(PbRepeatMode.REPEAT_MODE_DUE, m.row().repeat_mode)
        val a = t.applying(assertNotNull(setRepeatMutation(t, "FREQ=DAILY", RepeatMode.COMPLETION, "2026-11-16")))
        assertEquals(RepeatMode.DUE, Series.of(a.applying(m))?.mode)
    }

    @Test
    fun endBeforeIsNullAtTheCurrentOccurrenceOrADateThatIsNotOne() {
        val t = repeating("r", "FREQ=WEEKLY;BYDAY=MO", allDay("2026-11-16"))
        assertNull(endBeforeMutation(t, "2026-11-16"))
        assertNull(endBeforeMutation(t, "2026-11-17"))
    }

    private val today = "2026-11-16"

    @Test
    fun anUndatedTaskIsDatedTodayAllDayInTheSameUpdateABacklogOneBecomesTodo() {
        val m = assertNotNull(setRepeatMutation(tk("a"), "FREQ=DAILY", RepeatMode.DUE, today))
        assertEquals(SCHEDULE_MASK + REPEAT_MASK, m.paths)
        val a = m.row()
        assertEquals(
            listOf(
                ScheduleKind.SCHEDULE_KIND_ALL_DAY,
                today,
                today,
                "FREQ=DAILY",
                PbRepeatMode.REPEAT_MODE_DUE,
                emptyList<String>()
            ),
            listOf(a.schedule_kind, a.start_date, a.end_date, a.rrule, a.repeat_mode, a.exdates)
        )
        val b =
            assertNotNull(
                setRepeatMutation(tk("b", TaskStatus.TASK_STATUS_BACKLOG), "FREQ=DAILY", RepeatMode.DUE, today)
            )
        assertEquals(SCHEDULE_MASK + "status" + REPEAT_MASK, b.paths)
        assertEquals(TODO, b.row().status)
    }

    @Test
    fun snapsTheStartToTheFirstRuleDateOnOrAfterItKeepingTimeOfDayAndDuration() {
        val tue = tk("a", schedule = allDay("2026-11-17", "2026-11-18"))
        val m = assertNotNull(setRepeatMutation(tue, "FREQ=WEEKLY;BYDAY=MO,WE", RepeatMode.DUE, today))
        assertEquals("2026-11-18", m.row().start_date)
        assertEquals("2026-11-19", m.row().end_date)
        val tt = tk("t", schedule = timed("2026-11-17", 9 * 60 + 15, 45))
        val after = tt.applying(assertNotNull(setRepeatMutation(tt, "FREQ=WEEKLY;BYDAY=MO,WE", RepeatMode.DUE, today)))
        assertEquals("2026-11-18" to 9 * 60 + 15, wall(after.start_at!!, BERLIN))
        assertEquals(45L * 60, after.end_at!!.epochSecond - after.start_at!!.epochSecond)
        val mon = tk("m", schedule = allDay("2026-11-16"))
        assertEquals(REPEAT_MASK, setRepeatMutation(mon, "FREQ=WEEKLY;BYDAY=MO,WE", RepeatMode.DUE, today)?.paths)
    }

    @Test
    fun aNewRuleClearsExdatesAModeChangeAloneIsAChange() {
        val t = repeating("r", "FREQ=WEEKLY;BYDAY=MO", allDay("2026-11-16"), exdates = listOf("2026-11-23"))
        assertEquals(emptyList(), setRepeatMutation(t, "FREQ=DAILY", RepeatMode.DUE, today)?.row()?.exdates)
        val d = repeating("d", "FREQ=DAILY", allDay("2026-11-16"))
        assertEquals(
            PbRepeatMode.REPEAT_MODE_COMPLETION,
            setRepeatMutation(d, "FREQ=DAILY", RepeatMode.COMPLETION, today)?.row()?.repeat_mode
        )
    }

    @Test
    fun clearingWritesTheThreeFieldsClearedNothingToClearIsNull() {
        val t = repeating("r", "FREQ=WEEKLY;BYDAY=MO", allDay("2026-11-16"), exdates = listOf("2026-11-23"))
        val m = assertNotNull(setRepeatMutation(t, "", RepeatMode.DUE, today))
        assertEquals(REPEAT_MASK, m.paths)
        val after = t.applying(m)
        assertEquals(
            listOf("", emptyList<String>(), PbRepeatMode.REPEAT_MODE_DUE, "2026-11-16"),
            listOf(after.rrule, after.exdates, after.repeat_mode, after.start_date)
        )
        assertNull(setRepeatMutation(tk("p"), "", RepeatMode.DUE, today))
    }

    @Test
    fun nullWhenUnchangedInvalidCompletionWithByPartsOrNoRuleDateFromTheStart() {
        val t = repeating("r", "FREQ=WEEKLY;BYDAY=MO", allDay("2026-11-16"))
        assertNull(setRepeatMutation(t, "FREQ=WEEKLY;BYDAY=MO", RepeatMode.DUE, today))
        assertNull(setRepeatMutation(t, "FREQ=DAILY;INTERVAL=1", RepeatMode.DUE, today))
        assertNull(setRepeatMutation(t, "FREQ=WEEKLY;BYDAY=MO", RepeatMode.COMPLETION, today))
        assertNull(setRepeatMutation(t, "FREQ=WEEKLY;BYDAY=TU;UNTIL=20261116", RepeatMode.DUE, today))
    }

    private val d = ReminderDefaults(timed = listOf(reminder("b30")), allDay = listOf(reminder("d1m540")))

    @Test
    fun setRepeatDatingAnUndatedTaskAppliesTheDefaultsADatedOneKeepsItsReminders() {
        val m = assertNotNull(setRepeatMutation(tk("a"), "FREQ=DAILY", RepeatMode.DUE, today, d))
        assertEquals(SCHEDULE_MASK + "reminders" + REPEAT_MASK, m.paths)
        assertEquals(listOf(reminder("d1m540")), remindersOf(m.row().reminders))
        assertFalse("reminders" in assertNotNull(setRepeatMutation(tk("a"), "FREQ=DAILY", RepeatMode.DUE, today)).paths)
        val tue = tk("b", schedule = allDay("2026-11-17"))
        assertFalse(
            "reminders" in assertNotNull(setRepeatMutation(tue, "FREQ=WEEKLY;BYDAY=MO", RepeatMode.DUE, today, d)).paths
        )
    }
}

// ADR 0068: a subtask repeats as a top-level task does; its occurrences' copies are its siblings.
class RepeatingSubtaskMutationsTest {
    /** The parent p with the weekly subtask r (Mondays from 16 Nov) between its subtasks a and z; a late top-level task. */
    private fun tree(r: Task) = reader(
        tk("p", key = "a"),
        tk("late", key = "x"),
        tk("a", parent = "p", key = "a"),
        r,
        tk("z", DONE, parent = "p", key = "c"),
        lists = listOf(lst("l1"))
    )

    private fun sub() =
        repeating("r", "FREQ=WEEKLY;BYDAY=MO", allDay("2026-11-16"), key = "b").copy(parent_task_id = "p")

    @Test
    fun completingTheCurrentOccurrenceTheDoneCopyIsALastSiblingUnderTheParentTheSeriesAdvances() {
        val t = sub()
        val r = assertNotNull(close(tree(t), t))
        assertEquals(2, r.mutations.size)
        val (copy, adv) = r.mutations
        val c = copy.row()
        assertEquals(
            listOf(COPY, "l1", "p", "2026-11-16", ""),
            listOf(copy.id, c.list_id, c.parent_task_id, c.start_date, c.rrule)
        )
        assertEquals(DONE, c.status)
        assertTrue("parent_task_id" in copy.paths)
        assertTrue(c.sort_key > "c") // after the parent's last subtask
        assertTrue(c.sort_key < "x") // keyed among the siblings, not at the end of the list
        assertEquals("r", adv.id)
        assertFalse("parent_task_id" in adv.paths)
        assertEquals("2026-11-23", adv.row().start_date)
    }

    @Test
    fun completingOrDetachingAVirtualOccurrenceTheCopyUnderTheSameParentAndTheExdate() {
        val t = sub()
        val done = assertNotNull(close(tree(t), t, date = "2026-11-23"))
        val c = done.mutations[0].row()
        assertEquals(listOf("p", "2026-11-23"), listOf(c.parent_task_id, c.start_date))
        assertEquals(DONE, c.status)
        assertEquals(listOf("2026-11-23"), done.mutations[1].row().exdates)
        val moved = assertNotNull(detach(tree(t), t, date = "2026-11-30", schedule = allDay("2026-12-02")))
        val m = moved[0].row()
        assertEquals(listOf("p", "2026-12-02", ""), listOf(m.parent_task_id, m.start_date, m.rrule))
        assertEquals(TODO, m.status)
        assertEquals(listOf("2026-11-30"), moved[1].row().exdates)
    }

    @Test
    fun aTopLevelSeriesCopyStaysTopLevel() {
        val t = repeating("r", "FREQ=WEEKLY;BYDAY=MO", allDay("2026-11-16"), key = "m")
        val r = assertNotNull(close(tree(tk("b", parent = "p", key = "b")), t))
        assertEquals("", r.mutations[0].row().parent_task_id)
        assertFalse("parent_task_id" in r.mutations[0].paths)
        assertTrue(r.mutations[0].row().sort_key > "x")
    }

    @Test
    fun setRepeatSetsARuleOnASubtaskAsOnAnyTask() {
        val m = assertNotNull(setRepeatMutation(tk("s", parent = "p"), "FREQ=DAILY", RepeatMode.DUE, "2026-11-16"))
        val row = m.row()
        assertEquals(listOf("FREQ=DAILY", "2026-11-16"), listOf(row.rrule, row.start_date))
        assertEquals(PbRepeatMode.REPEAT_MODE_DUE, row.repeat_mode)
    }
}

class DeleteOccurrenceMutationsTest {
    private val t = repeating("r", "FREQ=WEEKLY;BYDAY=MO", allDay("2026-11-16"))

    @Test
    fun onlyThisAVirtualOccurrenceIsSkippedTheSeriesStays() {
        val s = assertNotNull(deleteOccurrenceMutations(workspace(t), t, DeleteScope.THIS, "2026-11-23", TODAY))
        assertTrue(s.seriesStays)
        assertEquals(listOf("exdates"), s.mutations.single().paths)
    }

    @Test
    fun onlyThisTheCurrentOccurrenceIsTheAdvanceAndTheLastOneIsTheTrash() {
        val s = assertNotNull(deleteOccurrenceMutations(workspace(t), t, DeleteScope.THIS, "2026-11-16", TODAY))
        assertTrue(s.seriesStays)
        assertEquals(SCHEDULE_MASK, s.mutations[0].paths)
        val last = repeating("r", "FREQ=DAILY;COUNT=1", allDay("2026-11-16"))
        val trash =
            assertNotNull(deleteOccurrenceMutations(workspace(last), last, DeleteScope.THIS, "2026-11-16", TODAY))
        assertFalse(trash.seriesStays)
        assertEquals(Op.OP_DELETE, trash.mutations.single().op)
    }

    @Test
    fun allFutureEndsTheRuleBeforeAVirtualOccurrenceOrTrashesAtTheCurrentOne() {
        val s = assertNotNull(deleteOccurrenceMutations(workspace(t), t, DeleteScope.FUTURE, "2026-11-30", TODAY))
        assertTrue(s.seriesStays)
        assertEquals(listOf("rrule", "repeat_mode"), s.mutations.single().paths)
        val cur = assertNotNull(deleteOccurrenceMutations(workspace(t), t, DeleteScope.FUTURE, "2026-11-16", TODAY))
        assertEquals(Op.OP_DELETE, cur.mutations.single().op)
        assertNull(deleteOccurrenceMutations(workspace(t), t, DeleteScope.FUTURE, "2026-11-17", TODAY))
    }

    @Test
    fun allUnfinishedTrashesTheTask() {
        val s = assertNotNull(deleteOccurrenceMutations(workspace(t), t, DeleteScope.UNFINISHED, "2026-11-23", TODAY))
        assertFalse(s.seriesStays)
        assertEquals(EntityKind.ENTITY_KIND_TASK, s.mutations.single().entity)
        assertEquals(Op.OP_DELETE, s.mutations.single().op)
    }
}
