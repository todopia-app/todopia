package com.todopia.feature.appwidget

import androidx.compose.runtime.getValue
import androidx.compose.runtime.setValue
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.click
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onAllNodesWithContentDescription
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performSemanticsAction
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.swipeDown
import androidx.compose.ui.test.swipeUp
import androidx.compose.ui.unit.dp
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.todopia.model.repeat.DeleteScope
import com.todopia.ui.sound.CompletionPlayer
import com.todopia.ui.theme.Voice
import java.util.Locale
import kotlin.test.assertEquals
import kotlin.test.assertTrue
import kotlinx.coroutines.CompletableDeferred
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config

/** The sheet as the finger and TalkBack use it (spec 2026-11-25 §5), on a phone's screen. */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = "w411dp-h891dp")
internal class SheetScreenTest {
    @get:Rule
    val rule = createComposeRule()

    private var closed = 0
    private var opened: Pair<String, String?>? = null
    private val sound = FakePlayer()

    private fun show(io: FakeSheetIo, seed: SheetSeed = seed()): SheetState {
        val state = SheetState(seed, io)
        rule.setContent {
            androidx.compose.runtime.LaunchedEffect(state) { state.start() }
            SheetScreen(
                state,
                hour12 = true,
                locale = Locale.US,
                onClose = { closed++ },
                onOpen = { t, o -> opened = t to o },
                sound = sound
            )
        }
        rule.waitForIdle()
        return state
    }

    private val hourPx: Float get() = with(rule.density) { HOUR.toPx() }

    /** A drag of [tag]'s node by [dy] px, in small steps as a finger moves. */
    private fun drag(tag: String, dy: Float) {
        rule.onNodeWithTag(tag).performTouchInput {
            down(center)
            val steps = 12
            repeat(steps) { moveBy(Offset(0f, dy / steps)) }
            up()
        }
        rule.waitForIdle()
    }

    @Test
    fun theFirstFrameDrawsTheSeedBeforeTheStoreAnswers() {
        val io = FakeSheetIo(slotOn(Slot(600, 660))).apply { gate = CompletableDeferred() }
        show(io)
        // The header's title and the card's.
        rule.onAllNodesWithText("Call").assertCountEquals(2)
        rule.onNodeWithText("Mon 23 Nov · 10:00–11:00 AM").assertExists()
        io.gate?.complete(Unit)
    }

    @Test
    fun draggingTheCardAnHourLaterWritesOnceOnTheDrop() {
        val io = FakeSheetIo(slotOn(Slot(600, 660)))
        show(io)
        drag(CARD_TAG, hourPx)
        assertEquals(listOf(slotOn(Slot(660, 720))), io.writes.map { it.third })
        rule.onNodeWithText("Mon 23 Nov · 11:00 AM–12:00 PM").assertExists()
    }

    @Test
    fun theBottomGripStretchesTheEnd() {
        val io = FakeSheetIo(slotOn(Slot(600, 660)))
        show(io)
        drag(END_TAG, hourPx / 2)
        assertEquals(listOf(slotOn(Slot(600, 690))), io.writes.map { it.third })
    }

    @Test
    fun theTopGripMovesTheStart() {
        val io = FakeSheetIo(slotOn(Slot(600, 660)))
        show(io)
        drag(START_TAG, -hourPx)
        assertEquals(listOf(slotOn(Slot(540, 660))), io.writes.map { it.third })
    }

    @Test
    fun aDragThatEndsWhereItStartedWritesNothing() {
        val io = FakeSheetIo(slotOn(Slot(600, 660)))
        show(io)
        drag(CARD_TAG, hourPx / 10)
        assertTrue(io.writes.isEmpty())
    }

    @Test
    fun theQuickShiftsAndTheDayArrowsWrite() {
        val io = FakeSheetIo(slotOn(Slot(600, 660)))
        show(io)
        rule.onNodeWithText("+15m").performClick()
        rule.onNodeWithContentDescription("Next day").performClick()
        rule.waitForIdle()
        assertEquals(
            listOf(slotOn(Slot(615, 675)), slotOn(Slot(615, 675), MONDAY.plusDays(1))),
            io.writes.map {
                it.third
            }
        )
        rule.onNodeWithText("Tue 24 Nov · 10:15–11:15 AM").assertExists()
    }

    @Test
    fun theCardsAccessibilityActionsMoveAndStretchIt() {
        val io = FakeSheetIo(slotOn(Slot(600, 660)))
        show(io)
        val later = rule.onNodeWithTag(CARD_TAG).fetchSemanticsNode().config[SemanticsActions.CustomActions]
            .first { it.label == "15 minutes later" }
        rule.runOnIdle { later.action() }
        rule.waitForIdle()
        assertEquals(listOf(slotOn(Slot(615, 675))), io.writes.map { it.third })
    }

    @Test
    fun allDayHidesTheShiftsAndTheCard() {
        val io = FakeSheetIo(slotOn(Slot(600, 660)))
        show(io)
        rule.onNodeWithText("All day").performClick()
        rule.waitForIdle()
        rule.onNodeWithText("+15m").assertDoesNotExist()
        rule.onNodeWithTag(CARD_TAG).assertDoesNotExist()
        rule.onNodeWithText("Mon 23 Nov · All day").assertExists()
    }

    @Test
    fun theHeadersBoxAndTheCardsBoxCompleteAndReopenTheTaskAndACompletionPlaysTheVoice() {
        val io = FakeSheetIo(slotOn(Slot(600, 660))).apply { voice = Voice.Koto }
        show(io)
        val complete = rule.onAllNodesWithContentDescription("Complete Call")
        complete.assertCountEquals(2)
        complete[0].performClick()
        rule.waitForIdle()
        assertEquals(listOf(true), io.toggles)
        assertEquals(listOf(Voice.Koto), sound.played)
        // The card's box, now ticked, reopens it: no voice for a reopening.
        rule.onAllNodesWithContentDescription("Reopen Call")[1].performClick()
        rule.waitForIdle()
        assertEquals(listOf(true, false), io.toggles)
        assertEquals(listOf(Voice.Koto), sound.played)
        // The voice is readied before the first completion.
        assertEquals(listOf(Voice.Koto), sound.prepared.distinct())
    }

    @Test
    fun whileEditingIsPausedTheSheetWritesNothingAndShowsTheNotice() {
        val io = FakeSheetIo(slotOn(Slot(600, 660))).apply {
            voice = Voice.Koto
            editable = false
        }
        show(io)
        val notice = androidx.test.core.app.ApplicationProvider.getApplicationContext<android.content.Context>()
            .getString(R.string.sheet_editing_paused)
        rule.onNodeWithText(notice).assertDoesNotExist()
        rule.onAllNodesWithContentDescription("Complete Call")[0].performClick()
        rule.waitForIdle()
        rule.onNodeWithText(notice).assertExists()
        drag(CARD_TAG, hourPx)
        rule.onNodeWithText("+15m").performClick()
        rule.waitForIdle()
        assertEquals(emptyList(), io.toggles)
        assertEquals(emptyList(), io.writes)
        assertEquals(emptyList(), sound.played)
        // The card stays where the store has it.
        rule.onNodeWithText("Mon 23 Nov · 10:00–11:00 AM").assertExists()
    }

    @Test
    fun anotherCardsBoxCompletesThatTaskAndTheSheetStaysOnItsOwn() {
        val gym = SheetItem("gym", "gym", null, "Gym", Slot(13 * 60, 14 * 60), com.todopia.ui.theme.ListHue.Green, 1f)
        val io = FakeSheetIo(slotOn(Slot(600, 660)), others = listOf(gym)).apply { voice = Voice.Bubble }
        val state = show(io)
        rule.onNodeWithContentDescription("Complete Gym").performClick()
        rule.waitForIdle()
        assertEquals(listOf("gym" to null as String?), io.toggled)
        assertEquals("call", state.taskId)
        assertEquals(listOf(Voice.Bubble), sound.played)
    }

    @Test
    fun aQuarterHourCardHasNoBox() {
        val io = FakeSheetIo(slotOn(Slot(600, 615)))
        show(io)
        // The header's box only.
        rule.onAllNodesWithContentDescription("Complete Call").assertCountEquals(1)
    }

    @Test
    fun deleteAsksFirstThenDeletesAndClosesAndCancelKeepsTheTask() {
        val io = FakeSheetIo(slotOn(Slot(600, 660)))
        show(io)
        rule.onNodeWithTag(DELETE_TAG).performClick()
        rule.onNodeWithText("Delete “Call”?").assertExists()
        rule.onNodeWithText("+15m").assertDoesNotExist()
        rule.onNodeWithText("Cancel").performClick()
        rule.onNodeWithText("+15m").assertExists()
        assertTrue(io.deletes.isEmpty())
        rule.onNodeWithTag(DELETE_TAG).performClick()
        rule.onNodeWithText("Delete").performClick()
        rule.waitForIdle()
        assertEquals(listOf(Triple("call", null as String?, null as DeleteScope?)), io.deletes)
        assertEquals(1, closed)
    }

    @Test
    fun deletingAnOccurrenceAsksWhichOccurrences() {
        val io = FakeSheetIo(slotOn(Slot(600, 660)))
        show(io, seed(occurrence = "2026-11-23"))
        rule.onNodeWithTag(DELETE_TAG).performClick()
        rule.onNodeWithText("This task repeats.").assertExists()
        rule.onNodeWithText("Only this recurrence").assertExists()
        rule.onNodeWithText("All unfinished recurrences").assertExists()
        rule.onNodeWithText("All future recurrences").performClick()
        rule.waitForIdle()
        assertEquals(
            listOf(Triple("call", "2026-11-23" as String?, DeleteScope.FUTURE as DeleteScope?)),
            io.deletes
        )
        assertEquals(1, closed)
    }

    @Test
    fun aNewTaskHasNoDelete() {
        show(FakeSheetIo(null), seed(taskId = null, start = 16 * 60, end = null))
        rule.onNodeWithTag(DELETE_TAG).assertDoesNotExist()
    }

    @Test
    fun openInAppHandsTheTaskOver() {
        show(FakeSheetIo(slotOn(Slot(600, 660))))
        rule.onNodeWithContentDescription("Open in app").performClick()
        assertEquals("call" to null, opened)
    }

    @Test
    fun aTapAboveTheSheetClosesIt() {
        show(FakeSheetIo(slotOn(Slot(600, 660))))
        // Above the sheet: the scrim's top edge.
        val scrim =
            androidx.compose.ui.test.hasContentDescription("Close") and !androidx.compose.ui.test.hasTestTag(HANDLE_TAG)
        rule.onNode(scrim).performTouchInput { click(Offset(centerX, 4f)) }
        assertEquals(1, closed)
    }

    @Test
    fun aTaskGoneElsewhereClosesTheSheet() {
        show(FakeSheetIo(null))
        assertEquals(1, closed)
    }

    @Test
    fun addingATaskTypesItsTitleMovesItsDraftAndCreatesItOnce() {
        val io = FakeSheetIo(null)
        show(io, seed(taskId = null, start = 16 * 60, end = null))
        drag(CARD_TAG, hourPx)
        assertTrue(io.writes.isEmpty())
        rule.onNodeWithTag(SHEET_TAG).assertExists()
        rule.onNodeWithText("New task").performTextInput("Dentist")
        rule.onNodeWithText("Add").performClick()
        rule.waitForIdle()
        assertEquals(listOf("Dentist" to slotOn(Slot(17 * 60, 17 * 60 + 45))), io.creates)
        assertEquals(1, closed)
    }

    @Test
    fun aNewTaskWhileEditingIsPausedShowsTheNoticeInsteadOfATitleFieldUntilAccessIsBack() {
        val io = FakeSheetIo(null).apply { editable = false }
        show(io, seed(taskId = null, start = 16 * 60, end = null))
        val notice = androidx.test.core.app.ApplicationProvider.getApplicationContext<android.content.Context>()
            .getString(R.string.sheet_editing_paused)
        rule.onNodeWithText(notice).assertExists()
        rule.onNodeWithText("New task").assertDoesNotExist()
        rule.onNodeWithText("Add").assertDoesNotExist()
        // Access back while the sheet is open: the paused sheet's next check brings the field back.
        io.editable = true
        rule.mainClock.advanceTimeBy(6_000)
        rule.waitForIdle()
        rule.onNodeWithText(notice).assertDoesNotExist()
        rule.onNodeWithText("New task").assertExists()
        assertTrue(io.creates.isEmpty())
    }

    @Test
    fun anEmptyTitleAddsNothing() {
        val io = FakeSheetIo(null)
        show(io, seed(taskId = null, start = 16 * 60, end = null))
        rule.onNodeWithText("Add").performClick()
        rule.waitForIdle()
        assertTrue(io.creates.isEmpty())
        assertEquals(0, closed)
    }

    @Test
    fun anEditTappedBeforeAColdReadIsWrittenEvenIfTheSheetClosesFirst() {
        // A cold process: the store is still hydrating when "+15m" is tapped and the sheet closed (the scrim, Back).
        val io = FakeSheetIo(slotOn(Slot(600, 660))).apply { gate = CompletableDeferred() }
        val edits = kotlinx.coroutines.MainScope()
        val state = SheetState(seed(), io)
        var shown by androidx.compose.runtime.mutableStateOf(true)
        rule.setContent {
            if (shown) {
                androidx.compose.runtime.LaunchedEffect(state) { state.start() }
                SheetScreen(state, hour12 = true, locale = Locale.US, onClose = {}, onOpen = { _, _ -> }, edits = edits)
            }
        }
        rule.onNodeWithText("+15m").performClick()
        shown = false
        rule.waitForIdle()
        io.gate?.complete(Unit)
        // The edit runs in the app's scope on the main looper, outside the (gone) composition the rule idles.
        org.robolectric.Shadows.shadowOf(android.os.Looper.getMainLooper()).idle()
        assertEquals(slotOn(Slot(615, 675)), io.writes.single().third)
        edits.coroutineContext[kotlinx.coroutines.Job]?.cancel()
    }

    @Test
    fun aTapOnAnotherCardOfTheDayMovesTheSheetToThatTask() {
        val gym = SheetItem("gym", "gym", null, "Gym", Slot(13 * 60, 14 * 60), com.todopia.ui.theme.ListHue.Green, 1f)
        val io = FakeSheetIo(slotOn(Slot(600, 660)), others = listOf(gym))
        val state = show(io)
        rule.onNodeWithText("Gym").performTouchInput { click(center) }
        rule.waitForIdle()
        assertEquals("gym", state.taskId)
        assertEquals("gym", io.loads.last().second)
    }

    private fun timelineHeight(): Int = rule.onNodeWithTag(TIMELINE_TAG).fetchSemanticsNode().size.height

    private fun sheetTop(): Float = rule.onNodeWithTag(SHEET_TAG).fetchSemanticsNode().boundsInRoot.top

    private fun pullHandle(dy: androidx.compose.ui.unit.Dp) {
        val px = with(rule.density) { dy.toPx() }
        rule.onNodeWithTag(HANDLE_TAG).performTouchInput {
            if (px < 0) {
                swipeUp(startY = centerY, endY = centerY + px, durationMillis = 400)
            } else {
                swipeDown(startY = centerY, endY = centerY + px, durationMillis = 400)
            }
        }
        rule.waitForIdle()
    }

    @Test
    fun pullingTheHandleUpOpensTheSheetToTheWholeScreenAndDownBringsItBackToHalf() {
        show(FakeSheetIo(slotOn(Slot(600, 660))))
        val half = timelineHeight()
        val halfTop = sheetTop()
        pullHandle((-400).dp)
        assertTrue(timelineHeight() > half)
        // Up to the top of the screen (no status bar here), less the sheet's gap.
        assertEquals(with(rule.density) { 8.dp.toPx() }, sheetTop(), 1f)
        // A short pull keeps it full; a long one brings it back to half, and only then may a pull close it.
        pullHandle(40.dp)
        assertEquals(with(rule.density) { 8.dp.toPx() }, sheetTop(), 1f)
        pullHandle(200.dp)
        assertEquals(half, timelineHeight())
        assertEquals(halfTop, sheetTop(), 1f)
        assertEquals(0, closed)
    }

    @Test
    fun talkBackExpandsAndCollapsesTheSheetFromItsHandle() {
        show(FakeSheetIo(slotOn(Slot(600, 660))))
        val half = timelineHeight()
        fun action(label: String) = rule.onNodeWithTag(HANDLE_TAG).fetchSemanticsNode()
            .config[SemanticsActions.CustomActions].single().also { assertEquals(label, it.label) }
        val expand = action("Expand")
        rule.runOnIdle { expand.action() }
        rule.waitForIdle()
        assertTrue(timelineHeight() > half)
        val collapse = action("Collapse")
        rule.runOnIdle { collapse.action() }
        rule.waitForIdle()
        assertEquals(half, timelineHeight())
    }

    @Test
    fun pullingTheHandleDownClosesTheSheetAndAShortPullDoesNot() {
        show(FakeSheetIo(slotOn(Slot(600, 660))))
        rule.onNodeWithTag(HANDLE_TAG).performTouchInput {
            swipeDown(startY = centerY, endY = centerY + 40f, durationMillis = 400)
        }
        rule.waitForIdle()
        assertEquals(0, closed)
        rule.onNodeWithTag(HANDLE_TAG).performTouchInput {
            swipeDown(startY = centerY, endY = centerY + with(rule.density) { 200.dp.toPx() }, durationMillis = 400)
        }
        rule.waitForIdle()
        assertEquals(1, closed)
    }
}

/** A [CompletionPlayer] that records what it was asked to play. */
internal class FakePlayer : CompletionPlayer {
    val played = mutableListOf<Voice>()
    val prepared = mutableListOf<Voice>()

    override fun play(voice: Voice, nowMs: Long) {
        played += voice
    }

    override fun dayClosed(voice: Voice) = Unit

    override fun preview(voice: Voice) = Unit

    override fun prepare(voice: Voice) {
        prepared += voice
    }

    override fun release() = Unit
}
