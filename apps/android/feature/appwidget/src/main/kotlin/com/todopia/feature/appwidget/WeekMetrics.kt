// No web twin: how many chips fit under a week column, by the widget's height. RemoteViews cannot measure, so the model
// does: the layout's fixed dp (padding, the column header, the gaps) and the text's sp scaled by the user's font scale.
package com.todopia.feature.appwidget

import kotlin.math.ceil

internal object WeekMetrics {
    /** A 4×2 cell's height, assumed while the launcher has not reported one. */
    const val DEFAULT_HEIGHT_DP = 110

    /** The widget's vertical padding on each side, the column header (weekday + date) and the gap between chips (dp). */
    const val PADDING_DP = 6
    const val HEADER_DP = 46
    const val GAP_DP = 2

    /** A chip's vertical padding (dp) and its text's line height as a multiple of its size. */
    const val CHIP_PADDING_DP = 6
    private const val LINE_HEIGHT = 1.2f

    /** The dp a column has for its chips. */
    fun budgetDp(heightDp: Int): Float = (heightDp - 2 * PADDING_DP - HEADER_DP).toFloat()

    private fun lineDp(size: WidgetTextSize, fontScale: Float): Float = ceil(size.chipSp * LINE_HEIGHT * fontScale)

    /** A chip of [lines] text lines, with the gap under it. */
    fun chipDp(lines: Int, size: WidgetTextSize, fontScale: Float): Float =
        lines * lineDp(size, fontScale) + CHIP_PADDING_DP + GAP_DP

    /**
     * How many of the chips (each [lines] tall, in order) are drawn in [budgetDp]: all of them when they fit; else as many
     * as leave a line for the "+N" that says how many are left out.
     */
    fun fit(lines: List<Int>, budgetDp: Float, size: WidgetTextSize, fontScale: Float): Int {
        val heights = lines.map { chipDp(it, size, fontScale) }
        var used = 0f
        var count = 0
        for (h in heights) {
            if (used + h > budgetDp) break
            used += h
            count++
        }
        if (count == lines.size) return count
        val moreDp = lineDp(size, fontScale) + GAP_DP
        while (count > 0 && used + moreDp > budgetDp) {
            count--
            used -= heights[count]
        }
        return count
    }
}
