package com.todopia.feature.appwidget

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

/** The sheet's height under the finger: up to the whole screen, down to half, then off (spec 2026-11-25 §5). */
class SheetDragTest {
    private fun drag(maxGrow: Float = 1000f) = SheetDrag().apply { this.maxGrow = maxGrow }

    private fun SheetDrag.release(velocity: Float = 0f) =
        release(velocity, dismissPx = DISMISS, expandPx = EXPAND, flingPx = FLING)

    @Test
    fun upGrowsTheTimelineUpToTheScreenAndNoFurther() {
        val d = drag()
        d.drag(-300f)
        assertEquals(300f, d.grow)
        d.drag(-5000f)
        assertEquals(1000f, d.grow)
        assertEquals(0f, d.pulled)
    }

    @Test
    fun downShrinksAGrownSheetFirstThenPullsItOff() {
        val d = drag()
        d.drag(-200f)
        d.drag(250f)
        assertEquals(0f, d.grow)
        assertEquals(50f, d.pulled)
        // Back up: the pull goes first, then it grows again.
        d.drag(-80f)
        assertEquals(0f, d.pulled)
        assertEquals(30f, d.grow)
    }

    @Test
    fun aReleaseFromHalfExpandsPastTheThresholdOrOnAFlingUp() {
        val d = drag()
        d.drag(-(EXPAND - 1))
        assertEquals(SheetStop.HALF, d.release())
        assertFalse(d.full)
        d.drag(-2f)
        assertEquals(SheetStop.FULL, d.release())
        assertTrue(d.full)
        val flung = drag()
        flung.drag(-10f)
        assertEquals(SheetStop.FULL, flung.release(velocity = -(FLING + 1)))
    }

    @Test
    fun aFullSheetGoesBackToHalfOnlyOncePulledFarOrFlungDown() {
        val d = drag()
        d.snap(full = true)
        d.drag(EXPAND - 1)
        assertEquals(SheetStop.FULL, d.release())
        d.settle(d.maxGrow, 0f)
        d.drag(EXPAND + 1)
        assertEquals(SheetStop.HALF, d.release())
        val flung = drag().apply { snap(full = true) }
        flung.drag(10f)
        assertEquals(SheetStop.HALF, flung.release(velocity = FLING + 1))
    }

    @Test
    fun aPullPastTheThresholdOrAFlingDownClosesAndAShortOneSettlesBack() {
        val d = drag()
        d.drag(DISMISS - 1)
        assertEquals(SheetStop.HALF, d.release())
        d.settle(0f, 0f)
        d.drag(DISMISS + 1)
        assertEquals(SheetStop.CLOSED, d.release())
        val flung = drag()
        flung.drag(10f)
        assertEquals(SheetStop.CLOSED, flung.release(velocity = FLING + 1))
    }

    @Test
    fun aFullSheetKeepsTheWholeScreenWhenTheScreenChanges() {
        val d = drag()
        d.snap(full = true)
        d.maxGrow = 600f
        assertEquals(600f, d.grow)
        d.snap(full = false)
        d.drag(-300f)
        d.maxGrow = 200f
        assertEquals(200f, d.grow)
    }

    @Test
    fun aFullSheetUnderTheFingerIsNotPulledBackWhenItsRoomShifts() {
        // The owner's bug: the sheet's measured chrome moved by a fraction every frame and snapped a held full sheet up.
        val d = drag()
        d.snap(full = true)
        d.drag(200f)
        d.maxGrow = 1000.4f
        assertEquals(1000f - 200f, d.grow, 0.01f)
        // Released 200 px down it goes to half; a full sheet that settled follows its room again.
        assertEquals(SheetStop.HALF, d.release())
        d.settled()
        val full = drag().apply { snap(full = true) }
        full.drag(10f)
        assertEquals(SheetStop.FULL, full.release())
        full.settled()
        full.maxGrow = 990f
        assertEquals(990f, full.grow)
    }

    private companion object {
        const val DISMISS = 96f
        const val EXPAND = 72f
        const val FLING = 1200f
    }
}
