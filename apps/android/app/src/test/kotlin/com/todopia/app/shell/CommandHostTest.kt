package com.todopia.app.shell

import android.app.Application
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.swipeLeft
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.todopia.appmands.Command
import com.todopia.appmands.CommandEnvironment
import com.todopia.appmands.MutationSink
import com.todopia.appmands.Runner
import com.todopia.appmands.SettingsCommands
import com.todopia.appmands.Subject
import com.todopia.appmands.TaskCloseCommands
import com.todopia.appmands.TaskEditCommands
import com.todopia.appmands.TaskPreset
import com.todopia.appmands.TaskPriority
import com.todopia.appmands.TaskRename
import com.todopia.appmands.TaskScheduleCommands
import com.todopia.appponents.PlannerSnapshot
import com.todopia.appponents.drag.DragSurface
import com.todopia.appponents.drag.DropZones
import com.todopia.core.Clock
import com.todopia.feature.calendar.DraftSchedule
import com.todopia.feature.tasks.TasksScreen
import com.todopia.feature.tasks.TasksState
import com.todopia.model.schedule.SchedulePreset
import com.todopia.model.settings.preferences
import com.todopia.model.store.MapPlannerReader
import com.todopia.sync.Rebase
import com.todopia.sync.accessOf
import com.todopia.ui.SnackbarHost
import com.todopia.ui.sound.CompletionPlayer
import com.todopia.ui.theme.DopeTheme
import com.todopia.ui.theme.ThemeChoice
import com.todopia.ui.theme.Voice
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.util.Locale
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue
import org.junit.Rule
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import todopia.sync.v1.Entitlement
import todopia.sync.v1.EntityKind
import todopia.sync.v1.List as PbList
import todopia.sync.v1.ListKind
import todopia.sync.v1.Mutation
import todopia.sync.v1.Plan
import todopia.sync.v1.ScheduleKind
import todopia.sync.v1.Task
import todopia.sync.v1.TaskStatus
import todopia.sync.v1.UserSettings

private val NOW: Instant = Instant.parse("2026-11-23T09:00:00Z")
private val ZONE: ZoneId = ZoneId.of("UTC")
private val DAY: LocalDate = LocalDate.parse("2026-11-23")
private val TODO = TaskStatus.TASK_STATUS_TODO
private val DONE = TaskStatus.TASK_STATUS_DONE

/** The engine's optimistic view without a server: every mutation through the sync layer's pure rebase. */
private class Store(tasks: List<Task>) : MutationSink {
    val lists = mapOf("inbox" to PbList(id = "inbox", name = "Inbox", sort_key = "a", kind = ListKind.LIST_KIND_INBOX))
    val tasks = LinkedHashMap(tasks.associateBy { it.id })
    var settings: UserSettings? = UserSettings(id = "s1", user_id = "u1")
    private var revision = 1L
    val planner = mutableStateOf(snapshot())

    fun snapshot() = PlannerSnapshot(
        MapPlannerReader(lists = lists, tasks = HashMap(tasks), settings = settings, revision = revision),
        preferences(settings, Locale.US),
        ZONE,
        Locale.US,
        NOW
    )

    override fun mutate(m: List<Mutation>) {
        for (x in m) {
            if (x.entity == EntityKind.ENTITY_KIND_USER_SETTINGS) {
                settings = Rebase.rebase(settings, listOf(x)) as UserSettings?
            } else {
                val next = Rebase.rebase(tasks[x.id], listOf(x)) as Task?
                if (next == null) tasks.remove(x.id) else tasks[x.id] = next
            }
        }
        revision++
        planner.value = snapshot()
    }

    fun status(id: String) = tasks.getValue(id).status
}

/** Records what the host asks the speaker to play. */
private class FakePlayer : CompletionPlayer {
    val played = ArrayList<Voice>()
    val fanfares = ArrayList<Voice>()

    override fun play(voice: Voice, nowMs: Long) {
        played += voice
    }

    override fun dayClosed(voice: Voice) {
        fanfares += voice
    }

    override fun preview(voice: Voice) = Unit

    override fun prepare(voice: Voice) = Unit

    override fun release() = Unit
}

private fun task(id: String, title: String, parent: String = "", status: TaskStatus = TODO) =
    Task(id = id, list_id = "inbox", title = title, sort_key = id, parent_task_id = parent, status = status)

@RunWith(AndroidJUnit4::class)
@Config(qualifiers = "w360dp-h2000dp-mdpi", application = Application::class)
class CommandHostTest {
    @get:Rule
    val rule = createComposeRule()

    // A parent with an open subtask, an open grandchild and a subtask completed before.
    private val store = Store(
        listOf(
            task("p", "Plan the trip"),
            task("c", "Book the flights", parent = "p"),
            task("g", "Compare fares", parent = "c"),
            task("d", "Renew the passport", parent = "p", status = DONE)
        )
    )
    private val runner = Runner(
        sink = store,
        reader = { store.snapshot().reader },
        rejections = { AutoCloseable { } },
        clock = Clock { NOW },
        environment = { CommandEnvironment(ZONE, Locale.US, { null }) },
        access = { access }
    )

    /** What the account may do: editable (no entitlement row) unless a test ends its trial. */
    private var access = accessOf(null, NOW)
    private lateinit var host: CommandHost
    private val player = FakePlayer()
    private var voice: Voice? = Voice.Snowball
    private var celebrations = true
    private var clock = 10_000L
    private val nav = ShellNavigation()
    private val zones = DropZones()

    /** The Tasks tab wired to the shell's host as `MainShell` wires it, with the shell's snackbar. */
    private fun show() {
        rule.setContent {
            DopeTheme(ThemeChoice()) {
                val scope = rememberCoroutineScope()
                val strings = shellStrings()
                host = remember {
                    CommandHost(
                        runner,
                        scope,
                        strings,
                        { Locale.US },
                        sound = player,
                        voice = { voice },
                        celebrations = { celebrations },
                        now = { clock },
                        canEdit = { access.canEdit }
                    )
                }
                val actions = remember { TasksHost(host, { store.planner.value }, nav, zones) {} }
                Box(Modifier.fillMaxSize()) {
                    TasksScreen(store.planner, TasksState(), actions)
                    SnackbarHost(host.snackbar, Modifier.align(Alignment.BottomCenter))
                }
            }
        }
    }

    private fun shown(text: String) = rule.onAllNodesWithText(text).fetchSemanticsNodes().isNotEmpty()

    @Test
    fun aRefusedEditWhileTheTrialHasEndedSaysEditingIsPausedAndChangesNothing() {
        access = accessOf(
            Entitlement(id = "u1", user_id = "u1", plan = Plan.PLAN_TRIAL, access_until = NOW.minusSeconds(60)),
            NOW
        )
        show()
        rule.onNodeWithContentDescription("Plan the trip").performClick()
        rule.waitForIdle()
        assertTrue(shown("Editing is paused on this account. Your data is safe."))
        assertEquals(TODO, store.status("p"))
        assertTrue(!shown("Undo"), "the notice offers nothing to do")
        assertTrue(!runner.canUndo.value)
    }

    @Test
    fun aDrawnDraftWhileTheTrialHasEndedOpensNoFieldAndSaysEditingIsPaused() {
        show()
        val calendar = CalendarHost(host, nav) {}
        access = accessOf(
            Entitlement(id = "u1", user_id = "u1", plan = Plan.PLAN_TRIAL, access_until = NOW.minusSeconds(60)),
            NOW
        )
        rule.runOnIdle { calendar.createDraft(DraftSchedule.AllDay(DAY, DAY)) }
        rule.waitForIdle()
        assertNull(nav.editor, "nothing to type into that could not be saved")
        assertTrue(shown("Editing is paused on this account. Your data is safe."))
        access = accessOf(null, NOW)
        rule.runOnIdle { calendar.createDraft(DraftSchedule.AllDay(DAY, DAY)) }
        assertNotNull(nav.editor)
    }

    @Test
    fun completingAParentFromItsRowOffersUndoWhichReopensExactlyTheSubtasksItClosed() {
        show()
        rule.onNodeWithContentDescription("Plan the trip").performClick()
        rule.waitForIdle()
        assertEquals(listOf(DONE, DONE, DONE, DONE), listOf("p", "c", "g", "d").map(store::status))
        assertTrue(shown("Completed"))
        rule.onNodeWithText("Undo").performClick()
        rule.waitForIdle()
        assertEquals(listOf(TODO, TODO, TODO, DONE), listOf("p", "c", "g", "d").map(store::status))
        assertTrue(!shown("Completed"), "the notice is gone with its step")
        assertTrue(!runner.canUndo.value, "the completion was one undo step")
    }

    @Test
    fun theCalendarsNightHandlesSetTheRangeThroughCalendarNightHours() {
        show()
        store.settings = store.settings?.copy(night_hidden = true, night_start_min = 1380, night_end_min = 420)
        val calendar = CalendarHost(host, nav) {}
        rule.runOnIdle { calendar.setNightHours(60, 420) }
        rule.waitForIdle()
        assertEquals(60 to 420, store.settings?.night_start_min to store.settings?.night_end_min)
        assertTrue(!runner.canUndo.value, "a preference is no undo step")
    }

    @Test
    fun aCommandThatFailsToComputeChangesNothingAndSaysCouldntDoThat() {
        show()
        val failing = Command<Unit>("task.move", "Move task") { _, _ -> error("a bug in the step") }
        rule.runOnIdle { host.run(failing, Unit) }
        rule.waitForIdle()
        assertTrue(shown("Couldn't do that"))
        assertEquals(listOf(TODO, TODO, TODO, DONE), listOf("p", "c", "g", "d").map(store::status))
        assertTrue(!runner.canUndo.value)
    }

    @Test
    fun aNewStepReplacesTheNoticeAndPreferencesAndTypedTextSayNothing() {
        show()
        rule.runOnIdle { host.run(TaskCloseCommands.toggleWontDo, Subject("c")) }
        rule.waitForIdle()
        assertTrue(shown("Won't do"))
        rule.runOnIdle { host.run(TaskCloseCommands.toggleWontDo, Subject("c")) }
        rule.waitForIdle()
        assertTrue(shown("Reopened"))
        assertTrue(!shown("Won't do"))
        // A preference (no undo step) and a rename (its own feedback) take the notice away and show none.
        rule.runOnIdle { host.run(SettingsCommands.toggleCompleted, Unit) }
        rule.waitForIdle()
        assertTrue(!shown("Reopened"))
        rule.runOnIdle { host.run(TaskEditCommands.rename, TaskRename("p", "Plan the holiday")) }
        rule.waitForIdle()
        assertTrue(!shown("Undo"))
    }

    @Test
    fun aStepTheEditorRunsThroughTheRunnerOffersUndoTooButNotItsFieldEdits() {
        show()
        rule.runOnIdle { runner.run(TaskCloseCommands.toggleDone, Subject("g")) }
        rule.waitForIdle()
        assertTrue(shown("Completed"))
        rule.runOnIdle { runner.run(TaskEditCommands.setPriority, TaskPriority("p", 1)) }
        rule.waitForIdle()
        assertTrue(!shown("Priority changed"), "the editor's own field shows the change")
        rule.runOnIdle { host.run(TaskEditCommands.setPriority, TaskPriority("p", 2)) }
        rule.waitForIdle()
        assertTrue(shown("Priority changed"), "from a tab's menu it is said")
    }

    @Test
    fun aRowsLeftSwipeWaitsForATapOnTheCalendarAndShowsIt() {
        nav.tab = Tab.Tasks
        show()
        rule.onNodeWithText("Plan the trip").performTouchInput { swipeLeft() }
        rule.waitForIdle()
        val placing = assertNotNull(zones.placing)
        assertEquals("p" to "Plan the trip", placing.taskId to placing.title)
        assertEquals(DragSurface.TASKS, placing.from)
        assertEquals(Tab.Calendar, nav.tab)
        assertEquals(null, nav.editor, "no editor: the calendar takes the task")
        assertTrue(!runner.canUndo.value, "nothing written yet")
    }

    @Test
    fun removeFromCalendarInTheEditorSaysDateRemovedWithUndo() {
        store.tasks["dated"] = task("dated", "Call the bank").copy(
            schedule_kind = ScheduleKind.SCHEDULE_KIND_ALL_DAY,
            start_date = "2026-11-24",
            end_date = "2026-11-24"
        )
        store.planner.value = store.snapshot()
        show()
        rule.runOnIdle {
            runner.run(TaskScheduleCommands.schedulePreset, TaskPreset("dated", SchedulePreset.CLEAR))
        }
        rule.waitForIdle()
        assertTrue(shown("Date removed"))
        rule.onNodeWithText("Undo").performClick()
        rule.waitForIdle()
        assertEquals("2026-11-24", store.tasks.getValue("dated").start_date)
    }

    @Test
    fun aCompletionFromAnySurfacePlaysTheVoiceOnceAndWontDoOrUndoNothing() {
        show()
        rule.onNodeWithContentDescription("Book the flights").performClick()
        rule.waitForIdle()
        assertEquals(listOf(Voice.Snowball), player.played, "a row's checkbox")
        rule.runOnIdle { runner.run(TaskCloseCommands.toggleDone, Subject("p")) }
        rule.waitForIdle()
        assertEquals(listOf(Voice.Snowball, Voice.Snowball), player.played, "the editor or search, through the runner")
        rule.runOnIdle { runner.undo() }
        rule.runOnIdle { host.run(TaskCloseCommands.toggleWontDo, Subject("p")) }
        rule.waitForIdle()
        assertEquals(2, player.played.size, "an undo and won't do play nothing")
    }

    @Test
    fun offIsSilent() {
        voice = null
        show()
        rule.onNodeWithContentDescription("Plan the trip").performClick()
        rule.waitForIdle()
        assertTrue(player.played.isEmpty())
    }

    @Test
    fun aDayThatClosesRightAfterACompletionPlaysOneFanfare() {
        show()
        rule.runOnIdle { host.dayClosed() }
        assertTrue(player.fanfares.isEmpty(), "no completion here: another device closed it")
        rule.runOnIdle { host.run(TaskCloseCommands.toggleDone, Subject("g")) }
        rule.runOnIdle {
            clock += 300
            host.dayClosed()
            clock += 100
            host.dayClosed()
        }
        assertEquals(listOf(Voice.Snowball), player.fanfares, "days closing together play one fanfare")
        rule.runOnIdle {
            clock += 2000
            host.dayClosed()
        }
        assertEquals(1, player.fanfares.size, "long after the completion it is not its doing")
    }

    @Test
    fun noFanfareWithCelebrationsOffOrTheSoundOff() {
        show()
        celebrations = false
        rule.runOnIdle { host.run(TaskCloseCommands.toggleDone, Subject("g")) }
        rule.runOnIdle { host.dayClosed() }
        celebrations = true
        voice = null
        rule.runOnIdle {
            clock += 700
            host.dayClosed()
        }
        assertTrue(player.fanfares.isEmpty())
    }
}
