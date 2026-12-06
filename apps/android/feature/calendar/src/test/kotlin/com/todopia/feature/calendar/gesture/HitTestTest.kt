package com.todopia.feature.calendar.gesture

import com.todopia.feature.calendar.data.BarModel
import com.todopia.feature.calendar.data.CardModel
import com.todopia.feature.calendar.data.ItemState
import com.todopia.feature.calendar.data.TaskLook
import com.todopia.model.view.IDENTITY
import com.todopia.model.view.Night
import com.todopia.model.view.axisOf
import com.todopia.ui.theme.ListHue
import com.todopia.ui.theme.Priority
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull
import kotlin.test.assertTrue

class HitTestTest {
    private val m = Metrics(density = 1f)
    private val colW = 208f // 200 px for cards between the 2 px and 6 px insets
    private val look = TaskLook("T", ListHue.Blue, Priority.None, repeats = false, subtasksDone = 0, subtasksTotal = 0)

    private fun card(key: String, start: Int, end: Int, column: Int = 0, columns: Int = 1) = CardModel(
        key = key, task = key, occ = null, day = 0, startMin = start, endMin = end, column = column, columns = columns,
        state = ItemState(
            done = false,
            wontDo = false,
            virtual = false
        ),
        look = look, start = "", end = null, label = key
    )

    private fun bar(key: String, lane: Int, startCol: Int, span: Int, clippedStart: Boolean = false) = BarModel(
        key = key, task = key, occ = null, from = startCol, to = startCol + span - 1, headerKey = null, lane = lane,
        startCol = startCol, span = span, clippedStart = clippedStart, clippedEnd = false,
        state = ItemState(done = false, wontDo = false, virtual = false), look = look, time = null, label = key
    )

    @Test
    fun cascadedCardsRunToTheRightInsetAndTheLaterColumnIsOnTop() {
        val a = card("a", 600, 690, column = 0, columns = 2)
        val b = card("b", 630, 660, column = 1, columns = 2)
        assertEquals(2f, m.cardLeft(a, colW))
        assertEquals(200f, m.cardWidth(a, colW))
        assertEquals(102f, m.cardLeft(b, colW))
        assertEquals(100f, m.cardWidth(b, colW))
        val cards = listOf(a, b)
        // Above b's start, a's whole width is a; over b, b wins.
        assertEquals(0, m.cardAt(cards, colW, IDENTITY, 1f, 150f, 610f))
        assertEquals(1, m.cardAt(cards, colW, IDENTITY, 1f, 150f, 640f))
        assertEquals(0, m.cardAt(cards, colW, IDENTITY, 1f, 50f, 640f))
        // The right inset is an empty slot.
        assertEquals(-1, m.cardAt(cards, colW, IDENTITY, 1f, 205f, 640f))
        assertEquals(-1, m.cardAt(cards, colW, IDENTITY, 1f, 50f, 700f))
    }

    @Test
    fun onACollapsedNightACardCrossingTheStripIsOneContinuousBox() {
        // 01:00–07:00 collapsed into a strip of 24 dp (density 1 here) at 1 px a minute.
        val night = axisOf(Night(true, 60, 420), false)
        val crossing = card("x", 30, 180)
        assertEquals(30f, m.cardTop(crossing, night, 1f))
        // 30 visible minutes before the strip, then 2 of its 6 hours in proportion: 30 + 8 px, 1 px short.
        assertEquals(37f, m.cardHeight(crossing, night, 1f))
        val after = card("a", 480, 540)
        assertEquals(60f + 24f + 60f, m.cardTop(after, night, 1f))
        assertEquals(0, m.cardAt(listOf(after), colW, night, 1f, 50f, 150f))
        assertEquals(-1, m.cardAt(listOf(after), colW, night, 1f, 50f, 480f))
    }

    @Test
    fun aShortTaskIsAsTallAsFifteenMinutesOnePxShort() {
        val c = card("c", 600, 605)
        assertEquals(14f, m.cardHeight(c, IDENTITY, 1f))
        assertEquals(29f, m.cardHeight(c, IDENTITY, 2f))
    }

    @Test
    fun theCheckboxCornerIsTheCheckboxsUnlessTheCardIsTooShort() {
        val tall = card("t", 600, 660)
        assertEquals(CardSpot.CHECK, m.spotOf(tall, colW, IDENTITY, 1f, 10f, 610f))
        assertEquals(CardSpot.BODY, m.spotOf(tall, colW, IDENTITY, 1f, 60f, 610f))
        assertEquals(CardSpot.BODY, m.spotOf(tall, colW, IDENTITY, 1f, 10f, 640f))
        val short = card("s", 600, 615)
        assertEquals(CardSpot.BODY, m.spotOf(short, colW, IDENTITY, 1f, 10f, 605f))
    }

    @Test
    fun aLiftedCardsHandlesAreCentredOnItsEdgesTheTopOneFrom24Dp() {
        val c = card("c", 600, 660)
        assertEquals(CardPart.TOP, m.handleAt(c, colW, IDENTITY, 1f, 102f, 590f))
        assertEquals(CardPart.BOTTOM, m.handleAt(c, colW, IDENTITY, 1f, 102f, 670f))
        assertNull(m.handleAt(c, colW, IDENTITY, 1f, 20f, 670f))
        assertNull(m.handleAt(c, colW, IDENTITY, 1f, 102f, 630f))
        val short = card("s", 600, 620)
        assertEquals(CardPart.BOTTOM, m.handleAt(short, colW, IDENTITY, 1f, 102f, 600f))
        assertNull(m.handleAt(short, colW, IDENTITY, 1f, 102f, 580f))
    }

    @Test
    fun barsAreFoundByTheirLaneAndColumns() {
        val bars = listOf(bar("a", lane = 0, startCol = 0, span = 3), bar("b", lane = 1, startCol = 1, span = 1))
        assertEquals(0, m.barAt(bars, 100f, 250f, 10f))
        assertEquals(1, m.barAt(bars, 100f, 150f, 40f))
        assertEquals(-1, m.barAt(bars, 100f, 50f, 40f))
        assertEquals(-1, m.barAt(bars, 100f, 350f, 10f))
    }

    @Test
    fun aLiftedBarsHandlesAreOnItsUnclippedEnds() {
        val b = bar("a", lane = 0, startCol = 1, span = 2)
        assertEquals(BarPart.START, m.barHandleAt(b, 100f, 105f, 14f))
        assertEquals(BarPart.END, m.barHandleAt(b, 100f, 295f, 14f))
        assertNull(m.barHandleAt(b, 100f, 200f, 14f))
        assertNull(m.barHandleAt(bar("c", 0, 1, 2, clippedStart = true), 100f, 105f, 14f))
    }

    @Test
    fun aBarsCheckboxMovesWithItsStickyContent() {
        val b = bar("a", lane = 0, startCol = 0, span = 3)
        assertTrue(m.onBarCheck(b, 100f, 10f, 0f))
        assertTrue(!m.onBarCheck(b, 100f, 10f, 50f))
        assertTrue(m.onBarCheck(b, 100f, 60f, 50f))
        assertEquals(50f, stickyShift(m, b, 100f, 52f))
        assertEquals(0f, stickyShift(m, b, 100f, -10f))
    }
}
