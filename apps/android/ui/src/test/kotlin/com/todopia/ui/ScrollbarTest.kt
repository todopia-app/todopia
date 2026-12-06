package com.todopia.ui

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue

class ScrollbarTest {
    @Test
    fun aListThatFitsHasNoThumb() {
        assertNull(
            thumbAt(total = 10, first = 0, firstPast = 0f, rowH = 50f, viewportH = 600f, trackH = 600f, minH = 40f)
        )
        assertNull(
            thumbAt(total = 0, first = 0, firstPast = 0f, rowH = 50f, viewportH = 600f, trackH = 600f, minH = 40f)
        )
    }

    @Test
    fun theThumbIsTheShareSeenAndStandsAtTheShareScrolled() {
        // 100 rows of 50 px, 10 seen: a tenth of the track tall.
        val top = assertNotNull(thumbAt(100, 0, 0f, 50f, 500f, 500f, 10f))
        assertEquals(0f, top.top)
        assertEquals(50f, top.height)
        val end = assertNotNull(thumbAt(100, 90, 0f, 50f, 500f, 500f, 10f))
        assertEquals(450f, end.top)
        val middle = assertNotNull(thumbAt(100, 45, 0f, 50f, 500f, 500f, 10f))
        assertEquals(225f, middle.top)
    }

    @Test
    fun aLongListKeepsAThumbAFingerCanHold() {
        // 5 000 rows: the share seen would be a pixel.
        val thumb = assertNotNull(thumbAt(5_000, 2_500, 0f, 50f, 500f, 500f, 40f))
        assertEquals(40f, thumb.height)
        assertTrue(thumb.top in 200f..240f)
    }
}
