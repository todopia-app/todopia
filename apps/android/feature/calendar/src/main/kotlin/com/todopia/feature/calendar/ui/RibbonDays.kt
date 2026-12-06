package com.todopia.feature.calendar.ui

import androidx.compose.runtime.Composable
import androidx.compose.runtime.key
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.layout.Placeable
import androidx.compose.ui.unit.Constraints
import com.todopia.feature.calendar.CalendarController
import com.todopia.model.view.xOfDay
import kotlin.math.roundToInt

/**
 * One row of the ribbon (the date row, the time grid's columns): a child per day of [from]..[to], keyed by its epoch
 * day, each [colW] px wide and [height] px tall (the row's height when null), placed at its day's x minus the
 * ribbon's offset right of the [gutterW] px gutter, and [offsetY] down. The offsets are read in the placement block
 * only: a scroll re-places, it never recomposes or re-measures. [syncs] makes this row the one that updates the
 * controller's composed window and left day as the offset moves.
 */
@Composable
internal fun RibbonDays(
    controller: CalendarController,
    from: Int,
    to: Int,
    gutterW: Int,
    colW: Int,
    modifier: Modifier = Modifier,
    height: (() -> Int)? = null,
    offsetY: (() -> Int)? = null,
    syncs: Boolean = false,
    content: @Composable (day: Int) -> Unit
) {
    val placeables = remember { ArrayList<Placeable>() }
    Layout(
        content = { for (d in from..to) key(d) { content(d) } },
        modifier = modifier
    ) { measurables, constraints ->
        val h = height?.invoke() ?: constraints.maxHeight
        val child = Constraints.fixed(colW, h.coerceAtLeast(0))
        placeables.clear()
        for (m in measurables) placeables += m.measure(child)
        layout(constraints.maxWidth, constraints.maxHeight) {
            val geo = controller.geometry ?: return@layout
            val s = controller.scrollLeft.doubleValue
            val y = offsetY?.invoke() ?: 0
            for (i in placeables.indices) {
                val x = gutterW + (geo.xOfDay(from + i) - s)
                placeables[i].place(x.roundToInt(), y)
            }
            if (syncs) controller.syncWindow(geo)
        }
    }
}
