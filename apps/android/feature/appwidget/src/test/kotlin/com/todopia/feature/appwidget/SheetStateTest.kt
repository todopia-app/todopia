package com.todopia.feature.appwidget

import com.todopia.model.repeat.DeleteScope
import com.todopia.model.schedule.Schedule
import com.todopia.ui.theme.ListHue
import com.todopia.ui.theme.Priority
import com.todopia.ui.theme.ThemeId
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.async
import kotlinx.coroutines.test.runTest

/** The sheet's edits against a fake store of one task (spec 2026-11-25 §5). */
@OptIn(ExperimentalCoroutinesApi::class)
class SheetStateTest {

    @Test
    fun beforeTheStoreAnswersTheSeedIsShown() {
        val state = SheetState(seed(), FakeSheetIo(null))
        assertEquals(Slot(600, 660), state.subject?.slot)
        assertEquals("Call", state.subject?.look?.title)
    }

    @Test
    fun aDropWritesOnceAndShowsTheNewSlot() = runTest {
        val io = FakeSheetIo(slotOn(Slot(600, 660)))
        val state = SheetState(seed(), io)
        state.start()
        state.commitSlot(Slot(720, 780))
        assertEquals(listOf(Triple("call", null as String?, slotOn(Slot(720, 780)))), io.writes)
        assertEquals(Slot(720, 780), state.subject?.slot)
        assertNull(state.pending)
    }

    @Test
    fun theSameSlotWritesNothing() = runTest {
        val io = FakeSheetIo(slotOn(Slot(600, 660)))
        val state = SheetState(seed(), io)
        state.start()
        state.commitSlot(Slot(600, 660))
        assertTrue(io.writes.isEmpty())
    }

    @Test
    fun quickShiftsAddUpInsteadOfBeingLost() = runTest {
        val io = FakeSheetIo(slotOn(Slot(600, 660)))
        val state = SheetState(seed(), io)
        state.start()
        val a = async { state.shift(15) }
        val b = async { state.shift(15) }
        val c = async { state.shift(60) }
        a.await()
        b.await()
        c.await()
        assertEquals(Slot(690, 750), state.subject?.slot)
        assertEquals(3, io.writes.size)
    }

    @Test
    fun anEditBeforeTheFirstReadWaitsForIt() = runTest {
        val io = FakeSheetIo(slotOn(Slot(600, 660)))
        val state = SheetState(seed(), io)
        val edit = async { state.shift(60) }
        state.start()
        edit.await()
        assertEquals(Slot(660, 720), state.subject?.slot)
    }

    @Test
    fun theDayArrowsKeepTheTime() = runTest {
        val io = FakeSheetIo(slotOn(Slot(600, 660)))
        val state = SheetState(seed(), io)
        state.start()
        state.stepDay(1)
        assertEquals("2026-11-24", state.subject?.dayIso)
        assertEquals(Slot(600, 660), state.subject?.slot)
    }

    @Test
    fun allDayOnAndOff() = runTest {
        val io = FakeSheetIo(slotOn(Slot(600, 660)))
        val state = SheetState(seed(), io)
        state.start()
        state.setAllDay(true)
        assertTrue(state.subject!!.allDay)
        assertNull(state.subject?.slot)
        state.setAllDay(false)
        assertFalse(state.subject!!.allDay)
    }

    @Test
    fun aDetachedOccurrenceIsFollowedByTheCopyThatHoldsIt() = runTest {
        val io = FakeSheetIo(slotOn(Slot(600, 660)), holder = { "copy" })
        val state = SheetState(seed(occurrence = "2026-11-23"), io)
        state.start()
        state.shift(60)
        assertEquals("copy", state.taskId)
        assertNull(state.occurrence)
        assertEquals(Triple("2026-11-23", "copy", null as String?), io.loads.last())
        assertEquals("2026-11-23", io.writes.single().second)
    }

    @Test
    fun theCheckboxCompletesAndThenReopens() = runTest {
        val io = FakeSheetIo(slotOn(Slot(600, 660)))
        val state = SheetState(seed(), io)
        state.start()
        state.toggleDone()
        assertEquals(RowMark.DONE, state.subject?.mark)
        state.toggleDone()
        assertEquals(listOf(true, false), io.toggles)
    }

    @Test
    fun closingAnOccurrenceFollowsItsClosedCopySoTheBoxStaysTickedAndReopensIt() = runTest {
        val io = FakeSheetIo(slotOn(Slot(600, 660)), closedBy = { "done-copy" })
        val state = SheetState(seed(occurrence = "2026-11-23"), io)
        state.start()
        state.toggleDone()
        assertEquals("done-copy", state.taskId)
        assertNull(state.occurrence)
        assertEquals(RowMark.DONE, state.subject?.mark)
        io.closedBy = { it }
        state.toggleDone()
        assertEquals(listOf("call" to "2026-11-23", "done-copy" to null), io.toggled)
        assertEquals(listOf(true, false), io.toggles)
    }

    @Test
    fun anEditStartsFromTheStoresScheduleNowNotFromTheSheetsLastRead() = runTest {
        val io = FakeSheetIo(slotOn(Slot(600, 660)))
        val state = SheetState(seed(), io)
        state.start()
        // Sync moves the task while the sheet is open: "+15m" moves it from there, it does not undo the move.
        io.schedule = slotOn(Slot(900, 960))
        state.shift(15)
        assertEquals(slotOn(Slot(915, 975)), io.writes.single().third)
    }

    @Test
    fun pickingAnotherTaskOfTheDayMovesTheSheetToItAndDropsADraft() = runTest {
        val io = FakeSheetIo(slotOn(Slot(600, 660)))
        val state = SheetState(seed(taskId = null, start = 16 * 60, end = null), io)
        state.start()
        assertTrue(state.creating)
        state.select("gym", "2026-11-23")
        assertFalse(state.creating)
        assertEquals("gym", state.taskId)
        assertEquals("2026-11-23", state.occurrence)
        assertEquals(Triple("2026-11-23", "gym", "2026-11-23"), io.loads.last())
        // Its edits are its own now.
        state.shift(60)
        assertEquals("gym", io.writes.single().first)
        assertFalse(state.create("Dentist"))
    }

    @Test
    fun deleteRemovesThePlainTaskWithNoQuestionAndClosesTheSheet() = runTest {
        val io = FakeSheetIo(slotOn(Slot(600, 660)))
        val state = SheetState(seed(), io)
        state.start()
        assertFalse(state.repeats)
        state.delete(DeleteScope.FUTURE)
        assertEquals(listOf(Triple("call", null as String?, null as DeleteScope?)), io.deletes)
        assertTrue(state.gone)
    }

    @Test
    fun deletingAnOccurrenceCarriesTheAnswer() = runTest {
        val io = FakeSheetIo(slotOn(Slot(600, 660)))
        val state = SheetState(seed(occurrence = "2026-11-23"), io)
        state.start()
        assertTrue(state.repeats)
        state.delete(DeleteScope.THIS)
        assertEquals(listOf(Triple("call", "2026-11-23" as String?, DeleteScope.THIS as DeleteScope?)), io.deletes)
        assertTrue(state.gone)
    }

    @Test
    fun aNewTaskHasNothingToDelete() = runTest {
        val io = FakeSheetIo(null)
        val state = SheetState(seed(taskId = null, start = 16 * 60, end = null), io)
        state.start()
        state.delete(null)
        assertTrue(io.deletes.isEmpty())
        assertFalse(state.gone)
    }

    @Test
    fun anotherCardsBoxTogglesThatTaskAndTheSheetStaysOnItsOwn() = runTest {
        val gym = SheetItem("gym@1", "gym", "2026-11-23", "Gym", Slot(780, 840), ListHue.Green, 1f)
        val io = FakeSheetIo(slotOn(Slot(600, 660)), others = listOf(gym))
        val state = SheetState(seed(), io)
        state.start()
        state.toggleOther("gym@1")
        assertEquals(listOf("gym" to "2026-11-23" as String?), io.toggled)
        assertEquals(listOf(true), io.toggles)
        assertEquals("call", state.taskId)
        // A card no longer on the day toggles nothing.
        state.toggleOther("gone")
        assertEquals(1, io.toggles.size)
    }

    @Test
    fun aTaskDeletedElsewhereClosesTheSheet() = runTest {
        val io = FakeSheetIo(null)
        val state = SheetState(seed(), io)
        state.start()
        assertTrue(state.gone)
    }

    @Test
    fun creatingStartsADraftOfTheDefaultLengthThatEditsLocallyAndCreatesOnce() = runTest {
        val io = FakeSheetIo(null)
        val state = SheetState(seed(taskId = null, start = 16 * 60, end = null), io)
        state.start()
        assertFalse(state.gone)
        assertEquals(Slot(960, 1005), state.subject?.slot)
        state.shift(60)
        state.commitSlot(Slot(1080, 1140))
        assertTrue(io.writes.isEmpty())
        assertFalse(state.create("   "))
        assertTrue(state.create("  Dentist "))
        // A second Add (the keyboard's Done, then the chip) before the sheet is gone creates nothing more.
        assertFalse(state.create("Dentist"))
        assertEquals(listOf("Dentist" to slotOn(Slot(1080, 1140))), io.creates)
    }

    @Test
    fun aDraftAtTheDaysEndIsCutAtMidnight() = runTest {
        val state = SheetState(seed(taskId = null, start = 23 * 60 + 30, end = null), FakeSheetIo(null))
        state.start()
        assertEquals(Slot(1410, 1440), state.subject?.slot)
    }
}
