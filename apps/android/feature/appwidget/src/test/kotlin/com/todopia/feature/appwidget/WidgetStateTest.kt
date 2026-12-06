package com.todopia.feature.appwidget

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment

@RunWith(RobolectricTestRunner::class)
internal class WidgetStateTest {
    private val store get() = WidgetStateStore(RuntimeEnvironment.getApplication())

    @Test
    fun pagingAddsToTheOffsetOfTheSameDay() {
        val once = WidgetState.NONE.paged(3, today = 100)
        assertEquals(WidgetState(3, 100), once)
        assertEquals(WidgetState(-2, 100), once.paged(-5, today = 100))
    }

    @Test
    fun aStateFromAnotherDayIsForgotten() {
        val yesterday = WidgetState(4, pagedOn = 99, earlier = true)
        assertEquals(WidgetState.NONE, yesterday.effective(100))
        assertEquals(WidgetState(1, 100), yesterday.paged(1, today = 100))
        assertEquals(yesterday, yesterday.effective(99))
    }

    @Test
    fun pagingFoldsTheEarlierHoursAndTodayClearsEverything() {
        val shown = WidgetState.NONE.withEarlier(true, today = 100)
        assertTrue(shown.earlier)
        assertEquals(0, shown.pageOffset)
        assertFalse(shown.paged(1, today = 100).earlier)
        assertEquals(WidgetState.NONE, shown.paged(2, 100).home())
    }

    @Test
    fun theStoreKeepsEachWidgetsStateAndForgetsRemovedOnes() {
        assertEquals(WidgetState.NONE, store.load(5))
        store.save(5, WidgetState(2, 100, earlier = true))
        store.save(6, WidgetState(-1, 100))
        assertEquals(WidgetState(2, 100, earlier = true), WidgetStateStore(RuntimeEnvironment.getApplication()).load(5))
        store.delete(intArrayOf(5))
        assertEquals(WidgetState.NONE, store.load(5))
        assertEquals(WidgetState(-1, 100), store.load(6))
        store.save(6, WidgetState.NONE)
        assertEquals(WidgetState.NONE, store.load(6))
    }
}
