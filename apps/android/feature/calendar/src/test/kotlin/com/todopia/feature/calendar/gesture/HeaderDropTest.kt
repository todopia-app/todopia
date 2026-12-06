package com.todopia.feature.calendar.gesture

import com.todopia.model.header.HeaderBar
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue

class HeaderDropTest {
    private val rows = listOf(GroupRow("a", null, 0), GroupRow("b", null, 1), GroupRow("c", null, 2))

    @Test
    fun theDropStandsBelowTheBarsWhoseMiddleIsAboveThePointer() {
        assertNull(afterAt(rows, "x", 0.3f))
        assertEquals("a", afterAt(rows, "x", 0.7f))
        assertEquals("b", afterAt(rows, "x", 1.9f))
        assertEquals("c", afterAt(rows, "x", 5f))
        // The moved bar itself is not a place.
        assertNull(afterAt(rows, "a", 0.7f))
        assertEquals("b", afterAt(rows, "c", 5f))
    }

    @Test
    fun aDropOnItsOwnPlaceWritesNothing() {
        val group = listOf(HeaderBar("a", null), HeaderBar("b", null))
        assertNull(headerKeys(group, "b", after = "a", copy = false))
    }

    @Test
    fun aDropKeysTheUnkeyedBarsAboveIt() {
        val group = listOf(HeaderBar("a", null), HeaderBar("b", null), HeaderBar("c", null))
        val keys = assertNotNull(headerKeys(group, "c", after = "a", copy = false))
        assertEquals(setOf("a"), keys.others.keys)
        assertTrue(keys.others.getValue("a") < keys.key)
    }

    @Test
    fun aDetachedOccurrenceKeysItsCopy() {
        val group = listOf(HeaderBar("a", "a1"))
        val keys = assertNotNull(headerKeys(group, "series", after = null, copy = true))
        assertTrue(keys.key < "a1")
        assertTrue(keys.others.isEmpty())
    }
}
