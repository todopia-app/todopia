package com.todopia.app.shell

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.MutableState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.movableContentOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.test.assertIsNotSelected
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.click
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasScrollAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.unit.dp
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.todopia.appmands.TaskDropTo
import com.todopia.appponents.LocalPlanner
import com.todopia.appponents.PlannerSnapshot
import com.todopia.appponents.drag.DragSurface
import com.todopia.appponents.drag.DragTask
import com.todopia.appponents.drag.DropZones
import com.todopia.feature.calendar.CalendarActions
import com.todopia.feature.calendar.CalendarPreviewData
import com.todopia.feature.calendar.CalendarScreen
import com.todopia.feature.calendar.CalendarState
import com.todopia.feature.calendar.DraftSchedule
import com.todopia.feature.calendar.HeaderPlace
import com.todopia.feature.tasks.NoTasksActions
import com.todopia.feature.tasks.TasksActions
import com.todopia.feature.tasks.TasksScreen
import com.todopia.feature.tasks.TasksState
import com.todopia.model.schedule.Schedule
import com.todopia.model.sidebar.CALENDAR_MIN_WIDTH
import com.todopia.model.sidebar.SIDEBAR_MAX_WIDTH
import com.todopia.model.sidebar.SIDEBAR_MIN_WIDTH
import com.todopia.model.store.MapPlannerReader
import com.todopia.model.view.CalendarViewKind
import com.todopia.sync.Access
import com.todopia.sync.accessOf
import com.todopia.ui.Text
import com.todopia.ui.theme.DopeTheme
import com.todopia.ui.theme.ThemeChoice
import java.time.Instant
import java.time.LocalDate
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue
import org.junit.Rule
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import todopia.sync.v1.Entitlement
import todopia.sync.v1.Plan
import todopia.sync.v1.Task
import todopia.sync.v1.TaskStatus

/**
 * The shell's layout per window (landscape spec §2): the tabs and the bottom bar on a narrow window, the calendar and
 * the Tasks panel on a wide one, the screens' state kept across a switch; and a task carried between the real Tasks
 * screen and the real calendar, through the Calendar tab on a narrow window (§5) and side by side on a wide one (§4).
 */
@RunWith(AndroidJUnit4::class)
class ShellLayoutTest {
    @get:Rule
    val rule = createComposeRule()

    private val zones = DropZones()
    private val tab = mutableStateOf(Tab.Calendar)
    private val panelDrops = mutableListOf<PanelDrop>()
    private var panelShows = 0
    private val settingsOpen = mutableStateOf(false)
    private var settingsOpened = 0

    /** The layout as `MainShell` decides it from the window, with [calendar] and [tasks] as its panes. */
    @Composable
    private fun Layout(
        calendar: @Composable () -> Unit,
        tasks: @Composable () -> Unit,
        wide: Boolean = isWide(windowWidthDp()),
        panelVisible: Boolean = true,
        access: Access? = null,
        heldChanges: Int = 0,
        heldCaptures: Int = 0
    ) {
        val windowDp = windowWidthDp()
        ShellLayout(
            wide = wide,
            tab = tab.value,
            onTab = { tab.value = it },
            onNewTask = {},
            panelVisible = panelVisible,
            panelWidth = panelWidth(320, windowDp),
            zones = zones,
            calendar = calendar,
            tasks = tasks,
            windowDp = windowDp,
            onPanelDrop = { panelDrops += it },
            onPanelShow = { panelShows++ },
            settingsOpen = settingsOpen.value,
            onSettings = { settingsOpened++ },
            access = access,
            heldChanges = heldChanges,
            heldCaptures = heldCaptures
        )
    }

    private fun showPlaceholders(
        panelVisible: Boolean = true,
        access: Access? = null,
        heldChanges: Int = 0,
        heldCaptures: Int = 0
    ) {
        rule.setContent {
            DopeTheme(ThemeChoice()) {
                Layout(
                    { Text("calendar pane") },
                    { Text("tasks pane") },
                    panelVisible = panelVisible,
                    access = access,
                    heldChanges = heldChanges,
                    heldCaptures = heldCaptures
                )
            }
        }
        rule.waitForIdle()
    }

    // ---- The layout per window -----------------------------------------------------------------------------------

    @Test
    @Config(qualifiers = "w411dp-h891dp")
    fun aNarrowWindowShowsOneTabAndTheBottomBar() {
        showPlaceholders()
        rule.onNodeWithText("calendar pane").assertExists()
        rule.onNodeWithText("tasks pane").assertDoesNotExist()
        rule.onNodeWithContentDescription("New task").assertExists()
        rule.onNodeWithContentDescription("Tasks").performClick()
        rule.waitForIdle()
        rule.onNodeWithText("tasks pane").assertExists()
        rule.onNodeWithText("calendar pane").assertDoesNotExist()
    }

    @Test
    @Config(qualifiers = "w411dp-h891dp")
    fun theGearOpensSettingsAndIsTheSelectedCellWhileItIsOpen() {
        showPlaceholders()
        rule.onNodeWithContentDescription("Settings").assertIsNotSelected()
        rule.onNodeWithContentDescription("Settings").performClick()
        assertEquals(1, settingsOpened)
        settingsOpen.value = true
        rule.waitForIdle()
        rule.onNodeWithContentDescription("Settings").assertIsSelected()
        rule.onNodeWithContentDescription("Calendar").assertIsNotSelected()
        rule.onNodeWithContentDescription("Settings").performClick() // already open: nothing
        assertEquals(1, settingsOpened)
        assertEquals(Tab.Calendar, tab.value)
    }

    @Test
    @Config(qualifiers = "w891dp-h411dp-land")
    fun aWideWindowShowsTheCalendarAndThePanelWithoutTheBottomBar() {
        showPlaceholders()
        rule.onNodeWithText("calendar pane").assertExists()
        rule.onNodeWithText("tasks pane").assertExists()
        rule.onNodeWithContentDescription("New task").assertDoesNotExist()
        rule.onNodeWithContentDescription("Calendar").assertDoesNotExist()
        rule.onNodeWithContentDescription("Settings").assertDoesNotExist()
        val calendar = rule.onNodeWithTag(TAG_CALENDAR).fetchSemanticsNode().boundsInRoot
        val panel = rule.onNodeWithTag(TAG_TASKS).fetchSemanticsNode().boundsInRoot
        assertTrue(panel.left >= calendar.right - 1f, "the panel is right of the calendar")
    }

    @Test
    @Config(qualifiers = "w891dp-h411dp-land")
    fun aHiddenPanelLeavesTheCalendarAlone() {
        showPlaceholders(panelVisible = false)
        rule.onNodeWithText("calendar pane").assertExists()
        rule.onNodeWithText("tasks pane").assertDoesNotExist()
    }

    // ---- The read-only strip (billing spec §5.4) ------------------------------------------------------------------

    private val ended = Instant.parse("2026-12-01T09:00:00Z")
    private val now = ended.plusSeconds(3600)

    private fun access(plan: Plan, until: Instant?) =
        accessOf(Entitlement(id = "u1", user_id = "u1", plan = plan, access_until = until), now)

    private val stripText =
        "Your trial has ended. Your data is safe and stays readable here. Editing is paused on this account."

    @Test
    @Config(qualifiers = "w411dp-h891dp")
    fun theStripShowsAboveTheTabWhenTheTrialHasEnded() {
        showPlaceholders(access = access(Plan.PLAN_TRIAL, ended), heldChanges = 2, heldCaptures = 3)
        rule.onNodeWithText(stripText).assertExists()
        rule.onNodeWithText("2 changes on this phone will sync when editing resumes.").assertExists()
        rule.onNodeWithText("3 captures are saved on this phone and will be added when editing resumes.").assertExists()
        val strip = rule.onNodeWithTag(TAG_ACCESS_STRIP).fetchSemanticsNode()
        assertTrue(strip.config.contains(SemanticsActions.OnClick).not(), "no button, no link")
        val calendar = rule.onNodeWithTag(TAG_CALENDAR).fetchSemanticsNode().boundsInRoot
        assertTrue(strip.boundsInRoot.bottom <= calendar.top + 1f, "the strip comes first")
    }

    @Test
    @Config(qualifiers = "w891dp-h411dp-land")
    fun theStripSpansTheWideLayoutWithoutCountsWhenNothingIsHeld() {
        showPlaceholders(access = access(Plan.PLAN_TRIAL, ended))
        rule.onNodeWithText(stripText).assertExists()
        rule.onNodeWithText("changes on this phone", substring = true).assertDoesNotExist()
        rule.onNodeWithText("captures are saved", substring = true).assertDoesNotExist()
        val strip = rule.onNodeWithTag(TAG_ACCESS_STRIP).fetchSemanticsNode().boundsInRoot
        val calendar = rule.onNodeWithTag(TAG_CALENDAR).fetchSemanticsNode().boundsInRoot
        val panel = rule.onNodeWithTag(TAG_TASKS).fetchSemanticsNode().boundsInRoot
        assertTrue(strip.bottom <= calendar.top + 1f && strip.bottom <= panel.top + 1f, "above both panes")
    }

    @Test
    @Config(qualifiers = "w411dp-h891dp")
    fun theStripIsHiddenWhileTheAccountCanEditOrIsNotUnderBilling() {
        val shown = mutableStateOf<Access?>(access(Plan.PLAN_TRIAL, now.plusSeconds(86_400)))
        rule.setContent {
            DopeTheme(ThemeChoice()) { Layout({ Text("calendar pane") }, { Text("tasks pane") }, access = shown.value) }
        }
        rule.onNodeWithTag(TAG_ACCESS_STRIP).assertDoesNotExist()
        shown.value = access(Plan.PLAN_UNLIMITED, ended)
        rule.waitForIdle()
        rule.onNodeWithTag(TAG_ACCESS_STRIP).assertDoesNotExist()
        shown.value = access(Plan.PLAN_PRO_MONTHLY, ended)
        rule.waitForIdle()
        rule.onNodeWithTag(TAG_ACCESS_STRIP).assertExists()
        shown.value = null
        rule.waitForIdle()
        rule.onNodeWithTag(TAG_ACCESS_STRIP).assertDoesNotExist()
    }

    @Test
    fun theWidthRuleAndThePanelsBounds() {
        assertTrue(isWide(600) && isWide(891) && !isWide(411) && !isWide(599))
        assertEquals(320.dp, panelWidth(320, 891))
        assertEquals(SIDEBAR_MIN_WIDTH.dp, panelWidth(100, 891), "never narrower than its minimum")
        assertEquals((700 - CALENDAR_MIN_WIDTH).dp, panelWidth(SIDEBAR_MAX_WIDTH, 700), "the calendar keeps its room")
        assertEquals(SIDEBAR_MAX_WIDTH, panelMaxDp(2000), "never wider than its maximum")
        assertEquals(SIDEBAR_MIN_WIDTH, panelMaxDp(600), "a small window still has the minimum")
    }

    // ---- The panel's edge ------------------------------------------------------------------------------------------

    @Test
    fun aDragOfTheEdgeResizesWithinTheBoundsAndHidesPastTheThreshold() {
        val window = 891
        assertEquals(PanelDrop.Shown(400), panelDrop(320f, -80f, window), "dragged left: wider")
        assertEquals(PanelDrop.Shown(280), panelDrop(320f, 40f, window), "dragged right: narrower")
        assertEquals(PanelDrop.Shown(panelMaxDp(window)), panelDrop(320f, -900f, window), "kept within its maximum")
        val minimum = SIDEBAR_MIN_WIDTH - PANEL_HIDE_DP
        assertEquals(PanelDrop.Shown(SIDEBAR_MIN_WIDTH), panelDrop(320f, 320f - minimum, window), "at the threshold")
        assertEquals(PanelDrop.Hidden, panelDrop(320f, 320f - minimum + 1, window), "past it: hidden")
    }

    @Test
    fun aHiddenPanelPulledOutFromTheEdgeShowsAtTheWidthPulled() {
        val window = 891
        assertEquals(PanelDrop.Hidden, panelDrop(null, -(PANEL_REVEAL_DP - 1f), window), "not far enough")
        assertEquals(PanelDrop.Shown(SIDEBAR_MIN_WIDTH), panelDrop(null, -PANEL_REVEAL_DP.toFloat(), window))
        assertEquals(PanelDrop.Shown(300), panelDrop(null, -300f, window))
    }

    /** The grip [tag] dragged by [dxDp] (positive to the right) in ten steps. */
    private fun dragGrip(tag: String, dxDp: Float) {
        rule.onNodeWithTag(tag).performTouchInput {
            down(center)
            for (i in 1..10) {
                moveTo(center + Offset(dxDp * density * i / 10f, 0f))
                advanceEventTime(16)
            }
            up()
        }
        rule.waitForIdle()
    }

    @Test
    @Config(qualifiers = "w891dp-h411dp-land")
    fun theGripOnTheHairlineResizesThePanelAndHidesItWhenDraggedFarRight() {
        showPlaceholders()
        dragGrip(TAG_PANEL_GRIP, -80f)
        assertEquals(PanelDrop.Shown(400), panelDrops.single())
        dragGrip(TAG_PANEL_GRIP, 320f)
        assertEquals(PanelDrop.Hidden, panelDrops.last())
        rule.onNodeWithTag(TAG_PANEL_PULL).assertDoesNotExist()
    }

    @Test
    @Config(qualifiers = "w891dp-h411dp-land")
    fun aHiddenPanelsGripShowsItOnATapOrAPull() {
        showPlaceholders(panelVisible = false)
        rule.onNodeWithTag(TAG_PANEL_GRIP).assertDoesNotExist()
        rule.onNodeWithTag(TAG_PANEL_PULL).performClick()
        rule.waitForIdle()
        assertEquals(1, panelShows)
        dragGrip(TAG_PANEL_PULL, -300f)
        assertEquals(PanelDrop.Shown(300), panelDrops.single(), "the width the finger pulled out")
    }

    @Test
    fun aSwitchOfLayoutKeepsTheScreensState() {
        val wide = mutableStateOf(false)
        rule.setContent {
            DopeTheme(ThemeChoice()) {
                val calendar = remember {
                    movableContentOf {
                        var taps by remember { mutableIntStateOf(0) }
                        Box(Modifier.fillMaxSize().semantics { contentDescription = "taps $taps" }) {
                            TapTarget { taps++ }
                        }
                    }
                }
                Layout(calendar, { Text("tasks pane") }, wide = wide.value)
            }
        }
        repeat(3) { rule.onNodeWithContentDescription("increment").performClick() }
        rule.waitForIdle()
        rule.onNodeWithContentDescription("taps 3").assertExists()
        wide.value = true // a rotation
        rule.waitForIdle()
        rule.onNodeWithText("tasks pane").assertExists()
        rule.onNodeWithContentDescription("taps 3").assertExists()
        wide.value = false
        rule.waitForIdle()
        rule.onNodeWithContentDescription("taps 3").assertExists()
    }

    // ---- A task carried between the real screens ------------------------------------------------------------------

    private val monday: LocalDate = CalendarPreviewData.TODAY
    private val zone = CalendarPreviewData.ZONE
    private val calendarCalls = CalendarCalls()
    private val tasksCalls = TasksCalls()

    /** The preview week plus an undated "Buy milk" in the Inbox. */
    private fun planner(): MutableState<PlannerSnapshot> {
        val base = CalendarPreviewData.snapshot()
        val r = base.reader as MapPlannerReader
        val milk = Task(
            id = "milk",
            list_id = "list-inbox",
            title = "Buy milk",
            sort_key = "a",
            status = TaskStatus.TASK_STATUS_TODO
        )
        val reader = MapPlannerReader(lists = r.lists, tasks = r.tasks + ("milk" to milk), settings = r.settings)
        return mutableStateOf(PlannerSnapshot(reader, base.prefs, base.zone, base.locale, base.now))
    }

    /** Both real screens in the layout; the calendar's grid starts at [topMinute] (Lunch, 12:30, is on screen). */
    private fun showScreens(topMinute: Int = 12 * 60) {
        val planner = planner()
        val initial = CalendarState.initial()
        val state = CalendarState(initial.view.copy(view = CalendarViewKind.DAY), monday, topMinute)
        rule.setContent {
            DopeTheme(ThemeChoice()) {
                CompositionLocalProvider(LocalPlanner provides planner) {
                    val wide = isWide(windowWidthDp())
                    Layout(
                        { CalendarScreen(planner, state, calendarCalls, compact = !wide, zones = zones) },
                        { TasksScreen(planner, TasksState(), tasksCalls, zones = zones) }
                    )
                }
            }
        }
        rule.waitForIdle()
        // The frames are this test's: an edge loop runs while a finger rests in a band (it would never be idle).
        rule.mainClock.autoAdvance = false
    }

    private fun centreOf(text: String): Offset =
        rule.onNode(hasText(text) and hasAnyAncestor(hasScrollAction())).fetchSemanticsNode().boundsInRoot.center

    private fun cardCentre(description: String): Offset =
        rule.onNodeWithContentDescription(description, substring = true).fetchSemanticsNode().boundsInRoot.center

    private fun press(at: Offset, ms: Long) {
        rule.onRoot().performTouchInput { down(at) }
        rule.mainClock.advanceTimeBy(ms)
    }

    /** The finger to [to] in ten steps a frame apart. */
    private fun glide(to: Offset) {
        var from = to
        rule.onRoot().performTouchInput { from = currentPosition() ?: to }
        for (i in 1..10) {
            val p = from + (to - from) * (i / 10f)
            rule.onRoot().performTouchInput { moveTo(p) }
            rule.mainClock.advanceTimeBy(16)
        }
    }

    private fun release() {
        rule.onRoot().performTouchInput { up() }
        rule.mainClock.advanceTimeBy(100)
    }

    private val density: Float get() = rule.density.density

    @Test
    @Config(qualifiers = "w411dp-h891dp")
    fun onANarrowWindowARowRestingOnTheCalendarTabOpensItAndDropsOnASlot() {
        tab.value = Tab.Tasks
        showScreens()
        press(centreOf("Buy milk"), 600)
        glide(rule.onNodeWithContentDescription("Calendar").fetchSemanticsNode().boundsInRoot.center)
        assertEquals(Tab.Tasks, tab.value, "not before the rest")
        rule.mainClock.advanceTimeBy(TAB_HOVER_MS + 100)
        assertEquals(Tab.Calendar, tab.value, "the tab opened under the lifted row")
        rule.onNodeWithTag(TAG_TASKS).assertExists() // its gesture owns the pointer: it stays until the release
        // Lunch is 12:30–13:30 at 1 dp a minute: its middle plus 65 minutes is in the 14:00 slot
        // (a pass through the bottom band may scroll the grid a few minutes on: still that slot).
        glide(cardCentre("Lunch with Ana, ") + Offset(0f, 65 * density))
        release()
        assertDroppedTimedOnMonday()
        assertTrue(tasksCalls.calls.isEmpty(), "${tasksCalls.calls}")
        assertEquals(Tab.Calendar, tab.value)
        rule.onNodeWithTag(TAG_TASKS).assertDoesNotExist()
    }

    @Test
    @Config(qualifiers = "w411dp-h891dp")
    fun aRowRestingOnTheGearOpensNothing() {
        tab.value = Tab.Tasks
        showScreens()
        press(centreOf("Buy milk"), 600)
        glide(rule.onNodeWithContentDescription("Settings").fetchSemanticsNode().boundsInRoot.center)
        rule.mainClock.advanceTimeBy(TAB_HOVER_MS + 100)
        assertEquals(Tab.Tasks, tab.value)
        assertEquals(0, settingsOpened)
        release()
        assertEquals(0, settingsOpened)
        assertEquals(Tab.Tasks, tab.value)
    }

    @Test
    @Config(qualifiers = "w891dp-h411dp-land")
    fun onAWideWindowARowOfThePanelDropsOnTheCalendar() {
        showScreens()
        press(centreOf("Buy milk"), 600)
        glide(cardCentre("Lunch with Ana, ") + Offset(0f, 65 * density))
        release()
        assertDroppedTimedOnMonday()
        assertTrue(tasksCalls.calls.isEmpty(), "${tasksCalls.calls}")
    }

    @Test
    @Config(qualifiers = "w891dp-h411dp-land")
    fun onAWideWindowACardDroppedOnTheInboxRowLosesItsDateThere() {
        showScreens()
        press(cardCentre("Lunch with Ana, "), 700)
        glide(
            rule.onNode(hasText("Inbox") and hasAnyAncestor(hasScrollAction())).fetchSemanticsNode().boundsInRoot.center
        )
        release()
        assertEquals(1, tasksCalls.calls.size, "${tasksCalls.calls}")
        assertTrue(
            tasksCalls.calls.single().startsWith("unscheduleTo:lunch:Move(listId=list-inbox"),
            tasksCalls.calls.single()
        )
        assertTrue(calendarCalls.calls.isEmpty(), "${calendarCalls.calls}")
    }

    @Test
    @Config(qualifiers = "w891dp-h411dp-land")
    fun onAWideWindowARepeatingCardIsRefusedByThePanel() {
        showScreens(topMinute = 8 * 60 + 30)
        press(cardCentre("Stand-up, Mon"), 700)
        glide(
            rule.onNode(hasText("Inbox") and hasAnyAncestor(hasScrollAction())).fetchSemanticsNode().boundsInRoot.center
        )
        release()
        assertTrue(tasksCalls.calls.isEmpty(), "unscheduling a series would delete its rule: ${tasksCalls.calls}")
        assertTrue(calendarCalls.calls.isEmpty(), "${calendarCalls.calls}")
    }

    // ---- A task placed by a tap (a row's left swipe: landscape spec §5.1) ------------------------------------------

    private fun milk() = DragTask("milk", null, "Buy milk", repeating = false, from = DragSurface.TASKS)

    @Test
    @Config(qualifiers = "w411dp-h891dp")
    fun onANarrowWindowTheWaitingTaskSaysSoAndATapOnASlotSchedulesItOnce() {
        showScreens()
        rule.mainClock.autoAdvance = true
        zones.startPlacing(milk())
        rule.waitForIdle()
        rule.onNodeWithTag(TAG_PLACING).assertExists()
        rule.onNodeWithText("Buy milk", substring = true).assertExists()
        rule.onRoot().performTouchInput { click(cardCentre("Lunch with Ana, ") + Offset(0f, 65 * density)) }
        rule.waitForIdle()
        assertDroppedTimedOnMonday()
        rule.onNodeWithTag(TAG_PLACING).assertDoesNotExist()
        assertEquals(null, zones.placing)
    }

    @Test
    @Config(qualifiers = "w891dp-h411dp-land")
    fun onAWideWindowCancelEndsThePlacementAndATapAfterItIsTheCalendarsOwn() {
        showScreens()
        rule.mainClock.autoAdvance = true
        zones.startPlacing(milk())
        rule.waitForIdle()
        rule.onNodeWithText("Cancel").performClick()
        rule.waitForIdle()
        assertEquals(null, zones.placing)
        rule.onNodeWithTag(TAG_PLACING).assertDoesNotExist()
        rule.onRoot().performTouchInput { click(cardCentre("Lunch with Ana, ") + Offset(0f, 65 * density)) }
        rule.waitForIdle()
        assertTrue(calendarCalls.calls.isEmpty(), "a tap on an empty slot creates nothing: ${calendarCalls.calls}")
    }

    /** One call: the row's task timed on Monday on the 15-minute grid, the default duration (an hour) long. */
    private fun assertDroppedTimedOnMonday() {
        val call = calendarCalls.drops.single()
        assertEquals("milk", call.first)
        val s = call.second as Schedule.Timed
        assertEquals(60L, java.time.Duration.between(s.startAt, s.endAt).toMinutes())
        assertEquals(monday, s.startAt.atZone(zone).toLocalDate())
        assertEquals(0, s.startAt.atZone(zone).minute % 15)
        assertEquals(zone.id, s.tz)
        assertEquals(1, calendarCalls.calls.size, "${calendarCalls.calls}")
    }

    private class CalendarCalls : CalendarActions {
        val calls = mutableListOf<String>()
        val drops = mutableListOf<Pair<String, Schedule>>()

        override fun openTask(taskId: String, occurrenceDate: LocalDate?) = Unit

        override fun toggleDone(taskId: String, occurrenceDate: LocalDate?) {
            calls += "toggle:$taskId"
        }

        override fun reschedule(taskId: String, occurrenceDate: LocalDate?, schedule: Schedule) {
            calls += "reschedule:$taskId:$schedule"
            drops += taskId to schedule
        }

        override fun headerMove(
            taskId: String,
            occurrenceDate: LocalDate?,
            schedule: Schedule?,
            headerSortKey: String?,
            place: HeaderPlace
        ) {
            calls += "headerMove:$taskId:$schedule"
        }

        override fun createDraft(draft: DraftSchedule) {
            calls += "draft"
        }

        override fun showSearch() = Unit

        override fun persistState(state: CalendarState) = Unit
    }

    private class TasksCalls : TasksActions by NoTasksActions {
        val calls = mutableListOf<String>()

        override fun move(taskId: String, listId: String, parentId: String?, index: Int) {
            calls += "move:$taskId"
        }

        override fun setPriority(taskId: String, priority: Int) {
            calls += "setPriority:$taskId"
        }

        override fun unscheduleTo(taskId: String, to: TaskDropTo) {
            calls += "unscheduleTo:$taskId:$to"
        }
    }
}

/** A button the movable-content test taps ("increment"). */
@Composable
private fun TapTarget(onTap: () -> Unit) {
    com.todopia.ui.IconButton(com.todopia.ui.icons.DopeIcons.Plus, "increment", onClick = onTap)
}
