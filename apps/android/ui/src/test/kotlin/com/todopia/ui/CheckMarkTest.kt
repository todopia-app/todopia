package com.todopia.ui

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

/** The check's drawing: what share of each stroke is drawn as the check draws in (its polyline, not pixels). */
class CheckMarkTest {
    private val segments = CHECK_POLYLINE.size / 2 - 1

    @Test
    fun theFinishedCheckDrawsBothStrokesWhole() {
        // The short stroke was missing: the drawn length was in the check's units, its strokes' in pixels.
        for (s in 0 until segments) assertEquals(1f, segmentShare(CHECK_POLYLINE, 1f, s), 1e-4f, "stroke $s")
    }

    @Test
    fun theCheckDrawsItsFirstStrokeBeforeItsSecond() {
        for (s in 0 until segments) assertEquals(0f, segmentShare(CHECK_POLYLINE, 0f, s), "stroke $s at the start")
        val first = segmentShare(CHECK_POLYLINE, 0.5f, 0)
        assertTrue(first > 0f && first < 1f, "half way, the first stroke is under way ($first)")
        assertEquals(0f, segmentShare(CHECK_POLYLINE, 0.5f, 1), "half way, the second stroke has not begun")
    }

    @Test
    fun theDrawnLengthGrowsWithTheProgress() {
        var last = -1f
        for (i in 0..20) {
            val p = i / 20f
            val drawn = (0 until segments).sumOf { segmentShare(CHECK_POLYLINE, p, it).toDouble() }.toFloat()
            assertTrue(drawn >= last, "at $p the check drew less than before")
            last = drawn
        }
        assertEquals(segments.toFloat(), last, 1e-4f)
    }
}
