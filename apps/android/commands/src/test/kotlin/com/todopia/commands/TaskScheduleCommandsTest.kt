// Port of the task.setSchedule / task.schedulePreset / task.headerMove / task.setReminders cases of
// web/src/lib/commands/defs/defs.test.ts ("subtask commands" task.setSchedule, "M5a" leaving the backlog by a date,
// "M5b" a schedule change of an occurrence detaches it, "M5c" task.setReminders and defaults, "header order").
package com.todopia.appmands

import com.todopia.core.epochDayOfIso
import com.todopia.model.mutation.paths
import com.todopia.model.reminders.Reminder
import com.todopia.model.reminders.remindersOf
import com.todopia.model.schedule.SCHEDULE_PATHS
import com.todopia.model.schedule.Schedule
import com.todopia.model.schedule.SchedulePreset
import com.todopia.model.schedule.scheduleOf
import java.time.Instant
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue
import todopia.sync.v1.DayReminder
import todopia.sync.v1.Reminder as PbReminder
import todopia.sync.v1.ScheduleKind
import todopia.sync.v1.Task

private val MONDAY: Instant = Instant.parse("2026-11-16T12:00:00Z")
private const val WEEKLY = "FREQ=WEEKLY;BYDAY=MO"
private val MON = checkNotNull(epochDayOfIso("2026-11-16"))

private fun day(d: String) = Schedule.AllDay(d, d)

private fun series(rrule: String = WEEKLY, start: String = "2026-11-16", over: (Task) -> Task = { it }) =
    allDaySeries("w", rrule, start) { over(it.copy(list_id = INBOX, sort_key = "m", title = "Stand-up")) }

private fun bar(id: String, key: String, start: String = "2026-11-16", end: String = start, header: String = "") =
    allDay(top(id, key), start, end).copy(header_sort_key = header)

class TaskScheduleCommandsTest {
    private val setSchedule = TaskScheduleCommands.setSchedule

    private fun on(vararg tasks: Task, settings: todopia.sync.v1.UserSettings? = null) =
        harness(tasks = tasks.toList(), settings = settings, now = MONDAY)

    private fun copies(h: Harness) = h.store.tasks.values.filter {
        it.id != "w" && it.parent_task_id.isEmpty() &&
            it.deleted_at == null &&
            it.rrule.isEmpty() &&
            it.title == "Stand-up"
    }

    private fun w(h: Harness) = h.task("w")!!

    @Test
    fun setScheduleIsOneUpdateOfTheScheduleFieldsWithTheSessionsCoalesceKey() {
        val h = on(top("a", "a"))
        val r = h.result(setSchedule, TaskSchedule("a", day("2026-11-16"), "s1")) as CommandResult.Data
        assertEquals("sched:a:s1", r.coalesce)
        val sent = h.roundTrip(setSchedule, TaskSchedule("a", day("2026-11-16"), "s1"))
        assertEquals(SCHEDULE_PATHS, sent.single().paths)
        assertEquals(
            Triple(ScheduleKind.SCHEDULE_KIND_ALL_DAY, "2026-11-16", "2026-11-16"),
            h.task("a")!!.let {
                Triple(it.schedule_kind, it.start_date, it.end_date)
            }
        )
    }

    @Test
    fun setScheduleIsUnavailableForAMissingOrTrashedTaskAnEmptySessionAnUnchangedOrAnInvalidSchedule() {
        val h = on(allDay(top("a", "a"), "2026-11-16"), top("x", "b").copy(deleted_at = Instant.EPOCH))
        val ok = TaskSchedule("a", day("2026-11-17"), "s")
        assertTrue(h.available(setSchedule, ok))
        assertFalse(h.available(setSchedule, ok.copy(id = "nope")))
        assertFalse(h.available(setSchedule, ok.copy(id = "x")))
        assertFalse(h.available(setSchedule, ok.copy(session = "")))
        assertFalse(h.available(setSchedule, ok.copy(schedule = day("2026-11-16"))))
        assertFalse(h.available(setSchedule, ok.copy(schedule = Schedule.AllDay("2026-11-17", "2026-11-16"))))
        assertFalse(h.available(setSchedule, ok.copy(schedule = berlin("2026-11-16", 600, 600))))
        assertFalse(h.available(setSchedule, ok.copy(schedule = Schedule.AllDay("2026-01-01", "2027-01-03"))))
        assertEquals(RunOutcome.Unavailable, h.run(setSchedule, ok.copy(schedule = berlin("2026-11-16", 660, 600))))
        assertTrue(h.store.calls.isEmpty())
    }

    @Test
    fun theRunsOfOneSessionAreOneUndoStepThatRestoresTheScheduleFromBeforeTheFirst() {
        val h = on(allDay(top("a", "a"), "2026-11-10"))
        h.run(setSchedule, TaskSchedule("a", day("2026-11-16"), "s1"))
        h.run(setSchedule, TaskSchedule("a", berlin("2026-11-16", 600, 660), "s1"))
        assertEquals(2, h.store.calls.size)
        assertEquals(ScheduleKind.SCHEDULE_KIND_TIMED, h.task("a")!!.schedule_kind)
        h.runner.undo()
        val t = h.task("a")!!
        assertEquals(
            Triple(ScheduleKind.SCHEDULE_KIND_ALL_DAY, "2026-11-10", ""),
            Triple(t.schedule_kind, t.start_date, t.tz)
        )
        assertNull(t.start_at)
        assertFalse(h.runner.canUndo.value)
        h.runner.redo()
        assertEquals(ScheduleKind.SCHEDULE_KIND_TIMED, h.task("a")!!.schedule_kind)
        h.run(setSchedule, TaskSchedule("a", Schedule.None, "s2"))
        h.runner.undo()
        assertEquals(ScheduleKind.SCHEDULE_KIND_TIMED, h.task("a")!!.schedule_kind)
    }

    @Test
    fun aBacklogParentLeavesTheBacklogByADateWithItsBacklogSubtreeAndOneUndoRestoresAll() {
        val h = on(top("p", "a", status = BACKLOG), sub("c", "p", "a", status = BACKLOG))
        h.run(setSchedule, TaskSchedule("p", day("2026-11-16"), "s"))
        h.run(setSchedule, TaskSchedule("p", day("2026-11-17"), "s"))
        assertEquals(TODO to TODO, h.task("p")!!.status to h.task("c")!!.status)
        h.runner.undo()
        assertEquals(BACKLOG to BACKLOG, h.task("p")!!.status to h.task("c")!!.status)
        assertEquals(Schedule.None, scheduleOf(h.task("p")!!))
        assertFalse(h.runner.canUndo.value)
    }

    @Test
    fun aBacklogSubtaskOfABacklogParentTakesNoDate() {
        val h =
            on(
                top("p", "a", status = BACKLOG),
                sub("c", "p", "a", status = BACKLOG),
                top("q", "b"),
                sub("d", "q", "a", status = BACKLOG)
            )
        assertFalse(h.available(setSchedule, TaskSchedule("c", day("2026-11-16"), "s")))
        assertTrue(h.available(setSchedule, TaskSchedule("d", day("2026-11-16"), "s")))
        assertFalse(h.available(TaskScheduleCommands.schedulePreset, TaskPreset("c", SchedulePreset.TODAY)))
    }

    @Test
    fun aFirstDateGetsTheDefaultRemindersAMoveMasksNone() {
        val defaults =
            settings {
                it.copy(
                    default_reminders_all_day = listOf(PbReminder(day = DayReminder(days_before = 1, minute = 540)))
                )
            }
        val h = on(top("a", "a"), settings = defaults)
        h.run(setSchedule, TaskSchedule("a", day("2026-11-18"), "s"))
        assertTrue("reminders" in h.store.calls[0][0].paths)
        assertEquals(listOf(Reminder.AllDay(1, 540)), remindersOf(h.task("a")!!.reminders))
        h.run(setSchedule, TaskSchedule("a", day("2026-11-19"), "t"))
        assertFalse("reminders" in h.store.calls[1][0].paths)
    }

    @Test
    fun aScheduleChangeOfAnOccurrenceDetachesItEachCallItsOwnStep() {
        val h = on(series())
        val out = h.run(setSchedule, TaskSchedule("w", day("2026-11-25"), "s", "2026-11-23"))
        val copy = copies(h).single()
        assertEquals(RunOutcome.Ran(Detached(copy.id)), out)
        assertEquals(Pair(TODO, "2026-11-25"), copy.status to copy.start_date)
        assertEquals(listOf("2026-11-23"), w(h).exdates)
        h.run(setSchedule, TaskSchedule("w", day("2026-12-02"), "s", "2026-11-30"))
        assertEquals(listOf("2026-11-23", "2026-11-30"), w(h).exdates)
        h.runner.undo()
        assertEquals(listOf("2026-11-23"), w(h).exdates)
        assertEquals(listOf("2026-11-25"), copies(h).map { it.start_date })
        h.runner.undo()
        assertTrue(copies(h).isEmpty())
        assertFalse(h.runner.canUndo.value)
    }

    @Test
    fun theCurrentOccurrenceDetachesByTheSeriesAdvanceAndStaleOrEmptyChangesAreUnavailable() {
        val h = on(series())
        h.run(setSchedule, TaskSchedule("w", day("2026-11-17"), "s", "2026-11-16"))
        assertEquals(listOf("2026-11-17"), copies(h).map { it.start_date })
        assertEquals("2026-11-23", w(h).start_date)
        assertFalse(h.available(setSchedule, TaskSchedule("w", Schedule.None, "s", "2026-11-30")))
        assertFalse(h.available(setSchedule, TaskSchedule("w", day("2026-11-30"), "s", "2026-11-30")))
        assertFalse(h.available(setSchedule, TaskSchedule("w", day("2026-11-18"), "s", "2026-11-16")))
    }

    @Test
    fun theLastOccurrenceTakesTheChangeItselfAndDropsItsRepeat() {
        val h = on(series("$WEEKLY;COUNT=1"))
        assertEquals(
            RunOutcome.Ran(Detached("w")),
            h.run(setSchedule, TaskSchedule("w", day("2026-11-18"), "s", "2026-11-16"))
        )
        assertTrue(copies(h).isEmpty())
        assertEquals("2026-11-18" to "", w(h).start_date to w(h).rrule)
    }

    @Test
    fun withoutAnOccurrenceTheSeriesStartMovesAndNoDateClearsTheRepeat() {
        val h = on(series())
        h.run(setSchedule, TaskSchedule("w", day("2026-11-17"), "s"))
        assertEquals("2026-11-17" to WEEKLY, w(h).start_date to w(h).rrule)
        h.run(setSchedule, TaskSchedule("w", Schedule.None, "t"))
        assertEquals(ScheduleKind.SCHEDULE_KIND_NONE to "", w(h).schedule_kind to w(h).rrule)
        h.runner.undo()
        assertEquals("2026-11-17" to WEEKLY, w(h).start_date to w(h).rrule)
    }

    @Test
    fun aPresetWritesOneNormalUndoStep() {
        val h = on(top("a", "a"), top("b", "b"))
        val preset = TaskScheduleCommands.schedulePreset
        val r = h.result(preset, TaskPreset("a", SchedulePreset.TODAY)) as CommandResult.Data
        assertNull(r.coalesce)
        h.roundTrip(preset, TaskPreset("a", SchedulePreset.TODAY))
        assertEquals("2026-11-16", h.task("a")!!.start_date)
        h.run(preset, TaskPreset("b", SchedulePreset.NEXT_WEEK))
        // The UK week starts on Monday: the next one after Monday 16 Nov.
        assertEquals("2026-11-23", h.task("b")!!.start_date)
        assertFalse(h.available(preset, TaskPreset("a", SchedulePreset.TODAY)), "unchanged")
        assertNull(r.info, "only Remove date says so")
        val cleared = h.result(preset, TaskPreset("a", SchedulePreset.CLEAR)) as CommandResult.Data
        assertEquals(DateRemoved, cleared.info)
        h.run(preset, TaskPreset("a", SchedulePreset.CLEAR))
        assertEquals(ScheduleKind.SCHEDULE_KIND_NONE, h.task("a")!!.schedule_kind)
    }

    @Test
    fun aPresetOfABacklogParentTakesItsBacklogSubtreeOutInTheSameStep() {
        val h = on(top("p", "a", status = BACKLOG), sub("c", "p", "a", status = BACKLOG))
        val sent = h.roundTrip(TaskScheduleCommands.schedulePreset, TaskPreset("p", SchedulePreset.TOMORROW))
        assertEquals(listOf("p", "c"), sent.map { it.id })
        assertEquals("2026-11-17", h.task("p")!!.start_date)
    }

    @Test
    fun aPresetOnAnOccurrenceDetachesToThePresetsDateAndRemoveDateIsUnavailableThere() {
        val h = on(series())
        assertFalse(
            h.available(TaskScheduleCommands.schedulePreset, TaskPreset("w", SchedulePreset.CLEAR, "2026-11-23"))
        )
        h.run(TaskScheduleCommands.schedulePreset, TaskPreset("w", SchedulePreset.TOMORROW, "2026-11-23"))
        assertEquals(listOf("2026-11-17"), copies(h).map { it.start_date })
        assertEquals(listOf("2026-11-23"), w(h).exdates)
    }

    @Test
    fun aHeaderReorderWithinADayWritesHeaderKeysOnlyAsOneUndoStep() {
        val h = on(bar("a", "a"), bar("b", "b"), bar("c", "c"))
        val sent = h.roundTrip(TaskScheduleCommands.headerMove, TaskHeaderMove("c", MON, "a", "s"))
        assertEquals(setOf("header_sort_key"), sent.flatMap { it.paths }.toSet())
        // The unkeyed bar above the drop gets a key, so the group reads a, c, then the unkeyed b.
        val keys = listOf("a", "b", "c").associateWith { h.task(it)!!.header_sort_key }
        assertTrue(keys.getValue("a").isNotEmpty() && keys.getValue("a") < keys.getValue("c"), "$keys")
        assertEquals("", keys.getValue("b"))
        assertEquals("a", h.task("a")!!.sort_key)
        h.runner.undo()
        assertEquals(listOf("", "", ""), listOf("a", "b", "c").map { h.task(it)!!.header_sort_key })
    }

    @Test
    fun aHeaderMoveToAnotherDayWritesTheScheduleAndTheKeysInOneStep() {
        val h = on(bar("a", "a"), bar("b", "b"), bar("t", "t", "2026-11-17"))
        h.roundTrip(TaskScheduleCommands.headerMove, TaskHeaderMove("t", MON, null, "s", day("2026-11-16")))
        assertEquals(1, h.store.calls.size - 2, "one step (and its undo and redo)")
        val t = h.task("t")!!
        assertEquals("2026-11-16", t.start_date)
        // Keyed bars come before the unkeyed ones: t heads the group, a and b below it keep no key.
        assertTrue(t.header_sort_key.isNotEmpty())
        assertEquals(listOf("", ""), listOf("a", "b").map { h.task(it)!!.header_sort_key })
    }

    @Test
    fun aHeaderMoveThatChangesNothingIsUnavailable() {
        val h = on(bar("a", "a", header = "a1"), bar("b", "b", header = "a2"))
        assertFalse(h.available(TaskScheduleCommands.headerMove, TaskHeaderMove("b", MON, "a", "s")))
        assertFalse(h.available(TaskScheduleCommands.headerMove, TaskHeaderMove("a", MON, null, "")), "no session")
    }

    @Test
    fun aHeaderMoveOfAnOccurrenceOnTheSameDayKeysTheSeries() {
        val h = on(series(start = "2026-11-09"), bar("a", "a", header = "a1"))
        h.run(TaskScheduleCommands.headerMove, TaskHeaderMove("w", MON, null, "s", occurrence = "2026-11-16"))
        val key = w(h).header_sort_key
        assertTrue(key.isNotEmpty() && key < "a1")
        assertEquals(2, h.store.tasks.size, "no copy")
    }

    @Test
    fun aHeaderMoveOfADueOccurrenceToAnotherDayCreatesTheDetachedCopyWithItsHeaderKey() {
        val h = on(series("FREQ=WEEKLY;BYDAY=TU", "2026-11-10"), bar("a", "a", header = "a1"))
        val out = h.run(
            TaskScheduleCommands.headerMove,
            TaskHeaderMove("w", MON, null, "s", day("2026-11-16"), "2026-11-17")
        )
        val copy = h.store.tasks.values.single { it.id != "w" && it.id != "a" }
        assertEquals(RunOutcome.Ran(Detached(copy.id)), out)
        assertEquals("2026-11-16" to "", copy.start_date to copy.rrule)
        assertTrue(copy.header_sort_key.isNotEmpty() && copy.header_sort_key < "a1")
        assertEquals(listOf("2026-11-17"), w(h).exdates)
        assertEquals(1, h.store.calls.size)
    }

    @Test
    fun setRemindersIsOneUpdateMaskingRemindersInCanonicalOrder() {
        val h =
            on(
                berlin("2026-11-18", 600, 660).let { s ->
                    top(
                        "a",
                        "a"
                    ).copy(
                        schedule_kind = ScheduleKind.SCHEDULE_KIND_TIMED,
                        start_at = s.startAt,
                        end_at = s.endAt,
                        tz = s.tz
                    )
                }
            )
        val sent = h.roundTrip(
            TaskScheduleCommands.setReminders,
            TaskReminders("a", listOf(Reminder.Timed(5), Reminder.Timed(60)))
        )
        assertEquals(listOf("reminders"), sent.single().paths)
        assertEquals(listOf(Reminder.Timed(60), Reminder.Timed(5)), remindersOf(h.task("a")!!.reminders))
    }

    @Test
    fun theRemindersOfOneSessionAreOneUndoEntryWithoutASessionTwo() {
        val r0 = Reminder.AllDay(0, 540)
        val r1 = Reminder.AllDay(1, 540)
        val h = on(allDay(top("a", "a"), "2026-11-18"))
        val c = TaskScheduleCommands.setReminders
        assertEquals("remind:a:s", (h.result(c, TaskReminders("a", listOf(r0), "s")) as CommandResult.Data).coalesce)
        h.run(c, TaskReminders("a", listOf(r0), "s"))
        h.run(c, TaskReminders("a", listOf(r1, r0), "s"))
        h.runner.undo()
        assertTrue(h.task("a")!!.reminders.isEmpty())
        assertFalse(h.runner.canUndo.value)
        val g = on(allDay(top("a", "a"), "2026-11-18"))
        g.run(c, TaskReminders("a", listOf(r0)))
        g.run(c, TaskReminders("a", listOf(Reminder.AllDay(2, 540))))
        g.runner.undo()
        assertEquals(listOf(r0), remindersOf(g.task("a")!!.reminders))
    }

    @Test
    fun setRemindersIsUnavailableForATrashedMissingOrUnscheduledTaskTheOtherKindOrAnUnchangedList() {
        val s = berlin("2026-11-18", 600, 660)
        val timed = top(
            "a",
            "a"
        ).copy(
            schedule_kind = ScheduleKind.SCHEDULE_KIND_TIMED,
            start_at = s.startAt,
            end_at = s.endAt,
            tz = s.tz,
            reminders = listOf(PbReminder(before_min = 15))
        )
        val h = on(timed, top("u", "u"), allDay(top("x", "x"), "2026-11-18").copy(deleted_at = Instant.EPOCH))
        fun ok(rs: List<Reminder>, id: String = "a") =
            h.available(TaskScheduleCommands.setReminders, TaskReminders(id, rs))
        assertTrue(ok(listOf(Reminder.Timed(30))))
        assertTrue(ok(emptyList()))
        assertFalse(ok(listOf(Reminder.Timed(15))), "unchanged")
        assertFalse(ok(listOf(Reminder.AllDay(0, 540))), "the other kind")
        assertFalse(ok(listOf(Reminder.Timed(5), Reminder.Timed(5))), "a duplicate")
        assertFalse(ok(listOf(0, 5, 10, 15, 30, 60).map { Reminder.Timed(it) }), "more than 5")
        assertFalse(ok(listOf(Reminder.Timed(30)), "u"), "unscheduled")
        assertFalse(ok(listOf(Reminder.AllDay(0, 540)), "x"), "trashed")
        assertFalse(ok(listOf(Reminder.Timed(30)), "nope"))
    }
}
