// The editor through its semantics: what each interaction did to the store (a real runner over a fake store), never how
// it looks. Names come from the module's own string resources, so a reworded label does not break a test.
package com.todopia.feature.editor

import android.content.Context
import androidx.activity.ComponentActivity
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.getValue
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assert
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertTextEquals
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performImeAction
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performSemanticsAction
import androidx.compose.ui.test.performTextInput
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.todopia.appmands.Closed
import com.todopia.model.reminders.Reminder
import com.todopia.model.reminders.remindersOf
import com.todopia.model.schedule.Schedule
import com.todopia.model.schedule.scheduleOf
import com.todopia.sync.accessOf
import com.todopia.ui.theme.DopeTheme
import com.todopia.ui.theme.ThemeChoice
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue
import org.junit.Rule
import org.junit.runner.RunWith
import todopia.sync.v1.Entitlement
import todopia.sync.v1.Plan
import todopia.sync.v1.ScheduleKind
import todopia.sync.v1.TaskStatus

@RunWith(AndroidJUnit4::class)
class TaskEditorSheetTest {
    @get:Rule
    val rule = createAndroidComposeRule<ComponentActivity>()

    private val context: Context get() = ApplicationProvider.getApplicationContext()

    private fun s(id: Int, vararg args: Any): String = context.getString(id, *args)

    private fun show(env: Env, target: EditorTarget, actions: EditorActions = RecordingActions()) {
        rule.setContent {
            DopeTheme(ThemeChoice()) {
                Box(Modifier.fillMaxSize()) { TaskEditorSheet(env.planner, env.runner, target, actions) }
            }
        }
        rule.waitForIdle()
    }

    private fun description(id: Int, vararg args: Any) = rule.onNodeWithContentDescription(s(id, *args))

    /** The footer's expand / collapse action (no button since 2026-11-23: the sheet's drag; a screen reader's action). */
    private fun sizeAction(id: Int) {
        val label = s(id)
        val actions = androidx.compose.ui.semantics.SemanticsActions.CustomActions
        val node = rule.onNode(
            androidx.compose.ui.test.SemanticsMatcher("has the action $label") { n ->
                actions in n.config && n.config[actions].any { it.label == label }
            }
        ).fetchSemanticsNode()
        rule.runOnIdle { node.config[actions].first { it.label == label }.action() }
    }

    private fun dismiss() {
        // The scrim's centre is under the sheet: act on the node, not on a touch at its centre.
        rule.onNodeWithContentDescription(
            uiString(com.todopia.ui.R.string.ui_dismiss)
        ).performSemanticsAction(SemanticsActions.OnClick)
    }

    private fun openPanel() {
        rule.onNodeWithContentDescription(s(R.string.schedule_chip, ""), substring = true).performClick()
        rule.waitForIdle()
    }

    // ---- the draft -----------------------------------------------------------------------------------------------

    @Test
    fun aDraftsTitleCommitCreatesOneTaskWithTheDraftsSchedule() {
        val env = Env()
        val schedule = timed("2026-11-23", 600, 660)
        show(env, EditorTarget.Draft(schedule = schedule))
        assertTrue(env.tasks.isEmpty())
        description(R.string.editor_title).performTextInput("Buy milk")
        description(R.string.editor_title).performImeAction()
        rule.waitForIdle()
        val t = env.tasks.values.single()
        assertEquals("Buy milk", t.title)
        assertEquals(schedule, scheduleOf(t))
        assertEquals(1, env.calls.size)
        // The editor now stands on the new task: its subtasks field and menu are there.
        description(R.string.subtask_add).assertExists()
        description(R.string.editor_more).assertExists()
    }

    @Test
    fun aDraftDismissedWithoutATitleCreatesNothing() {
        val env = Env()
        val actions = RecordingActions()
        show(env, EditorTarget.Draft(), actions)
        dismiss()
        rule.waitForIdle()
        assertTrue(env.sent.isEmpty())
        assertEquals(1, actions.closed)
    }

    @Test
    fun aDraftDismissedWithATypedTitleKeepsIt() {
        val env = Env()
        val actions = RecordingActions()
        show(env, EditorTarget.Draft(), actions)
        description(R.string.editor_title).performTextInput("Typed, not entered")
        dismiss()
        rule.waitForIdle()
        assertEquals("Typed, not entered", env.tasks.values.single().title)
        assertEquals(1, actions.closed)
    }

    @Test
    fun aDraftHasNoTagsSubtasksOrMenuYet() {
        val env = Env()
        show(env, EditorTarget.Draft())
        description(R.string.subtask_add).assertDoesNotExist()
        description(R.string.editor_more).assertDoesNotExist()
        description(R.string.tag_add).assertDoesNotExist()
    }

    // ---- the bar -------------------------------------------------------------------------------------------------

    @Test
    fun thePriorityMenuRunsItsCommand() {
        val env = Env(tasks = listOf(task("t") { it.copy(title = "Write report") }))
        show(env, EditorTarget.Existing("t"))
        description(R.string.priority_chip, s(R.string.priority_none)).performClick()
        rule.onNodeWithText(s(R.string.priority_high)).performClick()
        rule.waitForIdle()
        assertEquals(3, env.tasks.getValue("t").priority)
        description(R.string.priority_chip, s(R.string.priority_high)).assertIsDisplayed()
    }

    @Test
    fun theCheckboxCompletesTheTaskAndTheHostIsTold() {
        val env = Env(tasks = listOf(task("t") { it.copy(title = "Write report") }))
        val actions = RecordingActions()
        show(env, EditorTarget.Existing("t"), actions)
        description(R.string.complete_task, "Write report").performClick()
        rule.waitForIdle()
        assertEquals(TaskStatus.TASK_STATUS_DONE, env.tasks.getValue("t").status)
        assertEquals(listOf(listOf("t")), actions.celebrated)
        assertTrue(actions.reports.single() is Closed)
        description(R.string.uncomplete_task, "Write report").assertIsDisplayed()
    }

    @Test
    fun aNoteShowsNoCheckboxScheduleOrFlag() {
        val env = Env(tasks = listOf(task("t") { it.copy(title = "Idea", status = TaskStatus.TASK_STATUS_NOTE) }))
        show(env, EditorTarget.Existing("t"))
        description(R.string.complete_task, "Idea").assertDoesNotExist()
        description(R.string.priority_chip, s(R.string.priority_none)).assertDoesNotExist()
        description(R.string.editor_more).performClick()
        rule.onNodeWithText(s(R.string.action_to_task)).assertIsDisplayed()
    }

    // ---- title and description -----------------------------------------------------------------------------------

    @Test
    fun anEditedTitleIsRenamedWhenTheSheetIsDismissed() {
        val env = Env(tasks = listOf(task("t") { it.copy(title = "Old") }))
        val actions = RecordingActions()
        show(env, EditorTarget.Existing("t"), actions)
        description(R.string.editor_title).performTextInput(" and new")
        dismiss()
        rule.waitForIdle()
        assertEquals("Old and new", env.tasks.getValue("t").title)
        assertEquals(1, actions.closed)
    }

    @Test
    fun theDescriptionSavesAfterAPauseAsOneUndoSession() {
        val env = Env(tasks = listOf(task("t") { it.copy(title = "T") }))
        show(env, EditorTarget.Existing("t"))
        rule.mainClock.autoAdvance = false
        description(R.string.description_label).performTextInput("Some notes")
        rule.mainClock.advanceTimeBy(500)
        assertEquals("", env.tasks.getValue("t").description_md)
        rule.mainClock.advanceTimeBy(700)
        assertEquals("Some notes", env.tasks.getValue("t").description_md)
        rule.mainClock.autoAdvance = true
        assertTrue(env.runner.undo())
        assertEquals("", env.tasks.getValue("t").description_md)
    }

    @Test
    fun aStoredDescriptionIsRenderedAndItsChecklistToggles() {
        val env =
            Env(
                tasks = listOf(
                    task("t") {
                        it.copy(title = "T", description_md = "# Plan\n\n- [ ] first\n- [x] second")
                    }
                )
            )
        show(env, EditorTarget.Existing("t"))
        rule.onNodeWithText("Plan").assertIsDisplayed()
        rule.onNodeWithText("first").assertIsDisplayed()
        // The rendered view has no raw markup.
        rule.onNodeWithText("# Plan", substring = true).assertDoesNotExist()
        // Through the box's action: the heading's fold chevron makes its row a touch target tall, which can push the
        // list under the half-height sheet's edge on the test screen.
        rule.onAllChecklist()[0].performSemanticsAction(SemanticsActions.OnClick)
        rule.waitForIdle()
        assertEquals("# Plan\n\n- [x] first\n- [x] second", env.tasks.getValue("t").description_md)
    }

    // ---- the schedule panel --------------------------------------------------------------------------------------

    @Test
    fun theChipOpensThePanelAndAPresetRunsTheScheduleCommand() {
        val env = Env(tasks = listOf(task("t") { it.copy(title = "T") }))
        show(env, EditorTarget.Existing("t"))
        openPanel()
        rule.onNodeWithText(s(R.string.quick_tomorrow)).performClick()
        rule.waitForIdle()
        assertEquals(Schedule.AllDay("2026-11-24", "2026-11-24"), scheduleOf(env.tasks.getValue("t")))
        rule.onNodeWithText(s(R.string.quick_today)).performClick()
        rule.waitForIdle()
        assertEquals(Schedule.AllDay("2026-11-23", "2026-11-23"), scheduleOf(env.tasks.getValue("t")))
        // Both choices were one panel session: one undo step.
        assertTrue(env.runner.undo())
        assertEquals(ScheduleKind.SCHEDULE_KIND_UNSPECIFIED, env.tasks.getValue("t").schedule_kind)
    }

    @Test
    fun theAllDaySwitchMakesATimedScheduleAndBack() {
        val env = Env(tasks = listOf(allDayTask("t", "2026-11-23") { it.copy(title = "T") }))
        show(env, EditorTarget.Existing("t"))
        openPanel()
        description(R.string.all_day).performScrollTo().performClick()
        rule.waitForIdle()
        assertTrue(scheduleOf(env.tasks.getValue("t")) is Schedule.Timed)
        rule.onNodeWithText(s(R.string.starts)).assertExists()
        description(R.string.all_day).performScrollTo().performClick()
        rule.waitForIdle()
        assertEquals(Schedule.AllDay("2026-11-23", "2026-11-23"), scheduleOf(env.tasks.getValue("t")))
    }

    @Test
    fun theFootersCalendarButtonShowsTheTaskInTheCalendar() {
        val env = Env(tasks = listOf(allDayTask("t", "2026-11-23") { it.copy(title = "T") }))
        val actions = RecordingActions()
        show(env, EditorTarget.Existing("t"), actions)
        description(R.string.editor_show_in_calendar).performClick()
        rule.waitForIdle()
        assertEquals(listOf<Pair<String, String?>>("t" to null), actions.shown)
    }

    @Test
    fun theStartTimeIsPickedInFiveMinuteSteps() {
        val env = Env(tasks = listOf(task("t") { it.copy(title = "T") }))
        show(env, EditorTarget.Existing("t"))
        openPanel()
        // No date counts as all day; switching it off gives a timed schedule.
        description(R.string.all_day).performScrollTo().performClick()
        rule.waitForIdle()
        description(R.string.starts_at, "11:00").performScrollTo().performClick()
        rule.waitForIdle()
        // Minutes come in steps of five.
        description(R.string.picker_minute, 7).assertDoesNotExist()
        // The window of a test is a few rows tall: pick by the node's own action, not by a touch at its centre.
        description(R.string.picker_hour, 12).performSemanticsAction(SemanticsActions.OnClick)
        description(R.string.picker_minute, 10).performSemanticsAction(SemanticsActions.OnClick)
        rule.waitForIdle()
        val timed = scheduleOf(env.tasks.getValue("t")) as Schedule.Timed
        val wall = com.todopia.model.schedule.wallOf(timed, ZONE)
        assertEquals(12 * 60 + 10, wall.startMinute)
        // The duration is kept.
        assertEquals(60, (timed.endAt.toEpochMilli() - timed.startAt.toEpochMilli()) / 60_000)
    }

    @Test
    fun aDayPickedInTheGridSchedulesThatDay() {
        val env = Env(tasks = listOf(task("t") { it.copy(title = "T") }))
        show(env, EditorTarget.Existing("t"))
        openPanel()
        rule.onNodeWithContentDescription("Thu 26 Nov").performScrollTo().performClick()
        rule.waitForIdle()
        assertEquals(Schedule.AllDay("2026-11-26", "2026-11-26"), scheduleOf(env.tasks.getValue("t")))
    }

    @Test
    fun aRangeIsPickedInRangeMode() {
        val env = Env(tasks = listOf(task("t") { it.copy(title = "T") }))
        show(env, EditorTarget.Existing("t"))
        openPanel()
        description(R.string.range_select).performScrollTo().performClick()
        rule.onNodeWithContentDescription("Tue 24 Nov").performScrollTo().performClick()
        rule.onNodeWithContentDescription("Thu 26 Nov").performScrollTo().performClick()
        rule.waitForIdle()
        assertEquals(Schedule.AllDay("2026-11-24", "2026-11-26"), scheduleOf(env.tasks.getValue("t")))
    }

    @Test
    fun aRepeatPresetWritesTheCanonicalRule() {
        val env = Env(tasks = listOf(allDayTask("t", "2026-11-23") { it.copy(title = "T") }))
        show(env, EditorTarget.Existing("t"))
        openPanel()
        description(R.string.repeat_value, s(R.string.repeat_none)).performScrollTo().performClick()
        rule.onNodeWithText(s(R.string.repeat_weekly_on, "Monday")).performClick()
        rule.waitForIdle()
        assertEquals("FREQ=WEEKLY;BYDAY=MO", env.tasks.getValue("t").rrule)
        // The chip carries the repeat mark.
        description(R.string.repeat_value, s(R.string.repeat_weekly_on, "Monday")).assertExists()
        description(R.string.repeat_value, s(R.string.repeat_weekly_on, "Monday")).performClick()
        rule.onNodeWithText(s(R.string.repeat_none)).performClick()
        rule.waitForIdle()
        assertEquals("", env.tasks.getValue("t").rrule)
    }

    @Test
    fun aSubtaskRepeatsFromItsDatePanel() {
        // ADR 0068: a subtask repeats as any task does.
        val env = Env(
            tasks = listOf(
                task("p") { it.copy(title = "P") },
                child("s", "p", "a") {
                    it.copy(
                        title = "S",
                        schedule_kind = ScheduleKind.SCHEDULE_KIND_ALL_DAY,
                        start_date = "2026-11-23",
                        end_date = "2026-11-23"
                    )
                }
            )
        )
        show(env, EditorTarget.Existing("s"))
        openPanel()
        description(R.string.repeat_value, s(R.string.repeat_none)).performScrollTo().performClick()
        rule.onNodeWithText(s(R.string.repeat_weekly_on, "Monday")).performClick()
        rule.waitForIdle()
        val s = env.tasks.getValue("s")
        assertEquals("FREQ=WEEKLY;BYDAY=MO" to "p", s.rrule to s.parent_task_id)
    }

    @Test
    fun aBacklogSubtaskOfABacklogParentShowsNoRepeatSection() {
        // A rule dates a task, so one that takes no date (C4) takes no repeat either.
        val env = Env(
            tasks = listOf(
                task("b") { it.copy(title = "B", status = TaskStatus.TASK_STATUS_BACKLOG) },
                child("bs", "b", "a") { it.copy(title = "BS", status = TaskStatus.TASK_STATUS_BACKLOG) }
            )
        )
        show(env, EditorTarget.Existing("bs"))
        openPanel()
        rule.onNodeWithText(s(R.string.schedule_refused)).assertExists()
        description(R.string.repeat_value, s(R.string.repeat_none)).assertDoesNotExist()
    }

    @Test
    fun theCustomRepeatFormEditsTheIntervalAndTheEnd() {
        val env = Env(tasks = listOf(allDayTask("t", "2026-11-23") { it.copy(title = "T") }))
        show(env, EditorTarget.Existing("t"))
        openPanel()
        description(R.string.repeat_value, s(R.string.repeat_none)).performScrollTo().performClick()
        rule.onNodeWithText(s(R.string.repeat_custom)).performClick()
        rule.waitForIdle()
        // From no repeat the form starts at the weekly preset.
        assertEquals("FREQ=WEEKLY;BYDAY=MO", env.tasks.getValue("t").rrule)
        description(R.string.repeat_every_label).performScrollTo().performTextInput("")
        rule.onNodeWithText(s(R.string.unit_month)).performScrollTo().performClick()
        rule.waitForIdle()
        assertEquals("FREQ=MONTHLY;BYMONTHDAY=23", env.tasks.getValue("t").rrule)
        rule.onNodeWithText(s(R.string.repeat_end_after)).performScrollTo().performClick()
        rule.waitForIdle()
        assertEquals("FREQ=MONTHLY;BYMONTHDAY=23;COUNT=10", env.tasks.getValue("t").rrule)
        rule.onNodeWithText(s(R.string.repeat_from_completion)).performScrollTo().performClick()
        rule.waitForIdle()
        val t = env.tasks.getValue("t")
        assertEquals("FREQ=MONTHLY;COUNT=10", t.rrule)
        assertEquals(todopia.sync.v1.RepeatMode.REPEAT_MODE_COMPLETION, t.repeat_mode)
    }

    @Test
    fun remindersFollowTheScheduleKindAndAnAddedOneTellsTheHost() {
        val env = Env(tasks = listOf(task("t") { it.copy(title = "T") }))
        val actions = RecordingActions()
        show(env, EditorTarget.Existing("t"), actions)
        openPanel()
        // No reminders without a date.
        rule.onNodeWithText(s(R.string.reminders_caption)).assertDoesNotExist()
        rule.onNodeWithText(s(R.string.quick_today)).performClick()
        rule.waitForIdle()
        // An all-day task's presets are days before.
        rule.onNodeWithText(s(R.string.reminder_add)).performScrollTo().performClick()
        rule.onNodeWithText(s(R.string.reminder_on_day) + " · 09:00").performClick()
        rule.waitForIdle()
        assertEquals(listOf<Reminder>(Reminder.AllDay(0, 540)), remindersOf(env.tasks.getValue("t").reminders))
        assertEquals(1, actions.reminders)
        // A timed task's are minutes before.
        description(R.string.all_day).performScrollTo().performClick()
        rule.waitForIdle()
        assertTrue(remindersOf(env.tasks.getValue("t").reminders).all { it is Reminder.Timed })
        rule.onNodeWithText(s(R.string.reminder_add)).performScrollTo().performClick()
        rule.onNodeWithText(s(R.string.reminder_before, s(R.string.reminder_minutes, 5))).performClick()
        rule.waitForIdle()
        assertEquals(
            listOf<Reminder>(Reminder.Timed(5), Reminder.Timed(0)),
            remindersOf(env.tasks.getValue("t").reminders)
        )
    }

    @Test
    fun aReminderIsRemovedWithItsButton() {
        val env = Env(
            tasks = listOf(
                allDayTask("t", "2026-11-23") {
                    it.copy(
                        title = "T",
                        reminders = com.todopia.model.reminders.toPb(listOf(Reminder.AllDay(1, 540)))
                    )
                }
            )
        )
        show(env, EditorTarget.Existing("t"))
        openPanel()
        val name = s(R.string.reminder_day_before) + " · 09:00"
        description(R.string.reminder_remove, name).performScrollTo().performClick()
        rule.waitForIdle()
        assertTrue(env.tasks.getValue("t").reminders.isEmpty())
    }

    // ---- subtasks, tags, list ------------------------------------------------------------------------------------

    @Test
    fun aSubtaskIsAddedAndTheFieldKeepsItsFocusForTheNext() {
        val env = Env(tasks = listOf(task("p") { it.copy(title = "Parent") }))
        show(env, EditorTarget.Existing("p"))
        description(R.string.subtask_add).performScrollTo().performTextInput("Draft slides")
        description(R.string.subtask_add).performImeAction()
        rule.waitForIdle()
        assertEquals("Draft slides", env.tasks.values.single { it.parent_task_id == "p" }.title)
        rule.onNodeWithText("Draft slides").assertExists()
        description(R.string.subtask_add).performTextInput("Send")
        description(R.string.subtask_add).performImeAction()
        rule.waitForIdle()
        assertEquals(2, env.tasks.values.count { it.parent_task_id == "p" })
    }

    @Test
    fun aSubtaskIsCompletedAndOpened() {
        val env =
            Env(
                tasks = listOf(
                    task("p") {
                        it.copy(title = "Parent")
                    },
                    child("c", "p", "a") { it.copy(title = "Sub A") }
                )
            )
        val actions = RecordingActions()
        show(env, EditorTarget.Existing("p"), actions)
        rule.onNodeWithText(s(R.string.subtasks)).assertExists()
        rule.onNodeWithText("0/1").assertExists()
        rule.onNodeWithText("Sub A").performScrollTo().performClick()
        assertEquals(listOf<Pair<String, String?>>("c" to null), actions.opened)
        description(R.string.complete_task, "Sub A").performScrollTo().performClick()
        rule.waitForIdle()
        assertEquals(TaskStatus.TASK_STATUS_DONE, env.tasks.getValue("c").status)
        rule.onNodeWithText("1/1").assertExists()
    }

    @Test
    fun aTagIsCreatedFromTheTypedNameAndRemovedWithItsChip() {
        val env = Env(tasks = listOf(task(uid(1)) { it.copy(title = "T") }), tags = listOf(tag(uid(2), "home")))
        show(env, EditorTarget.Existing(uid(1)))
        description(R.string.tag_add).performClick()
        rule.waitForIdle()
        description(R.string.tag_placeholder).performTextInput("errands")
        rule.onNodeWithText(s(R.string.tag_create, "errands")).performClick()
        rule.waitForIdle()
        assertEquals(setOf("home", "errands"), env.tags.values.map { it.name }.toSet())
        assertEquals(1, env.links.size)
        // An existing tag is offered by its name and added by id.
        description(R.string.tag_placeholder).performTextInput("ho")
        rule.onNodeWithText("#home").performClick()
        rule.waitForIdle()
        assertEquals(2, env.links.size)
        rule.onNodeWithContentDescription(s(R.string.tag_remove, "errands")).performClick()
        rule.waitForIdle()
        assertEquals(1, env.links.size)
    }

    @Test
    fun aTagNameWithASpaceIsRefusedInline() {
        val env = Env(tasks = listOf(task(uid(1)) { it.copy(title = "T") }))
        show(env, EditorTarget.Existing(uid(1)))
        description(R.string.tag_add).performClick()
        description(R.string.tag_placeholder).performTextInput("two words")
        rule.waitForIdle()
        rule.onNodeWithText(s(R.string.tag_spaces)).assertIsDisplayed()
        rule.onNodeWithText(s(R.string.tag_create, "two words")).assertDoesNotExist()
    }

    @Test
    fun theListChipOpensThePickerAndMovesTheTask() {
        val env = Env(tasks = listOf(task("t") { it.copy(title = "T") }))
        show(env, EditorTarget.Existing("t"))
        description(R.string.list_chip, "Inbox").performClick()
        rule.onNodeWithText("Work").performClick()
        rule.waitForIdle()
        assertEquals(WORK, env.tasks.getValue("t").list_id)
        description(R.string.list_chip, "Work").assertIsDisplayed()
    }

    // ---- the menu ------------------------------------------------------------------------------------------------

    @Test
    fun theMenuDeletesATaskAndClosesTheEditor() {
        val env = Env(tasks = listOf(task("t") { it.copy(title = "T") }))
        val actions = RecordingActions()
        show(env, EditorTarget.Existing("t"), actions)
        description(R.string.editor_more).performClick()
        rule.onNodeWithText(s(R.string.action_delete)).performClick()
        rule.mainClock.advanceTimeBy(1000)
        rule.waitForIdle()
        assertNotNull(env.tasks.getValue("t").deleted_at)
        assertEquals(1, actions.closed)
        assertTrue(actions.reports.single() is com.todopia.appmands.Deleted)
    }

    @Test
    fun deletingAnOccurrenceAsksWhichOnesAndAppliesTheAnswer() {
        val env = Env(tasks = listOf(allDaySeries("s", "FREQ=DAILY", "2026-11-23") { it.copy(title = "Standup") }))
        val actions = RecordingActions()
        show(env, EditorTarget.Existing("s", "2026-11-25"), actions)
        rule.onNodeWithText(s(R.string.occurrence_on, "Wed 25 Nov")).assertIsDisplayed()
        description(R.string.editor_more).performClick()
        rule.onNodeWithText(s(R.string.action_delete)).performClick()
        rule.onNodeWithText(s(R.string.delete_title, "Standup")).assertIsDisplayed()
        assertTrue(env.sent.isEmpty())
        rule.onNodeWithText(s(R.string.cancel)).performClick()
        rule.waitForIdle()
        rule.onNodeWithText(s(R.string.delete_title, "Standup")).assertDoesNotExist()
        description(R.string.editor_more).performClick()
        rule.onNodeWithText(s(R.string.action_delete)).performClick()
        rule.onNodeWithText(s(R.string.delete_this)).performClick()
        rule.mainClock.advanceTimeBy(1000)
        rule.waitForIdle()
        assertEquals(listOf("2026-11-25"), env.tasks.getValue("s").exdates)
        assertEquals(1, actions.closed)
    }

    @Test
    fun theMenuOfAnOccurrenceCanDetachIt() {
        val env = Env(tasks = listOf(allDaySeries("s", "FREQ=DAILY", "2026-11-23") { it.copy(title = "Standup") }))
        val actions = RecordingActions()
        show(env, EditorTarget.Existing("s", "2026-11-25"), actions)
        description(R.string.editor_more).performClick()
        rule.onNodeWithText(s(R.string.action_detach)).performClick()
        rule.waitForIdle()
        val copy = env.tasks.values.first { it.id != "s" }
        assertEquals(listOf<Pair<String, String?>>(copy.id to null), actions.opened)
        assertNull(env.tasks.getValue("s").exdates.firstOrNull { it != "2026-11-25" })
    }

    // ---- full screen ---------------------------------------------------------------------------------------------

    @Test
    fun theParentBreadcrumbsShowAtBothSizesAndExpandingOffersClose() {
        val env =
            Env(
                tasks = listOf(
                    task("p") {
                        it.copy(title = "Parent")
                    },
                    child("c", "p", "a") { it.copy(title = "Child") }
                )
            )
        val actions = RecordingActions()
        show(env, EditorTarget.Existing("c"), actions)
        // Owner 2026-11-23: a subtask's parents show at half height too, not only when expanded.
        rule.onNodeWithText("Parent").assertExists()
        sizeAction(R.string.editor_expand)
        rule.waitForIdle()
        description(R.string.editor_close).assertIsDisplayed()
        rule.onNodeWithText("Parent").performClick()
        assertEquals(listOf<Pair<String, String?>>("p" to null), actions.opened)
        description(R.string.editor_close).performClick()
        rule.mainClock.advanceTimeBy(1000)
        rule.waitForIdle()
        assertEquals(1, actions.closed)
    }

    @Test
    fun backReturnsToTheTaskTheEditorCameFromBeforeItCloses() {
        // The device smoke suite, 2026-11-23: the host's own Back handler, composed outside the sheet, was asked after
        // the sheet's (which closes it), so Back from a breadcrumb or a subtask closed the editor.
        val env = Env(tasks = listOf(task("t") { it.copy(title = "T") }))
        var history by androidx.compose.runtime.mutableStateOf(1)
        val actions = object : EditorActions {
            var closed = 0

            override fun close() {
                closed++
            }

            override fun openTask(taskId: String, occurrenceDate: String?) = Unit

            override val canGoBack: Boolean get() = history > 0

            override fun back() {
                history--
            }
        }
        show(env, EditorTarget.Existing("t"), actions)
        rule.activityRule.scenario.onActivity { it.onBackPressedDispatcher.onBackPressed() }
        rule.waitForIdle()
        assertEquals(0, history)
        assertEquals(0, actions.closed)
        rule.activityRule.scenario.onActivity { it.onBackPressedDispatcher.onBackPressed() }
        rule.mainClock.advanceTimeBy(1000)
        rule.waitForIdle()
        assertEquals(1, actions.closed)
    }

    @Test
    fun aTaskDeletedElsewhereClosesTheEditor() {
        val env = Env(tasks = listOf(task("t") { it.copy(title = "T") }))
        val actions = RecordingActions()
        show(env, EditorTarget.Existing("t"), actions)
        env.mutate(
            listOf(
                com.todopia.model.task.trashTask(
                    env.tasks.getValue("t")
                ).copy(client_mut_id = "018f9999-0000-7000-8000-000000000001", trash_batch_id = "b")
            )
        )
        rule.mainClock.advanceTimeBy(1000)
        rule.waitForIdle()
        assertEquals(1, actions.closed)
    }

    @Test
    fun aRetargetShowsTheOtherTaskAndSavesTheOldOnesTyping() {
        val env =
            Env(
                tasks = listOf(
                    task("p") {
                        it.copy(title = "Parent")
                    },
                    child("c", "p", "a") { it.copy(title = "Sub A") }
                )
            )
        var target by androidx.compose.runtime.mutableStateOf<EditorTarget>(EditorTarget.Existing("p"))
        val actions = object : EditorActions {
            override fun close() = Unit

            override fun openTask(taskId: String, occurrenceDate: String?) {
                target = EditorTarget.Existing(taskId, occurrenceDate)
            }
        }
        rule.setContent {
            DopeTheme(ThemeChoice()) {
                Box(Modifier.fillMaxSize()) { TaskEditorSheet(env.planner, env.runner, target, actions) }
            }
        }
        rule.waitForIdle()
        description(R.string.editor_title).performTextInput("!")
        rule.onNodeWithText("Sub A").performScrollTo().performClick()
        rule.waitForIdle()
        assertEquals("Parent!", env.tasks.getValue("p").title)
        description(R.string.editor_title).assertTextEquals("Sub A")
        // The parent is the subtask's breadcrumb (at both sizes).
        rule.onNodeWithText("Parent!").assertExists()
    }

    // ---- editing paused (a lapsed account reads only) ------------------------------------------------------------

    private fun editable(id: Int) = description(id).assert(SemanticsMatcher.keyIsDefined(SemanticsActions.SetText))

    private fun readOnly(id: Int) = description(id).assert(SemanticsMatcher.keyNotDefined(SemanticsActions.SetText))

    @Test
    fun theFieldsAreEditableWithAccessAndReadOnlyWhileEditingIsPaused() {
        val env = Env(
            tasks = listOf(
                task("t") { it.copy(title = "Write report", description_md = "Some notes") },
                child("c", "t", "a") { it.copy(title = "Outline") }
            )
        )
        val actions = RecordingActions()
        show(env, EditorTarget.Existing("t"), actions)
        editable(R.string.editor_title)
        description(R.string.subtask_add).assertExists()

        actions.editable = false
        rule.waitForIdle()
        // The title still shows (and selects for copying); nothing can be typed into it.
        readOnly(R.string.editor_title)
        description(R.string.editor_title).assertTextEquals("Write report", includeEditableText = true)
        // The description reads as rendered text with no field behind it; no field for a new subtask.
        rule.onNodeWithText("Some notes").assertIsDisplayed().performClick()
        description(R.string.description_label).assertDoesNotExist()
        description(R.string.subtask_add).assertDoesNotExist()
        rule.onNodeWithText("Outline").assertExists()
        assertTrue(env.sent.isEmpty())

        actions.editable = true
        rule.waitForIdle()
        editable(R.string.editor_title)
        description(R.string.subtask_add).assertExists()
    }

    /** Access ends now: the runner refuses (an expired trial) and the host's fields read only, as at the exact timer. */
    private fun endAccess(env: Env, actions: RecordingActions) {
        env.access =
            accessOf(
                Entitlement(id = "u1", user_id = "u1", plan = Plan.PLAN_TRIAL, access_until = NOW.minusSeconds(1)),
                NOW
            )
        actions.editable = false
    }

    @Test
    fun aTitleBeingTypedWhenAccessEndsIsSavedThenReadsOnly() {
        // The web's "saves the title or the description being typed when access ends".
        val env = Env(tasks = listOf(task("t") { it.copy(title = "Old") }))
        val actions = RecordingActions()
        show(env, EditorTarget.Existing("t"), actions)
        description(R.string.editor_title).performTextInput(" and new")
        assertEquals("Old", env.tasks.getValue("t").title)
        endAccess(env, actions)
        rule.waitForIdle()
        assertEquals("Old and new", env.tasks.getValue("t").title)
        readOnly(R.string.editor_title)
        assertEquals(0, actions.pausedNotices)
        // Nothing else is saved later (the dismiss's flush finds nothing typed, so no refusal either).
        dismiss()
        rule.waitForIdle()
        assertEquals(1, env.calls.size)
    }

    @Test
    fun aDescriptionBeingTypedWhenAccessEndsIsSavedThenReadsOnly() {
        val env = Env(tasks = listOf(task("t") { it.copy(title = "T") }))
        val actions = RecordingActions()
        show(env, EditorTarget.Existing("t"), actions)
        rule.mainClock.autoAdvance = false
        description(R.string.description_label).performTextInput("Some notes")
        rule.mainClock.advanceTimeBy(100)
        assertEquals("", env.tasks.getValue("t").description_md)
        endAccess(env, actions)
        rule.mainClock.advanceTimeBy(100)
        assertEquals("Some notes", env.tasks.getValue("t").description_md)
        rule.mainClock.autoAdvance = true
        rule.waitForIdle()
        description(R.string.description_label).assertDoesNotExist()
        assertEquals(1, env.calls.size)
    }

    @Test
    fun whileEditingIsPausedTheBarsAndFootersControlsShowTheNoticeInsteadOfAPicker() {
        val env = Env(
            tasks = listOf(
                task("t") { it.copy(title = "Write report") },
                child("c", "t", "a") { it.copy(title = "Outline") }
            )
        )
        val actions = RecordingActions()
        actions.editable = false
        show(env, EditorTarget.Existing("t"), actions)

        description(R.string.priority_chip, s(R.string.priority_none)).performClick()
        rule.onNodeWithText(s(R.string.priority_high)).assertDoesNotExist()
        assertEquals(1, actions.pausedNotices)

        openPanel()
        assertEquals(2, actions.pausedNotices)

        description(R.string.list_chip, "Inbox").performClick()
        rule.onNodeWithText("Work").assertDoesNotExist()
        assertEquals(3, actions.pausedNotices)

        description(R.string.complete_task, "Write report").performClick()
        description(R.string.complete_task, "Outline").performScrollTo().performClick()
        description(R.string.tag_add).performClick()
        rule.waitForIdle()
        assertEquals(6, actions.pausedNotices)
        assertEquals(TaskStatus.TASK_STATUS_TODO, env.tasks.getValue("t").status)
        assertEquals(TaskStatus.TASK_STATUS_TODO, env.tasks.getValue("c").status)
        assertTrue(env.sent.isEmpty())
    }
}

/** A `:ui` string, in the test's (default, English) locale. */
private fun uiString(id: Int): String =
    androidx.test.core.app.ApplicationProvider.getApplicationContext<android.content.Context>().getString(id)
