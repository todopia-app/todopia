package com.todopia.appponents.drag

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.unit.dp
import androidx.test.ext.junit.runners.AndroidJUnit4
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull
import kotlin.test.assertSame
import org.junit.Rule
import org.junit.runner.RunWith

/** The cross-drag seam (landscape spec §4): which zone a point hits, and what a source's drag tells it. */
@RunWith(AndroidJUnit4::class)
class DropZonesTest {
    @get:Rule
    val rule = createComposeRule()

    private class Zone(private val takes: Boolean = true, private val draws: Boolean = true) : DropZone() {
        val calls = mutableListOf<String>()

        override fun accepts(item: DragTask): Boolean = takes

        override fun over(item: DragTask, local: Offset): Boolean {
            calls += "over:${local.x.toInt()}"
            return draws
        }

        override fun leave() {
            calls += "leave"
        }

        override fun drop(item: DragTask, local: Offset) {
            calls += "drop:${local.x.toInt()}"
        }
    }

    private val zones = DropZones()
    private val item = DragTask("t", null, "T", repeating = false, from = DragSurface.TASKS)

    /** [source] 100 dp wide, [target] 100 dp beside it. */
    private fun show(source: Zone, target: Zone) {
        rule.setContent {
            Row {
                Box(Modifier.width(100.dp).fillMaxHeight().dropZone(zones, source))
                Box(Modifier.size(100.dp).dropZone(zones, target))
            }
        }
        rule.waitForIdle()
    }

    private val dp: Float get() = rule.density.density

    @Test
    fun aMoveOverAnotherZoneAsksItAndTheReleaseDropsThere() {
        val source = Zone()
        val target = Zone()
        show(source, target)
        val drag = CrossDrag(zones, source)
        // The source's own zone is never hit.
        assertNull(drag.move(item, Offset(50 * dp, 10 * dp)))
        assertEquals(true, drag.move(item, Offset(130 * dp, 10 * dp)))
        assertSame(target, drag.over)
        assertEquals(item, zones.session)
        assertEquals(true, drag.drop(item, Offset(140 * dp, 10 * dp)))
        // In the target's own coordinates: 30 and 40 dp from its left edge.
        val at30 = (30 * dp).toInt()
        val at40 = (40 * dp).toInt()
        assertEquals(listOf("over:$at30", "over:$at40", "drop:$at40"), target.calls)
        assertNull(zones.session)
        assertEquals(emptyList(), source.calls)
    }

    @Test
    fun leavingAZoneTellsItAndAReleaseElsewhereIsTheSources() {
        val source = Zone()
        val target = Zone()
        show(source, target)
        val drag = CrossDrag(zones, source)
        drag.move(item, Offset(130 * dp, 10 * dp))
        assertNull(drag.move(item, Offset(50 * dp, 10 * dp)))
        assertEquals(false, drag.drop(item, Offset(50 * dp, 10 * dp)))
        assertEquals(listOf("over:${(30 * dp).toInt()}", "leave"), target.calls)
        assertNull(zones.session)
    }

    @Test
    fun aZoneThatDoesNotTakeTheItemIsNotHit() {
        val source = Zone()
        val refusing = Zone(takes = false)
        show(source, refusing)
        val drag = CrossDrag(zones, source)
        assertNull(drag.move(item, Offset(130 * dp, 10 * dp)))
        assertEquals(emptyList(), refusing.calls)
        drag.cancel()
    }

    @Test
    fun aPlacementWaitsUntilItEndsAndANewOneReplacesIt() {
        assertNull(zones.placing)
        zones.startPlacing(item)
        assertSame(item, zones.placing)
        val other = item.copy(taskId = "u")
        zones.startPlacing(other)
        assertSame(other, zones.placing)
        zones.endPlacing()
        assertNull(zones.placing)
        zones.endPlacing() // ending twice is nothing
        assertNull(zones.placing)
    }
}
