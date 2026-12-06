package com.todopia.ui

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.async
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest

@OptIn(ExperimentalCoroutinesApi::class)
class SnackbarStateTest {
    @Test
    fun pressingTheActionReturnsActionAndClearsTheMessage() = runTest {
        val state = SnackbarState()
        val shown = async { state.show(SnackbarMessage("Deleted", "Undo")) }
        runCurrent()
        assertEquals("Deleted", state.current?.text)
        state.performAction()
        assertEquals(SnackbarResult.Action, shown.await())
        assertNull(state.current)
    }

    @Test
    fun aMessageTimesOutAsDismissed() = runTest {
        val state = SnackbarState()
        val shown = async { state.show(SnackbarMessage("Saved", durationMs = 2_000)) }
        runCurrent()
        advanceTimeBy(1_999)
        assertEquals("Saved", state.current?.text)
        advanceTimeBy(2)
        assertEquals(SnackbarResult.Dismissed, shown.await())
        assertNull(state.current)
    }

    @Test
    fun aNewMessageReplacesTheOneOnScreen() = runTest {
        val state = SnackbarState()
        val first = async { state.show(SnackbarMessage("First", "Undo")) }
        runCurrent()
        val second = async { state.show(SnackbarMessage("Second")) }
        runCurrent()
        assertEquals(SnackbarResult.Dismissed, first.await())
        assertEquals("Second", state.current?.text)
        state.dismiss()
        assertEquals(SnackbarResult.Dismissed, second.await())
    }
}
