// Port of the task.unscheduleTo cases of web/src/lib/commands/defs/defs.test.ts ("calendar-to-sidebar drag").
package com.todopia.appmands

import com.todopia.model.schedule.Schedule
import com.todopia.model.schedule.scheduleOf
import java.time.Instant
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue
import todopia.sync.v1.Reminder as PbReminder
import todopia.sync.v1.ScheduleKind
import todopia.sync.v1.Task

private const val WEEKLY = "FREQ=WEEKLY;BYDAY=MO"

class UnscheduleToTest {
    private val cmd = TaskScheduleCommands.unscheduleTo

    /** A timed task on Wednesday 10:00–11:00 with a 15-minute reminder. */
    private fun timed(id: String, key: String, list: String = INBOX): Task {
        val s = berlin("2026-11-18", 600, 660)
        return top(id, key, list).copy(
            schedule_kind = ScheduleKind.SCHEDULE_KIND_TIMED,
            start_at = s.startAt,
            end_at = s.endAt,
            tz = s.tz,
            reminders = listOf(PbReminder(before_min = 15))
        )
    }

    private fun topIds(h: Harness, list: String) = h.store.tasks.values
        .filter { it.list_id == list && it.parent_task_id.isEmpty() && it.deleted_at == null }
        .sortedBy { it.sort_key }
        .map { it.id }

    @Test
    fun aMoveRemovesTheDateAndItsRemindersAndPutsTheTaskThereInOneUndoStep() {
        val h = harness(
            tasks = listOf(timed("a", "m"), top("b", "b", L1), top("c", "c", L1)),
            lists = listOf(list(L1))
        )
        h.roundTrip(cmd, TaskUnscheduleTo("a", TaskDropTo.Move(L1, null, 1)))
        val a = h.task("a")!!
        assertEquals(Schedule.None, scheduleOf(a))
        assertTrue(a.reminders.isEmpty())
        assertEquals(listOf("b", "a", "c"), topIds(h, L1))
        assertEquals(1, h.store.calls.size - 2, "one step (the round trip's undo and redo are the other two)")
        h.runner.undo()
        assertEquals(ScheduleKind.SCHEDULE_KIND_TIMED, h.task("a")!!.schedule_kind)
        assertEquals(listOf(PbReminder(before_min = 15)), h.task("a")!!.reminders)
        assertEquals(INBOX, h.task("a")!!.list_id)
    }

    @Test
    fun itsOwnPlaceStillRemovesTheDate() {
        val h = harness(tasks = listOf(timed("a", "m"), top("b", "z")))
        val sent = h.step(cmd, TaskUnscheduleTo("a", TaskDropTo.Move(INBOX, null, 0)))!!
        assertEquals(1, sent.size, "the clearing alone")
        h.run(cmd, TaskUnscheduleTo("a", TaskDropTo.Move(INBOX, null, 0)))
        assertEquals(Schedule.None, scheduleOf(h.task("a")!!))
        assertEquals(listOf("a", "b"), topIds(h, INBOX))
    }

    @Test
    fun aPriorityGroupSetsThePriorityAndTheSamePriorityOnlyRemovesTheDate() {
        val h = harness(tasks = listOf(timed("a", "m")))
        h.roundTrip(cmd, TaskUnscheduleTo("a", TaskDropTo.Priority(3)))
        assertEquals(3, h.task("a")!!.priority)
        assertEquals(Schedule.None, scheduleOf(h.task("a")!!))
        val g = harness(tasks = listOf(timed("a", "m")))
        assertEquals(1, g.step(cmd, TaskUnscheduleTo("a", TaskDropTo.Priority(0)))!!.size)
    }

    @Test
    fun aSeriesAnUnscheduledATrashedOrAMissingTaskAndARefusedTargetAreUnavailable() {
        val series = timed("s", "s").copy(rrule = WEEKLY)
        val trashed = timed("x", "x").copy(deleted_at = Instant.EPOCH)
        val h = harness(tasks = listOf(timed("a", "a"), series, top("u", "u"), trashed, timed("p", "p")))
        val home = TaskDropTo.Move(INBOX, null, 0)
        assertTrue(h.available(cmd, TaskUnscheduleTo("a", home)))
        assertFalse(h.available(cmd, TaskUnscheduleTo("s", home)), "a series: its rule would go")
        assertFalse(h.available(cmd, TaskUnscheduleTo("u", home)), "no date to remove")
        assertFalse(h.available(cmd, TaskUnscheduleTo("x", home)), "trashed")
        assertFalse(h.available(cmd, TaskUnscheduleTo("nope", home)))
        assertFalse(h.available(cmd, TaskUnscheduleTo("a", TaskDropTo.Move(INBOX, "a", 0))), "into itself")
        assertFalse(h.available(cmd, TaskUnscheduleTo("a", TaskDropTo.Move(INBOX, null, -1))))
        assertFalse(h.available(cmd, TaskUnscheduleTo("a", TaskDropTo.Priority(7))))
        assertEquals(RunOutcome.Unavailable, h.run(cmd, TaskUnscheduleTo("s", home)))
        assertTrue(h.store.calls.isEmpty())
    }
}
