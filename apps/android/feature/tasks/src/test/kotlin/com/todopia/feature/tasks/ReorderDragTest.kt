package com.todopia.feature.tasks

import androidx.compose.runtime.Composable
import androidx.compose.runtime.State
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.todopia.model.sidebar.Row
import com.todopia.model.sidebar.TaskRow
import com.todopia.ui.rememberLatest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue
import org.junit.Rule
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class ReorderDragTest {
    @get:Rule
    val rule = createComposeRule()

    private fun task(id: String): Row = TaskRow("t:$id", id, 1, "inbox", false, false, false, false)

    private val rows = listOf(task("a"), task("b"), task("c"))

    private fun hit(top: Float = 0f) = RowHit("t:b", 1, top, 100f)

    @Test
    fun aHitMapsToItsRowByKey() {
        assertEquals(1, rowIndexOf(rows, "t:b", 1))
        // The layout is one composition behind: its index names another row; the key still finds the pressed one.
        assertEquals(1, rowIndexOf(rows, "t:b", 2))
        assertEquals(1, rowIndexOf(rows, "t:b", 7))
        assertEquals(-1, rowIndexOf(rows, "t:gone", 1))
    }

    @Test
    fun theLatestCallbackIsKeptEvenWhenItEqualsTheLastOne() {
        var n by mutableIntStateOf(1)
        var latest: State<() -> Int>? = null
        rule.setContent { latest = holder(n) }
        n = 2
        rule.waitForIdle()
        assertEquals(2, latest!!.value())
    }

    @Composable
    private fun holder(n: Int): State<() -> Int> {
        val captured = List(n) { it }
        fun size(): Int = captured.size
        // A reference to a local function equals the last composition's (same function), whatever it captured.
        return rememberLatest<() -> Int>(::size)
    }

    @Test
    fun anEdgeTheLiftHappenedInDoesNotScrollUntilTheFingerMovesTowardsIt() {
        val drag = DragController()
        val height = 1000f
        drag.lift(DragItem.Task("b", "t:b"), "B", hit(900f), 950f, height, edge = 100f, slop = 10f)
        assertEquals(0f, drag.edgeSpeed(height, 1000f), "resting where it lifted")
        drag.moveTo(945f, height) // back up a little, still in the band
        assertEquals(0f, drag.edgeSpeed(height, 1000f))
        drag.moveTo(965f, height) // further towards the edge than the slop
        assertTrue(drag.edgeSpeed(height, 1000f) > 0f)
    }

    @Test
    fun anEdgeArmsOnceTheFingerLeftItsBand() {
        val drag = DragController()
        val height = 1000f
        drag.lift(DragItem.Task("b", "t:b"), "B", hit(20f), 50f, height, edge = 100f, slop = 10f)
        assertEquals(0f, drag.edgeSpeed(height, 1000f))
        drag.moveTo(300f, height)
        assertEquals(0f, drag.edgeSpeed(height, 1000f), "mid-screen")
        drag.moveTo(50f, height)
        assertTrue(drag.edgeSpeed(height, 1000f) < 0f, "back in the top band: scrolls up")
    }

    @Test
    fun aLiftOutsideTheBandsArmsBoth() {
        val drag = DragController()
        val height = 1000f
        drag.lift(DragItem.Task("b", "t:b"), "B", hit(500f), 550f, height, edge = 100f, slop = 10f)
        drag.moveTo(990f, height)
        assertTrue(drag.edgeSpeed(height, 1000f) > 0f)
        drag.moveTo(10f, height)
        assertTrue(drag.edgeSpeed(height, 1000f) < 0f)
        drag.end()
        assertEquals(0f, drag.edgeSpeed(height, 1000f), "nothing lifted")
    }
}
