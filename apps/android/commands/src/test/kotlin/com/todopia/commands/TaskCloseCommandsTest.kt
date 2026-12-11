// Port of the task.toggleDone / task.toggleWontDo / task.delete / task.deleteRepeat / task.toggleBacklog cases of
// web/src/lib/commands/defs/defs.test.ts ("task commands", "subtask commands", "M5a", "M5b", "task.toggleWontDo",
// "completing moves the task to today").
package com.todopia.appmands

import com.todopia.core.atWallTime
import com.todopia.core.epochDayOfIso
import com.todopia.core.parseIsoDate
import com.todopia.model.mutation.paths
import com.todopia.model.repeat.DeleteScope
import com.todopia.model.schedule.Schedule
import com.todopia.model.schedule.scheduleOf
import com.todopia.model.schedule.withSchedule
import java.time.Instant
import java.time.ZoneId
import java.util.Locale
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertIs
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue
import todopia.sync.v1.Op
import todopia.sync.v1.RepeatMode
import todopia.sync.v1.ScheduleKind
import todopia.sync.v1.Task
import todopia.sync.v1.TaskStatus

private val WONT = TaskStatus.TASK_STATUS_WONT_DO

/** Monday 16 Nov 2026, noon UTC. */
private val MONDAY: Instant = Instant.parse("2026-11-16T12:00:00Z")
private const val WEEKLY = "FREQ=WEEKLY;BYDAY=MO"

/** The weekly stand-up on Mondays from 16 Nov (current), so 23 and 30 Nov are virtual occurrences. */
private fun series(rrule: String = WEEKLY, over: (Task) -> Task = { it }) =
    allDaySeries("w", rrule, "2026-11-16") { over(it.copy(list_id = INBOX, sort_key = "m", title = "Stand-up")) }

private fun day(iso: String) = checkNotNull(epochDayOfIso(iso))

class TaskCloseCommandsTest {
    private val toggleDone = TaskCloseCommands.toggleDone
    private val toggleWontDo = TaskCloseCommands.toggleWontDo

    /** Completion keeps the date here (`done_keeps_date`): these cases are about the copies, not the move to today. */
    private fun on(
        vararg tasks: Task,
        tags: List<todopia.sync.v1.Tag> = emptyList(),
        links: List<todopia.sync.v1.TaskTag> = emptyList()
    ) = harness(tasks = tasks.toList(), tags = tags, links = links, settings = keepsDate, now = MONDAY)

    private val keepsDate = settings { it.copy(done_keeps_date = true) }

    private fun copies(h: Harness) = h.store.tasks.values.filter {
        it.id != "w" && it.parent_task_id.isEmpty() &&
            it.deleted_at == null
    }

    private fun w(h: Harness) = h.task("w")!!

    @Test
    fun toggleDoneFlipsTheStatus() {
        val h = harness(tasks = listOf(top("a", "a")), settings = keepsDate)
        val out = h.run(toggleDone, Subject("a"))
        assertEquals(RunOutcome.Ran(Closed(DONE, listOf("a"), null, null)), out)
        assertEquals(DONE, h.task("a")!!.status)
        assertEquals(listOf("status"), h.store.calls.single().single().paths)
        assertEquals(RunOutcome.Ran(null), h.run(toggleDone, Subject("a")))
        assertEquals(TODO, h.task("a")!!.status)
    }

    @Test
    fun toggleDoneOfAMissingTaskOrANoteDoesNothing() {
        val h = harness(tasks = listOf(top("n", "a", status = NOTE)))
        assertEquals(RunOutcome.Unavailable, h.run(toggleDone, Subject("zzz")))
        assertFalse(h.available(toggleDone, Subject("n")))
        assertFalse(h.available(toggleWontDo, Subject("n")))
    }

    @Test
    fun completingAParentClosesThreeLevelsInOneStepAWontDoSubtaskKeepsItsStatus() {
        val h =
            harness(
                tasks = listOf(
                    top("p", "a"),
                    sub("c1", "p", "a"),
                    sub("c2", "p", "b"),
                    sub("g", "c1", "a"),
                    sub("w", "p", "c", status = WONT)
                ),
                settings = keepsDate
            )
        val sent = h.roundTrip(toggleDone, Subject("p"))
        assertEquals(listOf("p", "c1", "g", "c2"), sent.map { it.id })
        assertEquals(
            listOf(DONE, DONE, DONE, DONE, WONT),
            listOf("p", "c1", "g", "c2", "w").map {
                h.task(it)!!.status
            }
        )
    }

    @Test
    fun reopeningASubtaskReopensItsDoneAncestorsInTheSameStep() {
        val h =
            harness(
                tasks = listOf(
                    top("p", "a", status = DONE),
                    sub("c", "p", "a", status = DONE),
                    sub("g", "c", "a", status = DONE)
                )
            )
        h.roundTrip(toggleDone, Subject("g"))
        assertEquals(listOf(TODO, TODO, TODO), listOf("p", "c", "g").map { h.task(it)!!.status })
    }

    @Test
    fun reopeningInTheBacklogPanelKeepsAnUndatedTaskThereAndADatedOneToDo() {
        val h =
            harness(
                tasks = listOf(
                    top("a", "a", status = DONE),
                    top("b", "b", status = DONE),
                    allDay(top("dated", "c", status = DONE), "2026-11-16")
                )
            )
        h.run(toggleDone, Subject("a"))
        assertEquals(TODO, h.task("a")!!.status)
        h.env = CommandEnvironment(ZONE, Locale.UK, ::themeScheme, Panel.BACKLOG, false)
        h.run(toggleDone, Subject("b"))
        assertEquals(BACKLOG, h.task("b")!!.status)
        h.run(toggleDone, Subject("dated"))
        assertEquals(TODO, h.task("dated")!!.status)
    }

    @Test
    fun aVirtualOccurrenceCompletesByADoneCopyAndAnExdateOneUndoRemovesBoth() {
        val g = uid(41)
        val h =
            on(
                series(),
                tags = listOf(tag(g, "g")),
                links = listOf(todopia.sync.v1.TaskTag(id = uid(42), task_id = "w", tag_id = g))
            )
        val out = h.run(toggleDone, Subject("w", "2026-11-23"))
        val copy = copies(h).single()
        assertEquals(Triple(DONE, "2026-11-23", ""), Triple(copy.status, copy.start_date, copy.rrule))
        assertEquals("Stand-up", copy.title)
        assertEquals(listOf(g), h.store.links.values.filter { it.task_id == copy.id }.map { it.tag_id })
        assertEquals(listOf("2026-11-23"), w(h).exdates)
        assertEquals("2026-11-16", w(h).start_date)
        assertEquals(
            RunOutcome.Ran(Closed(DONE, listOf("w", copy.id), OccurrenceNotice.Next(day("2026-11-30")), copy.id)),
            out
        )
        assertEquals(1, h.store.calls.size)
        h.runner.undo()
        assertNull(h.task(copy.id))
        assertTrue(w(h).exdates.isEmpty())
        assertFalse(h.runner.canUndo.value)
    }

    @Test
    fun aSeriesWithoutAnOccurrenceCompletesItsCurrentOneAndAdvances() {
        val h = on(series())
        val sent = h.roundTrip(toggleDone, Subject("w"))
        val copy = copies(h).single()
        assertEquals(Pair(DONE, "2026-11-16"), copy.status to copy.start_date)
        assertEquals(Triple("2026-11-23", TODO, WEEKLY), Triple(w(h).start_date, w(h).status, w(h).rrule))
        assertEquals(Op.OP_CREATE, sent.first().op)
    }

    @Test
    fun theLastOccurrenceCompletesTheTaskItselfAndTheNoticeSaysTheSeriesEnded() {
        val h = on(series("$WEEKLY;COUNT=1"))
        val out = h.run(toggleDone, Subject("w"))
        assertEquals(DONE, w(h).status)
        assertTrue(copies(h).isEmpty())
        assertEquals(RunOutcome.Ran(Closed(DONE, listOf("w"), OccurrenceNotice.SeriesEnded, null)), out)
    }

    @Test
    fun aStaleOccurrenceIsUnavailable() {
        val h = on(series())
        assertFalse(h.available(toggleDone, Subject("w", "2026-11-17")))
        assertEquals(RunOutcome.Unavailable, h.run(toggleDone, Subject("w", "2026-11-17")))
    }

    @Test
    fun wontDoClosesTheTaskAndItsOpenSubtasksAndNeverCelebrates() {
        val h = harness(tasks = listOf(top("p", "a"), sub("c", "p", "a"), sub("d", "p", "b", status = DONE)))
        val out = h.run(toggleWontDo, Subject("p"))
        assertEquals(RunOutcome.Ran(Closed(WONT, emptyList(), null, null)), out)
        assertEquals(listOf(WONT, WONT, DONE), listOf("p", "c", "d").map { h.task(it)!!.status })
        h.runner.undo()
        assertEquals(listOf(TODO, TODO, DONE), listOf("p", "c", "d").map { h.task(it)!!.status })
    }

    @Test
    fun wontDoOnAWontDoTaskReopensItAndXReopensItToo() {
        val h =
            harness(
                tasks = listOf(top("a", "a", status = WONT), top("b", "b", status = WONT), top("d", "c", status = DONE))
            )
        h.roundTrip(toggleWontDo, Subject("a"))
        assertEquals(TODO, h.task("a")!!.status)
        h.run(toggleDone, Subject("b"))
        assertEquals(TODO, h.task("b")!!.status, "x reopens a won't-do task, never marks it done")
        h.run(toggleWontDo, Subject("d"))
        assertEquals(WONT, h.task("d")!!.status, "a done task is marked won't do")
    }

    @Test
    fun wontDoOnAnOccurrenceMakesAWontDoCopy() {
        val h = on(series())
        val out = h.run(toggleWontDo, Subject("w", "2026-11-23"))
        val copy = copies(h).single()
        assertEquals(WONT, copy.status)
        val info = assertIs<Closed>((out as RunOutcome.Ran).info)
        assertTrue(info.celebrate.isEmpty())
    }

    /**
     * A parent with open subtasks of every open kind (to-do, backlog, a grandchild) and subtasks closed or kept before
     * (done a day earlier, won't do, a note): the closing is one step, and its one undo reopens exactly what it closed.
     */
    private fun family(parent: Task = top("p", "a")) = listOf(
        parent,
        sub("c1", parent.id, "a"),
        sub("c2", parent.id, "b", status = BACKLOG),
        sub("g", "c1", "a"),
        sub("d", parent.id, "c", status = DONE).copy(completed_at = Instant.parse("2026-11-15T08:00:00Z")),
        sub("x", parent.id, "d", status = WONT).copy(completed_at = Instant.parse("2026-11-14T08:00:00Z")),
        sub("n", parent.id, "e", status = NOTE)
    )

    private fun statuses(h: Harness) = listOf("c1", "c2", "g", "d", "x", "n").map { h.task(it)!!.status }

    @Test
    fun undoingACompletionOrAWontDoReopensExactlyTheSubtasksItClosed() {
        for ((command, status) in listOf(toggleDone to DONE, toggleWontDo to WONT)) {
            val h = harness(tasks = family())
            val before = h.state()
            assertIs<RunOutcome.Ran>(h.run(command, Subject("p")))
            assertEquals(1, h.store.calls.size, "${command.id}: the parent and its subtasks in one step")
            assertEquals(status, h.task("p")!!.status)
            assertEquals(listOf(status, status, status, DONE, WONT, NOTE), statuses(h), command.id)
            assertTrue(h.runner.undo())
            assertEquals(before, h.state(), "${command.id}: undo gives back every row as it was")
            assertFalse(h.runner.canUndo.value, "${command.id}: one undo step")
        }
    }

    @Test
    fun undoingTheLastOccurrencesClosingReopensTheSubtasksItClosed() {
        for ((command, status) in listOf(toggleDone to DONE, toggleWontDo to WONT)) {
            val h = on(*family(series("$WEEKLY;COUNT=1")).toTypedArray())
            val before = h.state()
            h.run(command, Subject("w"))
            assertEquals(1, h.store.calls.size, command.id)
            assertEquals(status, w(h).status, "the last occurrence closes the task itself")
            assertEquals(listOf(status, status, status, DONE, WONT, NOTE), statuses(h), command.id)
            assertTrue(h.runner.undo())
            assertEquals(before, h.state(), command.id)
            assertFalse(h.runner.canUndo.value, command.id)
        }
    }

    @Test
    fun undoingAnOccurrencesClosingGivesTheSeriesItsSubtasksBackAsTheyWere() {
        // Closing the current occurrence advances the series and starts its checklist again (closed subtasks reopen,
        // open ones stay open); the undo takes the copy away, moves the series back and closes those subtasks again.
        for ((command, status) in listOf(toggleDone to DONE, toggleWontDo to WONT)) {
            val h = on(*family(series()).toTypedArray())
            val before = h.state()
            h.run(command, Subject("w"))
            assertEquals(1, h.store.calls.size, command.id)
            assertEquals(status, copies(h).single().status)
            assertEquals("2026-11-23", w(h).start_date)
            assertEquals(listOf(TODO, BACKLOG, TODO, TODO, TODO, NOTE), statuses(h), command.id)
            assertTrue(h.runner.undo())
            assertEquals(before, h.state(), command.id)
            assertFalse(h.runner.canUndo.value, command.id)
        }
    }

    @Test
    fun deleteIsOneDeleteWithTheTaskDeletedNotice() {
        val h = harness(tasks = listOf(top("a", "a"), sub("c", "a", "a")))
        val out = h.run(TaskCloseCommands.delete, Subject("a"))
        assertEquals(RunOutcome.Ran(Deleted(DeleteNotice.TaskDeleted)), out)
        val m = h.store.calls.single().single()
        assertEquals(Op.OP_DELETE to "a", m.op to m.id)
        assertTrue(m.trash_batch_id.isNotEmpty())
        h.runner.undo()
        assertNull(h.task("a")!!.deleted_at)
        assertEquals(RunOutcome.Unavailable, h.run(TaskCloseCommands.delete, Subject("nope")))
    }

    @Test
    fun deletingARepeatingTaskAsksTheScopeFirst() {
        val h = on(series(), top("a", "a"))
        assertEquals(
            RunOutcome.Effect(AskDeleteScope(Subject("w", "2026-11-23"), "Stand-up")),
            h.run(TaskCloseCommands.delete, Subject("w", "2026-11-23"))
        )
        assertEquals(
            RunOutcome.Effect(AskDeleteScope(Subject("w"), "Stand-up")),
            h.run(TaskCloseCommands.delete, Subject("w"))
        )
        assertTrue(h.store.calls.isEmpty())
        assertFalse(h.available(TaskCloseCommands.delete, Subject("w", "2026-11-24")))
    }

    private fun deleteRepeat(h: Harness, scope: DeleteScope, occurrence: String? = null) =
        h.run(TaskCloseCommands.deleteRepeat, TaskDeleteRepeat("w", scope, occurrence))

    @Test
    fun onlyThisRecurrenceExdatesAVirtualOneAndAdvancesTheCurrentOne() {
        val h = on(series())
        assertEquals(
            RunOutcome.Ran(Deleted(DeleteNotice.OccurrenceDeleted, Subject("w", "2026-11-16"))),
            deleteRepeat(h, DeleteScope.THIS, "2026-11-23")
        )
        assertEquals(listOf("2026-11-23"), w(h).exdates)
        assertEquals("2026-11-16", w(h).start_date)
        assertEquals(
            RunOutcome.Ran(Deleted(DeleteNotice.OccurrenceDeleted, Subject("w", "2026-11-30"))),
            deleteRepeat(h, DeleteScope.THIS)
        )
        assertEquals("2026-11-30", w(h).start_date)
        assertTrue(w(h).exdates.isEmpty())
        h.runner.undo()
        h.runner.undo()
        assertEquals("2026-11-16", w(h).start_date)
        assertTrue(w(h).exdates.isEmpty())
        assertTrue(copies(h).isEmpty())
    }

    @Test
    fun allFutureRecurrencesEndsTheRuleBeforeAVirtualOneAndTrashesAtTheCurrentOne() {
        val h = on(series("$WEEKLY;COUNT=5"))
        assertEquals(
            RunOutcome.Ran(Deleted(DeleteNotice.RepeatEnds(day("2026-11-30")), Subject("w", "2026-11-16"))),
            deleteRepeat(h, DeleteScope.FUTURE, "2026-11-30")
        )
        assertEquals("$WEEKLY;UNTIL=20261129", w(h).rrule)
        assertEquals(listOf(listOf("rrule", "repeat_mode")), h.store.calls.last().map { it.paths })
        h.runner.undo()
        assertEquals("$WEEKLY;COUNT=5", w(h).rrule)
        assertEquals(
            RunOutcome.Ran(Deleted(DeleteNotice.TaskDeleted)),
            deleteRepeat(h, DeleteScope.FUTURE, "2026-11-16")
        )
        assertNotNull(w(h).deleted_at)
    }

    @Test
    fun allUnfinishedRecurrencesTrashesTheTaskAlsoFromAVirtualOccurrence() {
        val h = on(series())
        h.roundTrip(TaskCloseCommands.deleteRepeat, TaskDeleteRepeat("w", DeleteScope.UNFINISHED, "2026-11-30"))
        assertNotNull(w(h).deleted_at)
        h.runner.undo()
        assertNull(w(h).deleted_at)
    }

    @Test
    fun onlyThisAtTheLastOccurrenceTrashesTheTaskAndATaskThatDoesNotRepeatIsUnavailable() {
        val h = on(series("$WEEKLY;COUNT=1"), top("a", "a"))
        assertEquals(RunOutcome.Ran(Deleted(DeleteNotice.TaskDeleted)), deleteRepeat(h, DeleteScope.THIS))
        assertNotNull(w(h).deleted_at)
        assertFalse(h.available(TaskCloseCommands.deleteRepeat, TaskDeleteRepeat("a", DeleteScope.THIS)))
    }

    @Test
    fun completionModeOnlyThisOfACurrentOccurrenceAheadOfTodayStepsFromIt() {
        // Just completed: the current occurrence is 19 Nov, today is 16 Nov.
        val h = on(
            allDaySeries("w", "FREQ=DAILY;INTERVAL=2", "2026-11-19") {
                it.copy(list_id = INBOX, repeat_mode = RepeatMode.REPEAT_MODE_COMPLETION)
            }
        )
        assertEquals(
            RunOutcome.Ran(Deleted(DeleteNotice.OccurrenceDeleted, Subject("w"))),
            deleteRepeat(h, DeleteScope.THIS)
        )
        assertEquals("2026-11-21", w(h).start_date)
    }

    @Test
    fun noticesNameATimedOccurrencesDateOnTheDevicesClock() {
        // Tue 09:00 Tokyo = Mon 19:00 New York.
        val tokyo = ZoneId.of("Asia/Tokyo")
        val startAt = atWallTime(checkNotNull(parseIsoDate("2026-11-17")), 9 * 60, tokyo)
        val call = task("w") {
            it.copy(
                list_id = INBOX,
                schedule_kind = ScheduleKind.SCHEDULE_KIND_TIMED,
                start_at = startAt,
                end_at = startAt.plusSeconds(3600),
                tz = "Asia/Tokyo",
                rrule = "FREQ=WEEKLY;BYDAY=TU",
                repeat_mode = RepeatMode.REPEAT_MODE_DUE
            )
        }
        fun h() = harness(tasks = listOf(call), now = MONDAY).also {
            it.env = CommandEnvironment(ZoneId.of("America/New_York"), Locale.US, ::themeScheme, hideScheduled = false)
        }
        val done = h().run(toggleDone, Subject("w", "2026-11-24"))
        assertEquals(OccurrenceNotice.Next(day("2026-11-30")), ((done as RunOutcome.Ran).info as Closed).notice)
        val ends = h().run(TaskCloseCommands.deleteRepeat, TaskDeleteRepeat("w", DeleteScope.FUTURE, "2026-12-01"))
        assertEquals(DeleteNotice.RepeatEnds(day("2026-11-30")), ((ends as RunOutcome.Ran).info as Deleted).notice)
    }

    @Test
    fun intoTheBacklogTheTaskAndItsLiveOpenSubtreeGoWithSchedulesClearedOneUndoRestores() {
        val h = harness(
            tasks = listOf(
                allDay(top("p", "a"), "2026-11-16"),
                allDay(sub("c1", "p", "a"), "2026-11-16"),
                sub("c2", "p", "b", status = DONE),
                sub("c3", "p", "c").copy(deleted_at = Instant.EPOCH),
                sub("c1a", "c1", "a"),
                top("q", "b")
            )
        )
        val out = h.run(TaskCloseCommands.toggleBacklog, TaskRef("p"))
        assertEquals(RunOutcome.Ran(BacklogMoved(true)), out)
        assertEquals(1, h.store.calls.size)
        assertEquals(
            listOf(BACKLOG, BACKLOG, BACKLOG, DONE, TODO),
            listOf("p", "c1", "c1a", "c2", "c3").map {
                h.task(it)!!.status
            }
        )
        assertEquals(ScheduleKind.SCHEDULE_KIND_NONE, h.task("p")!!.schedule_kind)
        h.runner.undo()
        assertEquals(listOf(TODO, TODO, TODO, DONE), listOf("p", "c1", "c1a", "c2").map { h.task(it)!!.status })
        assertEquals("2026-11-16", h.task("c1")!!.start_date)
    }

    @Test
    fun outOfTheBacklogATaskWhoseParentIsNotBacklogAndItsBacklogSubtreeBecomeToDo() {
        val h = harness(
            tasks = listOf(
                top("p", "a", status = BACKLOG),
                sub("c", "p", "a", status = BACKLOG),
                sub("d", "p", "b", status = DONE),
                top("q", "b"),
                sub("alone", "q", "a", status = BACKLOG)
            )
        )
        assertEquals(RunOutcome.Ran(BacklogMoved(false)), h.run(TaskCloseCommands.toggleBacklog, TaskRef("p")))
        assertEquals(listOf(TODO, TODO, DONE), listOf("p", "c", "d").map { h.task(it)!!.status })
        h.roundTrip(TaskCloseCommands.toggleBacklog, TaskRef("alone"))
        assertEquals(TODO, h.task("alone")!!.status)
    }

    @Test
    fun toggleBacklogIsUnavailableForADoneTaskABacklogSubtaskUnderABacklogParentATrashedOrMissingTaskOrANote() {
        val h = harness(
            tasks = listOf(
                top("d", "a", status = DONE),
                top("p", "b", status = BACKLOG),
                sub("c", "p", "a", status = BACKLOG),
                top("gone", "c").copy(deleted_at = Instant.EPOCH),
                top("n", "d", status = NOTE)
            )
        )
        for (id in listOf(
            "d",
            "c",
            "gone",
            "nope",
            "n"
        )) {
            assertFalse(h.available(TaskCloseCommands.toggleBacklog, TaskRef(id)), id)
        }
        assertTrue(h.available(TaskCloseCommands.toggleBacklog, TaskRef("p")))
    }

    // Owner 2026-12-11: a completed task moves to the day it is completed (`settings.moveDoneToToday`, on by default).

    private fun moving(vararg tasks: Task, keep: Boolean = false) =
        harness(tasks = tasks.toList(), settings = settings { it.copy(done_keeps_date = keep) }, now = MONDAY)

    private fun dated(id: String, s: Schedule) = top(id, id).withSchedule(s)

    private fun scheduleIn(h: Harness, id: String) = scheduleOf(h.task(id)!!)

    private val todayAllDay = Schedule.AllDay("2026-11-16", "2026-11-16")
    private val earlier = Schedule.AllDay("2026-11-12", "2026-11-12")

    @Test
    fun completingMovesAnUndatedTaskToAllDayTodayAndAnEarlierOrLaterOneThereOneUndoStepEach() {
        val h = moving(top("u", "a"), dated("e", earlier), dated("l", Schedule.AllDay("2026-11-20", "2026-11-20")))
        for (id in listOf("u", "e", "l")) {
            h.roundTrip(toggleDone, Subject(id)) // one step: one undo gives the state back
            assertEquals(DONE, h.task(id)!!.status, id)
            assertEquals(todayAllDay, scheduleIn(h, id), id)
        }
    }

    @Test
    fun aCompletedTimedTaskKeepsItsTimeOfDayAndDuration() {
        val h = moving(dated("t", berlin("2026-11-13", 8 * 60 + 15, 8 * 60 + 15 + 285)))
        h.run(toggleDone, Subject("t"))
        assertEquals(berlin("2026-11-16", 8 * 60 + 15, 8 * 60 + 15 + 285), scheduleIn(h, "t"))
    }

    @Test
    fun staysATaskOnTodayOrSpanningItWithThePreferenceOffWontDoAndAReopen() {
        val span = Schedule.AllDay("2026-11-15", "2026-11-17")
        val h = moving(dated("s", span), dated("o", todayAllDay))
        h.run(toggleDone, Subject("s"))
        h.run(toggleDone, Subject("o"))
        assertEquals(span, scheduleIn(h, "s"))
        assertEquals(listOf(listOf("status"), listOf("status")), h.store.calls.map { b -> b.single().paths })

        val kept = moving(dated("k", earlier), keep = true)
        kept.run(toggleDone, Subject("k"))
        assertEquals(earlier, scheduleIn(kept, "k"))

        val wont = moving(dated("w", earlier))
        wont.run(toggleWontDo, Subject("w"))
        assertEquals(earlier, scheduleIn(wont, "w"))

        val reopened = moving(dated("r", earlier).copy(status = DONE))
        reopened.run(toggleDone, Subject("r"))
        assertEquals(TODO, reopened.task("r")!!.status)
        assertEquals(earlier, scheduleIn(reopened, "r"))
    }

    @Test
    fun aCompletedLaterOccurrencesDoneCopyLandsOnTodayTheSeriesKeepsItsRuleAndStart() {
        val h = harness(tasks = listOf(series()), settings = settings(), now = MONDAY)
        h.run(toggleDone, Subject("w", "2026-11-23"))
        val copy = copies(h).single { it.status == DONE }
        assertEquals(todayAllDay, scheduleOf(copy))
        assertEquals(WEEKLY to "2026-11-16", w(h).rrule to w(h).start_date)
    }
}
