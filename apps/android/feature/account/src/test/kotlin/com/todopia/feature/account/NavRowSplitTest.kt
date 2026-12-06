package com.todopia.feature.account

import kotlin.test.Test
import kotlin.test.assertEquals

/**
 * How a hub row shares its width between the label and the value (2026-12-02 review: at a large font a long label took
 * the whole row and pushed the value and the chevron out).
 */
class NavRowSplitTest {
    @Test
    fun aLongLabelAndALongValueShareTheRow() {
        assertEquals(150 to 150, navRowSplit(300, label = 400, value = 400))
    }

    @Test
    fun aShortLabelLeavesTheRestToTheValue() {
        assertEquals(80 to 220, navRowSplit(300, label = 80, value = 400))
    }

    @Test
    fun aShortValueLeavesTheRestToTheLabel() {
        assertEquals(240 to 60, navRowSplit(300, label = 400, value = 60))
    }

    @Test
    fun withoutAValueTheLabelHasTheRow() {
        assertEquals(300 to 0, navRowSplit(300, label = 400, value = 0))
        assertEquals(120 to 0, navRowSplit(300, label = 120, value = 0))
    }
}
