// Port of the task.setRepeat / task.skipOccurrence / task.detachOccurrence cases and the "redo of the repeat steps" of
// web/src/lib/commands/defs/defs.test.ts ("M5b").
package com.todopia.appmands

import com.todopia.core.epochDayOfIso
import com.todopia.model.repeat.RepeatMode
import java.time.Instant
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue
import todopia.sync.v1.RepeatMode as PbRepeatMode
import todopia.sync.v1.Task

private val MONDAY: Instant = Instant.parse("2026-11-16T12:00:00Z")
private const val WEEKLY = "FREQ=WEEKLY;BYDAY=MO"

private fun series(rrule: String = WEEKLY, over: (Task) -> Task = { it }) =
    allDaySeries("w", rrule, "2026-11-16") { over(it.copy(list_id = INBOX, sort_key = "m", title = "Stand-up")) }

class TaskRepeatCommandsTest {
    private val setRepeat = TaskRepeatCommands.setRepeat

    // Completion keeps the date here (`done_keeps_date`): these cases are about the copies, not the move to today.
    private fun on(vararg tasks: Task) =
        harness(tasks = tasks.toList(), settings = settings { it.copy(done_keeps_date = true) }, now = MONDAY)

    private fun w(h: Harness) = h.task("w")!!

    private fun copies(h: Harness) = h.store.tasks.values.filter {
        it.id != "w" && it.title == "Stand-up" &&
            it.deleted_at == null
    }

    @Test
    fun anUndatedTaskIsDatedTodayInTheSameStepDontRepeatClearsAndTheStartSnapsToTheRule() {
        val h = on(top("a", "a"), allDay(top("b", "b"), "2026-11-17"))
        h.roundTrip(setRepeat, TaskRepeat("a", "FREQ=DAILY"))
        val a = h.task("a")!!
        assertEquals(
            Triple("2026-11-16", "FREQ=DAILY", PbRepeatMode.REPEAT_MODE_DUE),
            Triple(a.start_date, a.rrule, a.repeat_mode)
        )
        h.run(setRepeat, TaskRepeat("a", ""))
        assertEquals("2026-11-16" to "", h.task("a")!!.start_date to h.task("a")!!.rrule)
        h.run(setRepeat, TaskRepeat("b", "FREQ=WEEKLY;BYDAY=MO,WE"))
        assertEquals("2026-11-18", h.task("b")!!.start_date)
    }

    @Test
    fun setRepeatIsUnavailableForADoneOrTrashedTaskAnUnchangedRuleCompletionModeWithByPartsABadRuleASubtaskRepeats() {
        val h =
            on(
                series(),
                top("p", "p"),
                sub("s", "p", "a"),
                top("d", "d", status = DONE),
                top("x", "x").copy(deleted_at = Instant.EPOCH),
                top("n", "n", status = NOTE)
            )
        for (id in listOf("d", "x", "nope", "n")) assertFalse(h.available(setRepeat, TaskRepeat(id, "FREQ=DAILY")), id)
        assertTrue(h.available(setRepeat, TaskRepeat("s", "FREQ=DAILY"))) // ADR 0068
        assertFalse(h.available(setRepeat, TaskRepeat("w", WEEKLY)))
        assertFalse(h.available(setRepeat, TaskRepeat("w", WEEKLY, RepeatMode.COMPLETION)))
        assertTrue(h.available(setRepeat, TaskRepeat("w", "FREQ=WEEKLY", RepeatMode.COMPLETION)))
        assertFalse(h.available(setRepeat, TaskRepeat("w", "FREQ=DAILY;INTERVAL=1")))
        assertFalse(h.available(setRepeat, TaskRepeat("p", "")))
    }

    @Test
    fun anOmittedModeKeepsTheTasksOwn() {
        val h = on(series("FREQ=DAILY") { it.copy(repeat_mode = PbRepeatMode.REPEAT_MODE_COMPLETION) })
        assertFalse(h.available(setRepeat, TaskRepeat("w", WEEKLY)))
        h.run(setRepeat, TaskRepeat("w", "FREQ=DAILY;INTERVAL=2"))
        assertEquals(PbRepeatMode.REPEAT_MODE_COMPLETION, w(h).repeat_mode)
    }

    @Test
    fun twoCallsWithOneSessionAreOneUndoStep() {
        val h = on(top("a", "a"))
        h.run(setRepeat, TaskRepeat("a", "FREQ=DAILY", session = "p"))
        h.run(setRepeat, TaskRepeat("a", "FREQ=DAILY;INTERVAL=2", session = "p"))
        assertEquals("FREQ=DAILY;INTERVAL=2", h.task("a")!!.rrule)
        h.runner.undo()
        assertEquals("" to "", h.task("a")!!.rrule to h.task("a")!!.start_date)
        assertFalse(h.runner.canUndo.value)
        assertEquals(
            "repeat:a:q",
            (h.result(setRepeat, TaskRepeat("a", "FREQ=WEEKLY", session = "q")) as CommandResult.Data).coalesce
        )
        assertNull((h.result(setRepeat, TaskRepeat("a", "FREQ=WEEKLY")) as CommandResult.Data).coalesce)
    }

    @Test
    fun aBacklogTaskIsDatedAndTakenOutOfTheBacklogWithItsBacklogSubtreeInOneStep() {
        val h = on(top("p", "a", status = BACKLOG), sub("c", "p", "a", status = BACKLOG))
        val sent = h.roundTrip(setRepeat, TaskRepeat("p", "FREQ=DAILY"))
        assertEquals(listOf("p", "c"), sent.map { it.id })
        assertEquals(TODO to TODO, h.task("p")!!.status to h.task("c")!!.status)
    }

    @Test
    fun skipExdatesAVirtualOneAdvancesTheCurrentOneAndSaysWhereTheSelectionGoes() {
        val h = on(series())
        val out = h.run(TaskRepeatCommands.skipOccurrence, Subject("w", "2026-11-23"))
        assertEquals(listOf("2026-11-23"), w(h).exdates)
        assertEquals(RunOutcome.Ran(Skipped(epochDayOfIso("2026-11-30"), Subject("w", "2026-11-16"))), out)
        val again = h.run(TaskRepeatCommands.skipOccurrence, Subject("w"))
        assertEquals("2026-11-30", w(h).start_date)
        assertTrue(w(h).exdates.isEmpty())
        assertEquals(RunOutcome.Ran(Skipped(epochDayOfIso("2026-11-30"), Subject("w", "2026-11-30"))), again)
    }

    @Test
    fun skipInCompletionModeMovesASelectionToTheSeriesWithoutAnOccurrence() {
        val h = on(series("FREQ=DAILY") { it.copy(repeat_mode = PbRepeatMode.REPEAT_MODE_COMPLETION) })
        val out = h.run(TaskRepeatCommands.skipOccurrence, Subject("w"))
        assertEquals(Subject("w"), ((out as RunOutcome.Ran).info as Skipped).select)
    }

    @Test
    fun completionModeSkipOfACurrentOccurrenceAheadOfTodayStepsFromItNotFromToday() {
        val h =
            on(
                allDaySeries("w", "FREQ=DAILY;INTERVAL=2", "2026-11-19") {
                    it.copy(list_id = INBOX, repeat_mode = PbRepeatMode.REPEAT_MODE_COMPLETION)
                }
            )
        h.run(TaskRepeatCommands.skipOccurrence, Subject("w"))
        assertEquals("2026-11-21", w(h).start_date)
    }

    @Test
    fun skipIsUnavailableAtTheLastOccurrenceAndForATaskThatDoesNotRepeat() {
        assertFalse(on(series("$WEEKLY;COUNT=1")).available(TaskRepeatCommands.skipOccurrence, Subject("w")))
        assertFalse(on(top("a", "a")).available(TaskRepeatCommands.skipOccurrence, Subject("a")))
    }

    @Test
    fun detachMakesAToDoCopyOfTheOccurrenceForTheEditor() {
        val h = on(series())
        val out = h.run(TaskRepeatCommands.detachOccurrence, Subject("w", "2026-11-23"))
        val copy = copies(h).single()
        assertEquals(RunOutcome.Ran(Detached(copy.id)), out)
        assertEquals(Triple(TODO, "2026-11-23", ""), Triple(copy.status, copy.start_date, copy.rrule))
        assertEquals(listOf("2026-11-23"), w(h).exdates)
        h.run(TaskRepeatCommands.detachOccurrence, Subject("w", "2026-11-30"))
        assertFalse(h.available(TaskRepeatCommands.detachOccurrence, Subject("w", "2026-11-30")))
        assertFalse(on(top("a", "a")).available(TaskRepeatCommands.detachOccurrence, Subject("a")))
    }

    @Test
    fun redoOfACompletionBringsTheCopyBackByItsIdAndAdvancesTheSeriesAgain() {
        val h = on(series(), sub("c", "w", "a", status = DONE))
        h.roundTrip(TaskCloseCommands.toggleDone, Subject("w"))
        val copy = copies(h).single()
        assertEquals("2026-11-23", w(h).start_date)
        assertEquals(TODO, h.task("c")!!.status, "the done subtask reopens again")
        h.runner.undo()
        assertNull(h.task(copy.id))
        h.runner.redo()
        assertEquals(copy, h.task(copy.id))
    }

    // ADR 0068, superseding A6: a subtask repeats as a top-level task does.

    /** The weekly subtask s of p (Mondays from 16 Nov). */
    private fun subSeries(over: (Task) -> Task = { it }) = allDaySeries("s", WEEKLY, "2026-11-16") {
        over(it.copy(list_id = INBOX, parent_task_id = "p", sort_key = "b", title = "Stretch"))
    }

    private fun children(h: Harness) =
        h.store.tasks.values.filter { it.parent_task_id == "p" && it.deleted_at == null }.sortedBy { it.sort_key }

    @Test
    fun setRepeatOnASubtaskMakesItASeriesIndentAndMoveNestASeriesItsRuleKept() {
        val h = on(top("p", "p"), allDay(sub("a", "p", "a"), "2026-11-17"), series { it.copy(sort_key = "q") })
        assertTrue(h.run(setRepeat, TaskRepeat("a", "FREQ=DAILY")) is RunOutcome.Ran)
        val a = h.task("a")!!
        assertEquals(listOf("p", "FREQ=DAILY", "2026-11-17"), listOf(a.parent_task_id, a.rrule, a.start_date))
        assertTrue(com.todopia.model.repeat.Series.of(a) != null)
        assertTrue(h.available(TaskPlaceCommands.indent, TaskIndent("w")))
        assertTrue(h.run(TaskPlaceCommands.move, TaskMove("w", INBOX, "p", 0)) is RunOutcome.Ran)
        assertEquals(listOf("p", WEEKLY, "2026-11-16"), listOf(w(h).parent_task_id, w(h).rrule, w(h).start_date))
    }

    @Test
    fun aBacklogSubtaskOfABacklogParentTakesNoRuleUnderAToDoParentItDoes() {
        // A rule would date it, C4.
        val h = on(
            top("p", "p", status = BACKLOG),
            sub("a", "p", "a", status = BACKLOG),
            top("q", "q"),
            sub("b", "q", "a", status = BACKLOG)
        )
        assertFalse(h.available(setRepeat, TaskRepeat("a", "FREQ=DAILY")))
        assertTrue(h.run(setRepeat, TaskRepeat("b", "FREQ=DAILY")) is RunOutcome.Ran)
        val b = h.task("b")!!
        assertEquals(listOf("2026-11-16", "FREQ=DAILY", "q"), listOf(b.start_date, b.rrule, b.parent_task_id))
        assertEquals(TODO, b.status)
    }

    @Test
    fun completingARepeatingSubtaskADoneCopyUnderTheSameParentAfterItsSiblingsTheSeriesAdvancesOneUndo() {
        val h = on(
            top("p", "p"),
            sub("d", "p", "a", status = DONE),
            subSeries(),
            sub("c", "p", "c")
        )
        h.roundTrip(TaskCloseCommands.toggleDone, Subject("s"))
        val copy = children(h).single { it.id !in setOf("d", "s", "c") }
        assertEquals(
            listOf("p", INBOX, "2026-11-16", "", "Stretch"),
            listOf(copy.parent_task_id, copy.list_id, copy.start_date, copy.rrule, copy.title)
        )
        assertEquals(DONE, copy.status)
        assertEquals(listOf("d", "s", "c", copy.id), children(h).map { it.id })
        val s = h.task("s")!!
        assertEquals(listOf("p", "2026-11-23", WEEKLY), listOf(s.parent_task_id, s.start_date, s.rrule))
        assertEquals(TODO, s.status)
        // The parent and its other subtasks are untouched.
        assertEquals(listOf(TODO, DONE, TODO), listOf("p", "d", "c").map { h.task(it)!!.status })
    }

    @Test
    fun aVirtualOccurrenceCompletesOrDetachesIntoACopyUnderTheSameParent() {
        val h = on(top("p", "p"), subSeries())
        assertTrue(h.run(TaskCloseCommands.toggleDone, Subject("s", "2026-11-23")) is RunOutcome.Ran)
        val to = com.todopia.model.schedule.Schedule.AllDay("2026-12-02", "2026-12-02")
        val moved = TaskSchedule("s", to, "g", "2026-11-30")
        assertTrue(h.run(TaskScheduleCommands.setSchedule, moved) is RunOutcome.Ran)
        val made = children(h).filter { it.id != "s" }
        assertEquals(
            listOf(listOf("p", DONE, "2026-11-23", ""), listOf("p", TODO, "2026-12-02", "")),
            made.map { listOf(it.parent_task_id, it.status, it.start_date, it.rrule) }
        )
        val s = h.task("s")!!
        assertEquals("2026-11-16" to listOf("2026-11-23", "2026-11-30"), s.start_date to s.exdates)
    }

    @Test
    fun completingTheParentCompletesTheRepeatingSubtaskAsAPlainOneItsSeriesEndsItsRuleStaysReopeningResumes() {
        val h = on(top("p", "p"), subSeries())
        assertTrue(h.run(TaskCloseCommands.toggleDone, Subject("p")) is RunOutcome.Ran)
        val s = h.task("s")!!
        assertEquals(listOf<Any>(DONE, "2026-11-16", WEEKLY), listOf(s.status, s.start_date, s.rrule))
        assertNull(com.todopia.model.repeat.Series.of(s))
        assertEquals(listOf("s"), children(h).map { it.id }) // no copy
        assertTrue(h.run(TaskCloseCommands.toggleDone, Subject("s")) is RunOutcome.Ran)
        val again = h.task("s")!!
        assertEquals(TODO to "2026-11-16", again.status to again.start_date)
        assertTrue(com.todopia.model.repeat.Series.of(again) != null)
    }

    @Test
    fun aRepeatingParentsAdvanceReopensItsDoneSubtasksAndLeavesARepeatingSubtasksOwnRuleAndSchedule() {
        val h = on(
            series(),
            sub("d", "w", "a", status = DONE),
            allDaySeries("s", "FREQ=DAILY", "2026-11-18") {
                it.copy(list_id = INBOX, parent_task_id = "w", sort_key = "b")
            }
        )
        assertTrue(h.run(TaskCloseCommands.toggleDone, Subject("w")) is RunOutcome.Ran)
        assertEquals("2026-11-23", w(h).start_date)
        assertEquals(TODO, h.task("d")!!.status)
        val s = h.task("s")!!
        assertEquals(listOf("2026-11-18", "FREQ=DAILY", "w"), listOf(s.start_date, s.rrule, s.parent_task_id))
        assertEquals(TODO, s.status)
    }

    @Test
    fun skipAndDetachAndDeleteScopesRedo() {
        val h = on(series("$WEEKLY;COUNT=5"))
        h.roundTrip(TaskRepeatCommands.skipOccurrence, Subject("w", "2026-11-23"))
        h.roundTrip(TaskRepeatCommands.detachOccurrence, Subject("w", "2026-11-30"))
        h.roundTrip(
            TaskCloseCommands.deleteRepeat,
            TaskDeleteRepeat("w", com.todopia.model.repeat.DeleteScope.FUTURE, "2026-12-07")
        )
        h.roundTrip(
            TaskCloseCommands.deleteRepeat,
            TaskDeleteRepeat("w", com.todopia.model.repeat.DeleteScope.UNFINISHED)
        )
    }
}
