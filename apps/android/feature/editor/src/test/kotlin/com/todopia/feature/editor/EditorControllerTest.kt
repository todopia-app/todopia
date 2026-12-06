package com.todopia.feature.editor

import androidx.compose.foundation.text.input.setTextAndPlaceCursorAtEnd
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.todopia.appmands.AskDeleteScope
import com.todopia.appmands.Closed
import com.todopia.appmands.Deleted
import com.todopia.model.reminders.Reminder
import com.todopia.model.repeat.DeleteScope
import com.todopia.model.repeat.RepeatMode
import com.todopia.model.schedule.Schedule
import com.todopia.model.schedule.SchedulePreset
import com.todopia.model.schedule.preset
import com.todopia.model.schedule.setAllDay
import com.todopia.model.task.isNote
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue
import org.junit.runner.RunWith
import todopia.sync.v1.Mutation
import todopia.sync.v1.Op
import todopia.sync.v1.ScheduleKind
import todopia.sync.v1.TaskStatus

@RunWith(AndroidJUnit4::class)
class EditorControllerTest {
    private fun creates(m: List<Mutation>) = m.filter {
        it.op == Op.OP_CREATE &&
            it.entity == todopia.sync.v1.EntityKind.ENTITY_KIND_TASK
    }

    // ---- the draft -----------------------------------------------------------------------------------------------

    @Test
    fun closingADraftWithoutATitleCreatesNothing() {
        val env = Env()
        val c = env.controller(EditorTarget.Draft(schedule = timed("2026-11-23", 600, 660)))
        assertTrue(c.isDraft)
        c.flushAll()
        c.title.setTextAndPlaceCursorAtEnd("   ")
        c.flushAll()
        assertTrue(env.sent.isEmpty())
        assertTrue(env.tasks.isEmpty())
    }

    @Test
    fun theFirstNonEmptyTitleCommitCreatesExactlyOneTaskWithTheDraftsSchedule() {
        val env = Env()
        val schedule = timed("2026-11-23", 600, 660)
        val c = env.controller(EditorTarget.Draft(schedule = schedule, listId = WORK))
        c.title.setTextAndPlaceCursorAtEnd("  Buy milk ")
        c.commitTitle()
        val made = creates(env.sent)
        assertEquals(1, made.size)
        val t = checkNotNull(made.single().task)
        assertEquals("Buy milk", t.title)
        assertEquals(WORK, t.list_id)
        assertEquals(ScheduleKind.SCHEDULE_KIND_TIMED, t.schedule_kind)
        assertEquals(schedule, com.todopia.model.schedule.scheduleOf(env.tasks.getValue(t.id)))
        assertEquals(t.id, c.taskId)
        assertFalse(c.isDraft)
        // Committing again (blur, then close) renames nothing and creates nothing.
        c.commitTitle()
        c.flushAll()
        assertEquals(1, creates(env.sent).size)
    }

    @Test
    fun editsMadeBeforeTheTitleGoIntoTheOneCreate() {
        val env = Env()
        val c = env.controller(EditorTarget.Draft())
        c.setPriority(3)
        c.applySchedule(preset(SchedulePreset.TOMORROW, Schedule.None, c.scheduleCtx))
        c.description.setTextAndPlaceCursorAtEnd("Notes")
        c.flushDescription()
        assertTrue(env.sent.isEmpty())
        c.title.setTextAndPlaceCursorAtEnd("Pay rent")
        c.commitTitle()
        val t = env.tasks.values.single()
        assertEquals(3, t.priority)
        assertEquals("Notes", t.description_md)
        assertEquals(Schedule.AllDay("2026-11-24", "2026-11-24"), com.todopia.model.schedule.scheduleOf(t))
        assertEquals(INBOX, t.list_id)
        assertEquals(1, env.calls.size)
    }

    @Test
    fun aDraftWithATooLongDescriptionCreatesWithoutItAndSaysSo() {
        val env = Env()
        val c = env.controller(EditorTarget.Draft())
        c.description.setTextAndPlaceCursorAtEnd("x".repeat(com.todopia.model.task.MAX_DESCRIPTION_BYTES + 1))
        c.title.setTextAndPlaceCursorAtEnd("Long notes")
        c.commitTitle()

        assertEquals("", env.tasks.values.single().description_md)
        assertTrue(c.descriptionTooLong)
        // Closing flushes again: still not sent, still flagged, nothing is lost silently.
        c.flushAll()
        assertTrue(c.descriptionTooLong)
        assertEquals("", env.tasks.values.single().description_md)
    }

    @Test
    fun aSubtaskDraftCreatesUnderItsParent() {
        val env = Env(tasks = listOf(task("p") { it.copy(list_id = WORK) }))
        val c = env.controller(EditorTarget.Draft(parentId = "p"))
        assertEquals(WORK, c.list?.id)
        c.title.setTextAndPlaceCursorAtEnd("Sub")
        c.commitTitle()
        val t = env.tasks.values.first { it.title == "Sub" }
        assertEquals("p", t.parent_task_id)
        assertEquals(WORK, t.list_id)
    }

    // ---- title, description, priority ----------------------------------------------------------------------------

    @Test
    fun anEditedTitleRenamesOnCommitAndAnUnchangedOneRunsNothing() {
        val env = Env(tasks = listOf(task("t") { it.copy(title = "Old") }))
        val c = env.controller(EditorTarget.Existing("t"))
        c.commitTitle()
        assertTrue(env.sent.isEmpty())
        c.title.setTextAndPlaceCursorAtEnd(" New ")
        c.commitTitle()
        assertEquals("New", env.tasks.getValue("t").title)
        assertEquals(1, env.calls.size)
        env.runner.undo()
        assertEquals("Old", env.tasks.getValue("t").title)
    }

    @Test
    fun anEmptiedTitleIsDroppedAndTheStoredOneShowsAgain() {
        val env = Env(tasks = listOf(task("t") { it.copy(title = "Keep") }))
        val c = env.controller(EditorTarget.Existing("t"))
        c.title.setTextAndPlaceCursorAtEnd("")
        c.commitTitle()
        assertEquals("Keep", c.title.text.toString())
        assertTrue(env.sent.isEmpty())
    }

    @Test
    fun aRemoteRenameShowsUnlessTheUserIsEditing() {
        val env = Env(tasks = listOf(task("t") { it.copy(title = "A") }))
        val c = env.controller(EditorTarget.Existing("t"))
        c.followTitle("B")
        assertEquals("B", c.title.text.toString())
        c.title.setTextAndPlaceCursorAtEnd("typing")
        c.followTitle("C")
        assertEquals("typing", c.title.text.toString())
    }

    @Test
    fun theDescriptionSessionIsOneUndoStep() {
        val env = Env(tasks = listOf(task("t") { it.copy(description_md = "") }))
        val c = env.controller(EditorTarget.Existing("t"))
        c.description.setTextAndPlaceCursorAtEnd("a")
        c.flushDescription()
        c.description.setTextAndPlaceCursorAtEnd("ab")
        c.flushDescription()
        c.description.setTextAndPlaceCursorAtEnd("abc")
        c.flushDescription()
        assertEquals("abc", env.tasks.getValue("t").description_md)
        assertTrue(env.runner.undo())
        assertEquals("", env.tasks.getValue("t").description_md)
        assertFalse(env.runner.canUndo.value)
    }

    @Test
    fun aDescriptionOverTheLimitIsNotSavedAndSaysSo() {
        val env = Env(tasks = listOf(task("t")))
        val c = env.controller(EditorTarget.Existing("t"))
        c.description.setTextAndPlaceCursorAtEnd("x".repeat(100 * 1024 + 1))
        c.flushDescription()
        assertTrue(c.descriptionTooLong)
        assertTrue(env.sent.isEmpty())
    }

    @Test
    fun aReplacedDescriptionSavesAtOnce() {
        val env = Env(tasks = listOf(task("t") { it.copy(description_md = "- [ ] a") }))
        val c = env.controller(EditorTarget.Existing("t"))
        c.replaceDescription("- [x] a")
        assertEquals("- [x] a", env.tasks.getValue("t").description_md)
    }

    @Test
    fun priorityRunsItsCommand() {
        val env = Env(tasks = listOf(task("t")))
        val c = env.controller(EditorTarget.Existing("t"))
        c.setPriority(2)
        assertEquals(2, env.tasks.getValue("t").priority)
        assertEquals(2, c.priority)
    }

    // ---- the checkbox --------------------------------------------------------------------------------------------

    @Test
    fun theCheckboxCompletesAndTellsTheHost() {
        val env = Env(tasks = listOf(task("t")))
        val a = RecordingActions()
        val c = env.controller(EditorTarget.Existing("t"), a)
        c.toggleDone()
        assertEquals(TaskStatus.TASK_STATUS_DONE, env.tasks.getValue("t").status)
        assertEquals(listOf(listOf("t")), a.celebrated)
        assertTrue(a.reports.single() is Closed)
        assertTrue(c.isDone)
    }

    @Test
    fun completingASeriesFlashesTheBoxAndAdvancesTheSeries() {
        val env = Env(tasks = listOf(allDaySeries("s", "FREQ=DAILY", "2026-11-23")))
        val a = RecordingActions()
        val c = env.controller(EditorTarget.Existing("s"), a)
        c.toggleDone()
        assertTrue(c.celebrating)
        assertEquals("2026-11-24", env.tasks.getValue("s").start_date)
        assertFalse(c.isDone)
    }

    @Test
    fun anUpcomingOccurrenceIsTheEditorsOccurrenceAndCompletesThere() {
        val env = Env(tasks = listOf(allDaySeries("s", "FREQ=DAILY", "2026-11-23")))
        val c = env.controller(EditorTarget.Existing("s", "2026-11-25"))
        assertEquals("2026-11-25", c.occurrence)
        c.toggleDone()
        // The occurrence closed as a copy; the series stays where it was.
        assertEquals("2026-11-23", env.tasks.getValue("s").start_date)
        assertEquals(1, env.tasks.values.count { it.status == TaskStatus.TASK_STATUS_DONE })
        // The current occurrence (or a stale date) is the series itself.
        assertNull(env.controller(EditorTarget.Existing("s", "2026-11-23")).occurrence)
    }

    // ---- the schedule --------------------------------------------------------------------------------------------

    @Test
    fun aPanelSessionsScheduleChangesAreOneUndoStep() {
        val env = Env(tasks = listOf(task("t")))
        val c = env.controller(EditorTarget.Existing("t"))
        c.openSchedule()
        assertTrue(c.applySchedule(Schedule.AllDay("2026-11-24", "2026-11-24")))
        assertTrue(c.applySchedule(Schedule.AllDay("2026-11-25", "2026-11-26")))
        assertEquals("2026-11-26", env.tasks.getValue("t").end_date)
        assertTrue(env.runner.undo())
        assertEquals(Schedule.None, com.todopia.model.schedule.scheduleOf(env.tasks.getValue("t")))
        assertFalse(env.runner.canUndo.value)
    }

    @Test
    fun anInvalidScheduleIsRefused() {
        val env = Env(tasks = listOf(task("t")))
        val c = env.controller(EditorTarget.Existing("t"))
        assertFalse(c.applySchedule(Schedule.AllDay("2026-11-24", "2026-11-23")))
        assertTrue(env.sent.isEmpty())
    }

    @Test
    fun theRemindersKindFollowsTheScheduleKind() {
        val settings = com.todopia.feature.editor.Env().settings!!.copy(
            default_reminders_timed = listOf(todopia.sync.v1.Reminder(before_min = 10)),
            default_reminders_all_day = listOf(
                todopia.sync.v1.Reminder(day = todopia.sync.v1.DayReminder(days_before = 1, minute = 540))
            )
        )
        val env = Env(tasks = listOf(task("t")), settings = settings)
        val c = env.controller(EditorTarget.Existing("t"))
        // A first date writes the kind's default.
        c.applySchedule(Schedule.AllDay("2026-11-24", "2026-11-24"))
        assertEquals(
            listOf(Reminder.AllDay(1, 540)),
            com.todopia.model.reminders.remindersOf(env.tasks.getValue("t").reminders)
        )
        // A kind change converts them to the new kind's default.
        c.applySchedule(setAllDay(c.schedule, false, c.scheduleCtx))
        assertEquals(
            listOf(Reminder.Timed(10)),
            com.todopia.model.reminders.remindersOf(env.tasks.getValue("t").reminders)
        )
        // Clearing the date clears them.
        c.applySchedule(Schedule.None)
        assertTrue(env.tasks.getValue("t").reminders.isEmpty())
    }

    @Test
    fun repeatAndRemindersRunTheirCommandsAndAReminderAddedTellsTheHost() {
        val env = Env(tasks = listOf(allDayTask("t", "2026-11-23")))
        val a = RecordingActions()
        val c = env.controller(EditorTarget.Existing("t"), a)
        c.openSchedule()
        assertTrue(c.setRepeat("FREQ=WEEKLY;BYDAY=MO", RepeatMode.DUE))
        assertEquals("FREQ=WEEKLY;BYDAY=MO", env.tasks.getValue("t").rrule)
        assertTrue(c.setReminders(listOf(Reminder.AllDay(0, 540)), added = true))
        assertEquals(1, env.tasks.getValue("t").reminders.size)
        assertEquals(1, a.reminders)
        assertTrue(c.setReminders(emptyList(), added = false))
        assertEquals(1, a.reminders)
        assertTrue(c.setRepeat("", RepeatMode.DUE))
        assertEquals("", env.tasks.getValue("t").rrule)
    }

    // ---- the footer ----------------------------------------------------------------------------------------------

    @Test
    fun theListPickerMovesTheTaskToTheListsTopLevel() {
        val env = Env(tasks = listOf(task("p"), child("c", "p", "a")))
        val c = env.controller(EditorTarget.Existing("c"))
        c.pickList()
        assertTrue(c.listPickerOpen)
        c.moveToList(WORK)
        assertFalse(c.listPickerOpen)
        val t = env.tasks.getValue("c")
        assertEquals(WORK, t.list_id)
        assertEquals("", t.parent_task_id)
    }

    @Test
    fun aDraftPicksItsListLocally() {
        val env = Env()
        val c = env.controller(EditorTarget.Draft())
        c.pickList()
        assertTrue(c.listPickerOpen)
        c.moveToList(WORK)
        assertEquals(WORK, c.list?.id)
        assertTrue(env.sent.isEmpty())
    }

    @Test
    fun tagsAreAddedByIdAndByNameAndRemoved() {
        val env = Env(tasks = listOf(task(uid(1))), tags = listOf(tag(uid(2), "home")))
        val c = env.controller(EditorTarget.Existing(uid(1)))
        c.addTag(uid(2))
        assertEquals(1, env.links.size)
        c.createTag("errands")
        assertEquals(2, env.tags.size)
        assertEquals(2, env.links.size)
        c.removeTag(uid(2))
        assertEquals(1, env.links.size)
    }

    // ---- subtasks ------------------------------------------------------------------------------------------------

    @Test
    fun subtasksAreAddedCompletedAndReordered() {
        val env = Env(tasks = listOf(task("p"), child("a", "p", "a"), child("b", "p", "b"), child("c", "p", "c")))
        val c = env.controller(EditorTarget.Existing("p"))
        assertTrue(c.addSubtask("d"))
        assertFalse(c.addSubtask("   "))
        assertEquals(4, env.tasks.values.count { it.parent_task_id == "p" })
        c.toggleSubtask("b")
        assertEquals(TaskStatus.TASK_STATUS_DONE, env.tasks.getValue("b").status)
        // Move "c" to the front among the open children: a new first key.
        c.moveSubtask("c", 0)
        val open = env.tasks.values.filter { it.parent_task_id == "p" && it.status == TaskStatus.TASK_STATUS_TODO }
            .sortedWith(compareBy({ it.sort_key }, { it.id })).map { it.title }
        assertEquals("c", open.first())
    }

    // ---- the menu ------------------------------------------------------------------------------------------------

    @Test
    fun theMenuOffersWhatAppliesToThisTask() {
        val env = Env(tasks = listOf(task("t"), allDaySeries("s", "FREQ=DAILY", "2026-11-23")))
        assertEquals(
            listOf(
                MoreAction.WONT_DO,
                MoreAction.BACKLOG,
                MoreAction.TO_NOTE,
                MoreAction.PICK_COVER,
                MoreAction.DELETE
            ),
            env.controller(EditorTarget.Existing("t")).moreEntries()
        )
        assertEquals(
            listOf(
                MoreAction.WONT_DO,
                MoreAction.SKIP,
                MoreAction.DETACH,
                MoreAction.BACKLOG,
                MoreAction.TO_NOTE,
                MoreAction.PICK_COVER,
                MoreAction.DELETE
            ),
            env.controller(EditorTarget.Existing("s", "2026-11-25")).moreEntries()
        )
        assertTrue(env.controller(EditorTarget.Draft()).moreEntries().isEmpty())
    }

    @Test
    fun theMenuActionsRunTheirCommands() {
        val env = Env(tasks = listOf(task("t")))
        val c = env.controller(EditorTarget.Existing("t"))
        c.run(MoreAction.WONT_DO)
        assertEquals(TaskStatus.TASK_STATUS_WONT_DO, env.tasks.getValue("t").status)
        assertTrue(c.moreEntries().first() == MoreAction.WONT_DO)
        c.run(MoreAction.WONT_DO)
        assertEquals(TaskStatus.TASK_STATUS_TODO, env.tasks.getValue("t").status)
        c.run(MoreAction.TO_NOTE)
        assertTrue(env.tasks.getValue("t").isNote)
        assertEquals(MoreAction.TO_TASK, c.moreEntries().first { it == MoreAction.TO_TASK })
        c.run(MoreAction.TO_TASK)
        c.run(MoreAction.BACKLOG)
        assertEquals(TaskStatus.TASK_STATUS_BACKLOG, env.tasks.getValue("t").status)
    }

    @Test
    fun removeFromCalendarIsOfferedForADatedTaskThatIsNoSeries() {
        val env = Env(
            tasks = listOf(
                task("undated"),
                allDayTask("dated", "2026-11-24"),
                allDaySeries("s", "FREQ=DAILY", "2026-11-23")
            )
        )
        fun offers(target: EditorTarget) = MoreAction.UNSCHEDULE in env.controller(target).moreEntries()
        assertTrue(offers(EditorTarget.Existing("dated")))
        assertFalse(offers(EditorTarget.Existing("undated")), "nothing to remove")
        assertFalse(offers(EditorTarget.Existing("s")), "a series would lose its rule")
        assertFalse(offers(EditorTarget.Existing("s", "2026-11-25")), "nor an occurrence")
    }

    @Test
    fun removeFromCalendarKeepsTheSubtaskUnderItsParentInOneUndoStep() {
        val env = Env(
            tasks = listOf(
                task("p") { it.copy(list_id = WORK) },
                child("c", "p", "a") {
                    it.copy(
                        list_id = WORK,
                        schedule_kind = ScheduleKind.SCHEDULE_KIND_ALL_DAY,
                        start_date = "2026-11-24",
                        end_date = "2026-11-24"
                    )
                }
            )
        )
        val a = RecordingActions()
        val c = env.controller(EditorTarget.Existing("c"), a)
        c.run(MoreAction.UNSCHEDULE)
        val t = env.tasks.getValue("c")
        assertEquals(ScheduleKind.SCHEDULE_KIND_NONE, t.schedule_kind)
        assertEquals("p" to WORK, t.parent_task_id to t.list_id)
        assertEquals(1, env.calls.size, "one step")
        assertEquals(com.todopia.appmands.DateRemoved, a.reports.single())
        assertFalse(MoreAction.UNSCHEDULE in c.moreEntries())
        assertTrue(env.runner.undo())
        assertEquals("2026-11-24", env.tasks.getValue("c").start_date)
    }

    @Test
    fun deletingATaskTrashesItReportsAndCloses() {
        val env = Env(tasks = listOf(task("t")))
        val a = RecordingActions()
        val c = env.controller(EditorTarget.Existing("t"), a)
        c.run(MoreAction.DELETE)
        assertNotNull(env.tasks.getValue("t").deleted_at)
        assertTrue(a.reports.single() is Deleted)
        assertTrue(c.closing)
    }

    @Test
    fun deletingARepeatingTaskAsksWhichOccurrencesFirst() {
        val env = Env(tasks = listOf(allDaySeries("s", "FREQ=DAILY", "2026-11-23")))
        val a = RecordingActions()
        val c = env.controller(EditorTarget.Existing("s", "2026-11-25"), a)
        c.run(MoreAction.DELETE)
        val q = c.question
        assertNotNull(q)
        assertEquals("2026-11-25", q.subject.occurrence)
        assertFalse(c.closing)
        assertTrue(env.sent.isEmpty())
        // Cancel asks nothing more and changes nothing.
        c.answer(null)
        assertNull(c.question)
        assertTrue(env.sent.isEmpty())
        c.run(MoreAction.DELETE)
        c.answer(DeleteScope.THIS)
        assertEquals(listOf("2026-11-25"), env.tasks.getValue("s").exdates)
        assertTrue(a.reports.single() is Deleted)
        assertTrue(c.closing)
    }

    @Test
    fun allFutureEndsTheSeriesBeforeTheOccurrence() {
        val env = Env(tasks = listOf(allDaySeries("s", "FREQ=DAILY", "2026-11-23")))
        val c = env.controller(EditorTarget.Existing("s", "2026-11-26"))
        c.run(MoreAction.DELETE)
        assertTrue(c.question is AskDeleteScope)
        c.answer(DeleteScope.FUTURE)
        assertEquals("FREQ=DAILY;UNTIL=20261125", env.tasks.getValue("s").rrule)
    }

    @Test
    fun detachingAnOccurrenceOpensTheCopy() {
        val env = Env(tasks = listOf(allDaySeries("s", "FREQ=DAILY", "2026-11-23")))
        val a = RecordingActions()
        val c = env.controller(EditorTarget.Existing("s", "2026-11-25"), a)
        c.run(MoreAction.DETACH)
        val copy = env.tasks.values.first { it.id != "s" }
        assertEquals(listOf<Pair<String, String?>>(copy.id to null), a.opened)
    }

    @Test
    fun openingATaskSavesWhatWasTypedFirst() {
        val env = Env(tasks = listOf(task("p"), child("c", "p", "a")))
        val a = RecordingActions()
        val c = env.controller(EditorTarget.Existing("p"), a)
        c.title.setTextAndPlaceCursorAtEnd("Parent!")
        c.openTask("c")
        assertEquals("Parent!", env.tasks.getValue("p").title)
        assertEquals(listOf<Pair<String, String?>>("c" to null), a.opened)
    }
}
