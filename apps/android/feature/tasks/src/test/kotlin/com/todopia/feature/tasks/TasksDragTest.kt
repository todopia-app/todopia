package com.todopia.feature.tasks

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsNode
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.SemanticsNodeInteraction
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasScrollAction
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollToNode
import androidx.compose.ui.test.performSemanticsAction
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.swipeUp
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.todopia.appmands.ListCommands
import com.todopia.appmands.ListMove
import com.todopia.appmands.Subject
import com.todopia.appmands.TaskCloseCommands
import com.todopia.appmands.TaskCreate
import com.todopia.appmands.TaskEditCommands
import com.todopia.appmands.TaskMove
import com.todopia.appmands.TaskPlaceCommands
import com.todopia.model.list.liveLists
import com.todopia.model.placement.siblingsOf
import com.todopia.ui.theme.DopeTheme
import com.todopia.ui.theme.ThemeChoice
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull
import kotlin.test.assertTrue
import org.junit.Rule
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import todopia.sync.v1.List as PbList
import todopia.sync.v1.ListKind
import todopia.sync.v1.ScheduleKind
import todopia.sync.v1.Task
import todopia.sync.v1.TaskStatus

/**
 * The long-press drag on a list taller than the screen (the owner's case: a scrolled list, nested lists, a parent task
 * with its subtasks shown): which row a long press lifts, and where a drop puts it, through the real commands
 * (`task.move`, `list.move`) run on a store as the app runs them, one per drop.
 */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = "w360dp-h640dp-xxhdpi")
class TasksDragTest {
    @get:Rule
    val rule = createComposeRule()

    private val recorded = RecordingActions()

    /** The app's mapping of a drop to one command, on [store]; every call is recorded as well. */
    private class RunningActions(private val store: ScreenStore, private val rec: RecordingActions) :
        TasksActions by rec {
        override fun move(taskId: String, listId: String, parentId: String?, index: Int) {
            rec.move(taskId, listId, parentId, index)
            store.runner.run(TaskPlaceCommands.move, TaskMove(taskId, listId, parentId, index))
        }

        override fun moveList(listId: String, parentId: String?, index: Int) {
            rec.moveList(listId, parentId, index)
            store.runner.run(ListCommands.move, ListMove(listId, parentId, index))
        }
    }

    private fun list(id: String, name: String, sort: String, parent: String = "") = PbList(
        id = id,
        name = name,
        sort_key = sort,
        color = "blue",
        parent_id = parent,
        kind = ListKind.LIST_KIND_CUSTOM
    )

    private fun task(id: String, list: String, title: String, sort: String, parent: String = "") = Task(
        id = id,
        list_id = list,
        title = title,
        sort_key = sort,
        parent_task_id = parent,
        status = TaskStatus.TASK_STATUS_TODO
    )

    private fun Task.scheduled() = copy(
        schedule_kind = ScheduleKind.SCHEDULE_KIND_ALL_DAY,
        start_date = "2026-11-23",
        end_date = "2026-11-23"
    )

    private fun Task.done() = copy(status = TaskStatus.TASK_STATUS_DONE, completed_at = SCREEN_NOW)

    /**
     * The Inbox with twelve tasks; Work (a done task, a scheduled one, "Когда нибудь" with three subtasks) holding
     * Roadmap; Home; Someday. About three screens of rows.
     */
    private fun seed(hideScheduled: Boolean = true) = ScreenStore(
        lists = listOf(
            list("work", "Work", "a1"),
            list("roadmap", "Roadmap", "a0", parent = "work"),
            list("home", "Home", "a2"),
            list("someday", "Someday", "a3")
        ),
        tasks = buildList {
            for (i in 1..12) add(task("i$i", "inbox", "Inbox %02d".format(i), "a%02d".format(i)))
            add(task("w1", "work", "Work 1", "a1"))
            add(task("w2", "work", "Work 2", "a2"))
            add(task("w3", "work", "Work 3 done", "a3").done())
            add(task("w4", "work", "Work 4 dated", "a4").scheduled())
            add(task("later", "work", "Когда нибудь", "a5"))
            for (k in 1..3) add(task("later$k", "work", "Later $k", "a$k", parent = "later"))
            add(task("w6", "work", "Work 6", "a6"))
            add(task("w7", "work", "Work 7", "a7"))
            for (i in 1..4) add(task("r$i", "roadmap", "Road $i", "a$i"))
            for (i in 1..6) add(task("h$i", "home", "Home $i", "a$i"))
            for (i in 1..3) add(task("z$i", "someday", "Someday $i", "a$i"))
        },
        hideScheduled = hideScheduled
    )

    private fun show(store: ScreenStore, state: TasksState = TasksState()) {
        val actions = RunningActions(store, recorded)
        rule.setContent {
            DopeTheme(ThemeChoice()) { Box(Modifier.fillMaxSize()) { TasksScreen(store.state, state, actions) } }
        }
    }

    private val root: SemanticsNodeInteraction get() = rule.onRoot()

    private val scroller: SemanticsNodeInteraction get() = rule.onNode(hasScrollAction())

    private fun scrollBy(px: Float) {
        scroller.performSemanticsAction(SemanticsActions.ScrollBy) { it(0f, px) }
        rule.waitForIdle()
    }

    /** Scrolls the row showing [text] to the middle of the screen (out of the edge bands). */
    private fun centre(text: String) {
        scroller.performScrollToNode(hasText(text))
        rule.waitForIdle()
        scrollBy(row(text).center.y - scroller.fetchSemanticsNode().boundsInRoot.center.y)
    }

    private val inList = SemanticsMatcher.keyIsDefined(SemanticsProperties.Text) and hasAnyAncestor(hasScrollAction())

    private fun textOf(n: SemanticsNode) = n.config[SemanticsProperties.Text].joinToString { it.text }

    /** The bounds of the row showing [text]. */
    private fun row(text: String): Rect =
        rule.onNode(hasText(text) and hasAnyAncestor(hasScrollAction())).fetchSemanticsNode().boundsInRoot

    private fun onScreen(text: String): Boolean {
        val viewport = scroller.fetchSemanticsNode().boundsInRoot
        return rule.onAllNodes(hasText(text) and hasAnyAncestor(hasScrollAction())).fetchSemanticsNodes()
            .any { it.boundsInRoot.top >= viewport.top && it.boundsInRoot.bottom <= viewport.bottom }
    }

    /** The task rows shown whole on screen, top to bottom, as (title, bounds). */
    private fun visibleTasks(): List<Pair<String, Rect>> {
        val viewport = scroller.fetchSemanticsNode().boundsInRoot
        return rule.onAllNodes(inList).fetchSemanticsNodes()
            .map { textOf(it) to it.boundsInRoot }
            .filter { (t, b) -> t.matches(TASK_TITLE) && b.top >= viewport.top && b.bottom <= viewport.bottom }
            .sortedBy { it.second.top }
    }

    /** The lifted row's ghost's title, null while nothing is lifted. */
    private fun ghost(): String? = rule.onAllNodes(
        SemanticsMatcher.keyIsDefined(SemanticsProperties.Text) and hasAnyAncestor(hasTestTag(DRAG_GHOST)),
        useUnmergedTree = true
    ).fetchSemanticsNodes().firstOrNull()?.let(::textOf)

    private fun press(at: Offset) {
        root.performTouchInput { down(at) }
        rule.mainClock.advanceTimeBy(LONG_PRESS_MS)
    }

    /** The finger's path to [to] in small steps a frame apart, as a hand moves. */
    private fun moveTo(to: Offset) {
        var from = to
        root.performTouchInput { from = currentPosition() ?: to }
        for (i in 1..STEPS) {
            val p = from + (to - from) * (i / STEPS.toFloat())
            root.performTouchInput { moveTo(p) }
            rule.mainClock.advanceTimeBy(FRAME_MS)
        }
    }

    private fun release() {
        root.performTouchInput { up() }
        rule.waitForIdle()
    }

    private fun drag(from: Offset, to: Offset) {
        press(from)
        moveTo(to)
        release()
    }

    private fun Rect.topQuarter() = Offset(center.x, top + height / 8f)

    private fun Rect.bottomQuarter() = Offset(center.x, bottom - height / 8f)

    /** The open, undated sibling ids under [parent] of [listId], in order. */
    private fun ScreenStore.shownOrder(listId: String, parent: String? = null): List<String> =
        siblingsOf(snapshot().reader, listId, parent)
            .filter { it.status == TaskStatus.TASK_STATUS_TODO && it.start_date.isEmpty() }
            .map { it.id }

    private fun ScreenStore.listOrder(parent: String? = null): List<String> =
        liveLists(snapshot().reader, parent).map { it.id }

    // Which row a long press lifts.

    @Test
    fun aLongPressOnAScrolledListLiftsThePressedParentTask() {
        show(seed())
        centre("Когда нибудь") // the Inbox is above the screen
        assertTrue(!onScreen("Inbox 01"))
        press(row("Когда нибудь").center)
        assertEquals("Когда нибудь", ghost())
        release()
        assertTrue(recorded.calls.isEmpty(), "released where it was: ${recorded.calls}")
    }

    @Test
    fun aLongPressAfterTheRowsChangedLiftsThePressedRow() {
        val store = seed()
        show(store)
        // The rows change after the screen's first frame: a list collapses, a task is added.
        rule.onNode(hasText("Inbox") and hasClickAction()).performClick()
        rule.waitForIdle()
        assertTrue(!onScreen("Inbox 01"))
        store.runner.run(TaskEditCommands.create, TaskCreate(title = "Fresh", listId = "work"))
        rule.waitForIdle()
        centre("Когда нибудь")
        press(row("Когда нибудь").center)
        assertEquals("Когда нибудь", ghost())
        moveTo(row("Work 7").bottomQuarter())
        release()
        assertEquals(listOf("move:later:work:null:4"), recorded.calls)
        centre("Fresh")
        press(row("Fresh").center)
        assertEquals("Fresh", ghost())
        release()
    }

    @Test
    fun theRowALongPressStopsAFlingOnIsTheRowLifted() {
        show(seed())
        rule.mainClock.autoAdvance = false
        for (round in 0 until 3) {
            root.performTouchInput { swipeUp(startY = bottom - 100f, endY = bottom - 700f, durationMillis = 120L) }
            rule.mainClock.advanceTimeBy(FRAME_MS * 2) // still flinging
            val (title, bounds) = visibleTasks().let { it[it.size / 2] }
            press(bounds.center)
            assertEquals(title, ghost(), "round $round")
            root.performTouchInput { up() }
            rule.mainClock.advanceTimeBy(500)
        }
        assertTrue(recorded.calls.isEmpty(), recorded.calls.toString())
    }

    @Test
    fun aFingerThatCreepsBeforeTheLiftLiftsTheRowItRestsOn() {
        show(seed())
        rule.mainClock.autoAdvance = false
        // A list stopped from a fling follows the finger at once, without the touch slop: the row moves with it.
        root.performTouchInput { swipeUp(startY = bottom - 100f, endY = bottom - 700f, durationMillis = 120L) }
        rule.mainClock.advanceTimeBy(FRAME_MS * 2)
        val (title, bounds) = visibleTasks().let { it[it.size / 2] }
        root.performTouchInput { down(Offset(bounds.center.x, bounds.top + 4f)) } // just inside the row's top
        rule.mainClock.advanceTimeBy(FRAME_MS)
        for (i in 1..4) {
            root.performTouchInput { moveBy(Offset(0f, 4f)) } // 16 px down in all, within the touch slop
            rule.mainClock.advanceTimeBy(FRAME_MS)
        }
        rule.mainClock.advanceTimeBy(LONG_PRESS_MS)
        assertEquals(title, ghost())
        root.performTouchInput { up() }
        rule.mainClock.advanceTimeBy(500)
    }

    @Test
    fun aRowHeldStillInTheBottomEdgeBandStaysWhereItWas() {
        show(seed())
        scrollBy(600f)
        val (title, bounds) = visibleTasks().last() // the lowest whole row: in the bottom edge band
        press(bounds.center)
        assertEquals(title, ghost())
        rule.mainClock.advanceTimeBy(1_000)
        assertEquals(bounds.top, row(title).top, "the list did not scroll under the resting finger")
        release()
        assertTrue(recorded.calls.isEmpty(), recorded.calls.toString())
    }

    @Test
    fun aRowHeldStillInTheTopEdgeBandStaysWhereItWas() {
        show(seed())
        scrollBy(600f)
        val (title, bounds) = visibleTasks().first()
        press(bounds.center)
        assertEquals(title, ghost())
        rule.mainClock.advanceTimeBy(1_000)
        assertEquals(bounds.top, row(title).top)
        release()
        assertTrue(recorded.calls.isEmpty(), recorded.calls.toString())
    }

    // Where a drop puts it.

    @Test
    fun aTaskDroppedDownOnARowsTopLandsRightBeforeIt() {
        val store = seed()
        show(store)
        centre("Когда нибудь")
        drag(row("Work 1").center, row("Work 6").topQuarter())
        assertEquals(listOf("move:w1:work:null:2"), recorded.calls)
        assertEquals(listOf("w2", "later", "w1", "w6", "w7"), store.shownOrder("work"))
    }

    @Test
    fun aTaskDroppedUpOnARowsBottomLandsRightAfterIt() {
        val store = seed()
        show(store)
        centre("Home 3")
        drag(row("Home 5").center, row("Home 2").bottomQuarter())
        assertEquals(listOf("move:h5:home:null:2"), recorded.calls)
        assertEquals(listOf("h1", "h2", "h5", "h3", "h4", "h6"), store.shownOrder("home"))
    }

    @Test
    fun aTaskDroppedOnANestedListGoesToItsEnd() {
        val store = seed()
        show(store)
        centre("Road 4")
        drag(row("Home 1").center, row("Roadmap").center)
        assertEquals(listOf("move:h1:roadmap:null:4"), recorded.calls)
        assertEquals(listOf("r1", "r2", "r3", "r4", "h1"), store.shownOrder("roadmap"))
    }

    @Test
    fun aTaskDroppedOnATasksMiddleBecomesItsLastSubtask() {
        val store = seed()
        show(store)
        centre("Later 2")
        drag(row("Work 7").center, row("Когда нибудь").center)
        assertEquals(listOf("move:w7:work:later:3"), recorded.calls)
        assertEquals(listOf("later1", "later2", "later3", "w7"), store.shownOrder("work", "later"))
    }

    @Test
    fun aParentTaskMovesToANestedListWithItsSubtasks() {
        val store = seed()
        show(store)
        centre("Later 3")
        press(row("Когда нибудь").center)
        assertEquals("Когда нибудь", ghost())
        moveTo(row("Roadmap").center)
        release()
        assertEquals(1, recorded.calls.size, recorded.calls.toString())
        assertTrue(recorded.calls.single().startsWith("move:later:roadmap:null:"), recorded.calls.toString())
        val tasks = store.snapshot().reader.tasks
        assertEquals("roadmap", tasks.getValue("later").list_id)
        for (k in 1..3) assertEquals("roadmap", tasks.getValue("later$k").list_id)
        assertEquals("later", tasks.getValue("later1").parent_task_id)
    }

    @Test
    fun aDropCountsTheScheduledRowsWhenTheyAreShown() {
        val store = seed(hideScheduled = false)
        show(store, TasksState(hideScheduled = false))
        centre("Когда нибудь")
        assertTrue(onScreen("Work 4 dated"))
        drag(row("Work 1").center, row("Work 6").topQuarter())
        assertEquals(listOf("move:w1:work:null:3"), recorded.calls)
        val order = siblingsOf(store.snapshot().reader, "work", null)
            .filter { it.status == TaskStatus.TASK_STATUS_TODO }
            .map { it.id }
        assertEquals(listOf("w2", "w4", "later", "w1", "w6", "w7"), order)
    }

    @Test
    fun aListDroppedOnAListsTopLandsRightBeforeIt() {
        val store = seed()
        show(store)
        centre("Home 2")
        drag(row("Someday").center, row("Home").topQuarter())
        assertEquals(listOf("moveList:someday:null:1"), recorded.calls)
        assertEquals(listOf("work", "someday", "home"), store.listOrder())
    }

    @Test
    fun aListDroppedDownPastAnotherListLandsAfterIt() {
        val store = seed()
        show(store)
        centre("Home 6")
        drag(row("Home").center, row("Someday").bottomQuarter())
        assertEquals(listOf("moveList:home:null:2"), recorded.calls)
        assertEquals(listOf("work", "someday", "home"), store.listOrder())
    }

    @Test
    fun aListDroppedOnANestedListsMiddleNestsInIt() {
        val store = seed()
        show(store)
        centre("Road 4")
        drag(row("Home").center, row("Roadmap").center)
        assertEquals(listOf("moveList:home:roadmap:0"), recorded.calls)
        assertEquals(listOf("home"), store.listOrder("roadmap"))
    }

    @Test
    fun aDragIntoTheBottomEdgeScrollsAndDropsWhereTheFingerEnds() {
        val store = seed()
        show(store)
        rule.mainClock.autoAdvance = false // the frames of the auto-scroll are counted here
        val from = row("Inbox 02").center
        press(from)
        val viewport = scroller.fetchSemanticsNode().boundsInRoot
        moveTo(Offset(from.x, viewport.bottom - 8f))
        var frames = 0
        while (!onScreen("Home 6") && frames < 600) {
            rule.mainClock.advanceTimeBy(FRAME_MS)
            frames++
        }
        assertTrue(frames in 2 until 600, "the list scrolled over frames, not at once: $frames")
        moveTo(viewport.center) // out of the band: the scroll stops
        assertTrue(!onScreen("Inbox 01"), "the list scrolled")
        val band = viewport.height / 4f
        val (title, target) = visibleTasks().first { (t, b) ->
            t.startsWith("Home ") && b.top > viewport.top + band && b.bottom < viewport.bottom - band
        }
        val n = title.removePrefix("Home ").toInt()
        moveTo(target.topQuarter())
        release()
        assertEquals(listOf("move:i2:home:null:${n - 1}"), recorded.calls)
        val order = (1..6).map { "h$it" }.toMutableList().apply { add(n - 1, "i2") }
        assertEquals(order, store.shownOrder("home"))
    }

    @Test
    fun rowsThatChangeUnderADragKeepTheDropOnTheRowUnderTheFinger() {
        val store = seed()
        show(store)
        centre("Home 3")
        press(row("Home 5").center)
        // Another source adds a task above while the row is lifted: the rows below it shift by one.
        store.runner.run(TaskEditCommands.create, TaskCreate(title = "Fresh", listId = "work"))
        rule.mainClock.advanceTimeBy(FRAME_MS * 3)
        assertEquals("Home 5", ghost())
        moveTo(row("Home 2").topQuarter())
        release()
        assertEquals(listOf("move:h5:home:null:1"), recorded.calls)
        assertEquals(listOf("h1", "h5", "h2", "h3", "h4", "h6"), store.shownOrder("home"))
    }

    @Test
    fun aDraggedTaskTrashedElsewhereEndsTheDragWithoutADrop() {
        val store = seed()
        show(store)
        centre("Home 3")
        press(row("Home 5").center)
        assertEquals("Home 5", ghost())
        assertTrue(store.runner.run(TaskCloseCommands.delete, Subject("h5")))
        assertTrue(store.snapshot().reader.tasks.getValue("h5").deleted_at != null)
        rule.mainClock.advanceTimeBy(FRAME_MS * 3)
        moveTo(row("Home 2").topQuarter())
        assertNull(ghost())
        release()
        assertTrue(recorded.calls.isEmpty(), recorded.calls.toString())
    }

    private companion object {
        val TASK_TITLE = Regex("(Inbox|Work|Road|Home|Someday|Later) .*|Когда нибудь")
        const val LONG_PRESS_MS = 1_000L
        const val FRAME_MS = 16L
        const val STEPS = 8
    }
}
