package com.todopia.feature.tasks

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.width
import androidx.compose.runtime.mutableStateOf
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasScrollAction
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.unit.dp
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.todopia.appmands.TaskDropTo
import com.todopia.appponents.drag.DragSurface
import com.todopia.appponents.drag.DragTask
import com.todopia.appponents.drag.DropZone
import com.todopia.appponents.drag.DropZones
import com.todopia.appponents.drag.dropZone
import com.todopia.model.sidebar.GroupBy
import com.todopia.ui.theme.DopeTheme
import com.todopia.ui.theme.ThemeChoice
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue
import org.junit.Rule
import org.junit.runner.RunWith
import org.robolectric.annotation.Config

/**
 * The Tasks screen on each side of a cross drag (landscape spec §4): a calendar card dropped on its rows
 * (`unscheduleTo`, a repeating task refused), and a row it lifts carried onto another surface's zone.
 */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = "w360dp-h640dp-xxhdpi")
class TasksCrossDragTest {
    @get:Rule
    val rule = createComposeRule()

    private val actions = RecordingActions()
    private val zones = DropZones()

    /** Another surface's zone (a stand-in for the calendar): records what it is asked. */
    private class FakeZone : DropZone() {
        val calls = mutableListOf<String>()

        override fun over(item: DragTask, local: Offset): Boolean {
            if (calls.lastOrNull() != "over:${item.taskId}") calls += "over:${item.taskId}"
            return true
        }

        override fun leave() {
            calls += "leave"
        }

        override fun drop(item: DragTask, local: Offset) {
            calls += "drop:${item.taskId}"
        }
    }

    private fun show(state: TasksState = TasksState(), fake: FakeZone? = null) {
        val planner = mutableStateOf(TasksPreviewData.snapshot())
        rule.setContent {
            DopeTheme(ThemeChoice()) {
                Row(Modifier.fillMaxSize()) {
                    Box(Modifier.width(260.dp).fillMaxHeight()) { TasksScreen(planner, state, actions, zones = zones) }
                    if (fake != null) Box(Modifier.fillMaxSize().dropZone(zones, fake))
                }
            }
        }
        rule.waitForIdle()
    }

    private fun card(id: String, title: String, repeating: Boolean = false) =
        DragTask(id, null, title, repeating, DragSurface.CALENDAR)

    private fun rowInWindow(text: String): Rect =
        rule.onNode(hasText(text) and hasAnyAncestor(hasScrollAction())).fetchSemanticsNode().boundsInWindow

    private fun rowInRoot(text: String): Rect =
        rule.onNode(hasText(text) and hasAnyAncestor(hasScrollAction())).fetchSemanticsNode().boundsInRoot

    /** The screen's zone under [window] and the point in its coordinates. */
    private fun zoneAt(window: Offset, item: DragTask): Pair<DropZone, Offset> {
        val zone = assertNotNull(zones.zoneAt(window, item, except = null), "no zone at $window")
        return zone to assertNotNull(zone.toLocal(window))
    }

    private fun ghost(): String? = rule.onAllNodes(
        SemanticsMatcher.keyIsDefined(SemanticsProperties.Text) and hasAnyAncestor(hasTestTag(DRAG_GHOST)),
        useUnmergedTree = true
    ).fetchSemanticsNodes().firstOrNull()?.let { n -> n.config[SemanticsProperties.Text].joinToString { it.text } }

    @Test
    fun aCalendarCardDroppedBetweenRowsRemovesItsDateAndPutsItThere() {
        show()
        val item = card("t-standup", "Standup")
        val dentist = rowInWindow("Call the dentist")
        val at = Offset(dentist.center.x, dentist.top + dentist.height / 8f)
        val (zone, local) = zoneAt(at, item)
        assertTrue(zone.over(item, local), "the screen draws the dragged task")
        rule.waitForIdle()
        assertEquals("Standup", ghost())
        zone.drop(item, local)
        rule.waitForIdle()
        assertEquals(listOf("unscheduleTo:t-standup:${TaskDropTo.Move("inbox", null, 1)}"), actions.calls)
        assertNull(ghost())
    }

    @Test
    fun aCalendarCardDroppedOnAPriorityGroupTakesItsPriority() {
        show(TasksState(groupBy = GroupBy.PRIORITY))
        val item = card("t-standup", "Standup")
        val high = rule.onNode(
            hasText("High") and hasAnyAncestor(hasScrollAction())
        ).fetchSemanticsNode().boundsInWindow
        val (zone, local) = zoneAt(high.center, item)
        zone.over(item, local)
        zone.drop(item, local)
        rule.waitForIdle()
        assertEquals(listOf("unscheduleTo:t-standup:${TaskDropTo.Priority(3)}"), actions.calls)
    }

    @Test
    fun aRepeatingTaskIsRefused() {
        show()
        val item = card("t-weekly", "Weekly review", repeating = true)
        val milk = rowInWindow("Buy milk")
        val (zone, local) = zoneAt(milk.center, item)
        zone.over(item, local)
        zone.drop(item, local)
        rule.waitForIdle()
        assertTrue(actions.calls.isEmpty(), "unscheduling a series would delete its rule: ${actions.calls}")
    }

    @Test
    fun aCardThatLeavesTheScreenTakesItsGhostAway() {
        show()
        val item = card("t-standup", "Standup")
        val milk = rowInWindow("Buy milk")
        val (zone, local) = zoneAt(milk.center, item)
        zone.over(item, local)
        rule.waitForIdle()
        assertEquals("Standup", ghost())
        zone.leave()
        rule.waitForIdle()
        assertNull(ghost())
        assertTrue(actions.calls.isEmpty())
    }

    @Test
    fun aLiftedRowCarriedOntoAnotherSurfacesZoneIsDroppedThereAndNotMoved() {
        val fake = FakeZone()
        show(fake = fake)
        val root = rule.onRoot()
        val milk = rowInRoot("Buy milk")
        root.performTouchInput { down(milk.center) }
        rule.mainClock.advanceTimeBy(LONG_PRESS)
        assertEquals("Buy milk", ghost())
        // Across the screen's right edge into the other zone, a frame per step.
        glide(milk.center, Offset(milk.center.x + 200 * rule.density.density, milk.center.y))
        assertEquals(DragSurface.TASKS, zones.session?.from, "the cross drag is under way")
        assertNull(ghost(), "the zone draws the task: the list's ghost hides")
        root.performTouchInput { up() }
        rule.waitForIdle()
        assertEquals(listOf("over:t-milk", "drop:t-milk"), fake.calls)
        assertTrue(actions.calls.isEmpty(), "no move in the list: ${actions.calls}")
        assertNull(zones.session)
        assertNull(zones.dragging, "nothing is carried any more: the bar shows New task again")
    }

    @Test
    fun aRowCarriedOutAndBackDropsInTheListAsBefore() {
        val fake = FakeZone()
        show(fake = fake)
        val root = rule.onRoot()
        val milk = rowInRoot("Buy milk")
        val dentist = rowInRoot("Call the dentist")
        root.performTouchInput { down(milk.center) }
        rule.mainClock.advanceTimeBy(LONG_PRESS)
        val away = Offset(milk.center.x + 200 * rule.density.density, milk.center.y)
        val back = Offset(dentist.center.x, dentist.bottom - dentist.height / 8f)
        glide(milk.center, away)
        glide(away, back)
        root.performTouchInput { up() }
        rule.waitForIdle()
        assertEquals(listOf("over:t-milk", "leave"), fake.calls)
        assertEquals(listOf("move:t-milk:inbox:null:1"), actions.calls)
        assertNull(zones.session)
        assertNull(zones.dragging, "nothing is carried any more: the bar shows New task again")
    }

    @Test
    fun aRowReorderedInTheListLeavesNothingCarried() {
        // 2026-11-25 on the phone: after a reorder the bar's trash stayed in place of New task, which no longer worked.
        show(fake = FakeZone())
        val root = rule.onRoot()
        val milk = rowInRoot("Buy milk")
        val dentist = rowInRoot("Call the dentist")
        root.performTouchInput { down(milk.center) }
        rule.mainClock.advanceTimeBy(LONG_PRESS)
        glide(milk.center, Offset(dentist.center.x, dentist.bottom - dentist.height / 8f))
        assertEquals("t-milk", zones.dragging?.taskId, "the bar shows the trash while the row is carried")
        root.performTouchInput { up() }
        rule.waitForIdle()
        assertEquals(listOf("move:t-milk:inbox:null:1"), actions.calls)
        assertNull(zones.dragging, "nothing is carried any more: the bar shows New task again")
        assertNull(zones.session)
    }

    /** The finger from [from] to [to] in ten steps a frame apart. */
    private fun glide(from: Offset, to: Offset) {
        for (i in 1..10) {
            val p = from + (to - from) * (i / 10f)
            rule.onRoot().performTouchInput { moveTo(p) }
            rule.mainClock.advanceTimeBy(16)
        }
    }

    private companion object {
        const val LONG_PRESS = 600L
    }
}
