package com.todopia.feature.calendar

import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.MutableState
import androidx.compose.runtime.mutableStateOf
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.click
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.pinch
import androidx.compose.ui.test.swipeLeft
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.todopia.appponents.PlannerSnapshot
import com.todopia.core.atWallTime
import com.todopia.core.toIso
import com.todopia.feature.calendar.ui.DATE_CELL_TAG
import com.todopia.feature.calendar.ui.GHOST_TAG
import com.todopia.feature.calendar.ui.LocalRecompositionProbe
import com.todopia.feature.calendar.ui.NOW_LINE_TAG
import com.todopia.feature.calendar.ui.RecompositionProbe
import com.todopia.model.schedule.Schedule
import com.todopia.model.view.CalendarViewKind
import com.todopia.model.view.MAX_PX_PER_MIN
import com.todopia.ui.theme.DopeTheme
import com.todopia.ui.theme.ThemeChoice
import java.time.LocalDate
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue
import org.junit.Rule
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class CalendarScreenTest {
    @get:Rule
    val rule = createComposeRule()

    private val actions = RecordingActions()
    private val zone = CalendarPreviewData.ZONE
    private val monday: LocalDate = CalendarPreviewData.TODAY
    private val probe = RecompositionProbe()
    private lateinit var planner: MutableState<PlannerSnapshot>

    private fun show(
        kind: CalendarViewKind = CalendarViewKind.DAY,
        firstDay: LocalDate? = null,
        scrollMinute: Int = 8 *
            60,
        days: Int = 3
    ) {
        planner = mutableStateOf(CalendarPreviewData.snapshot())
        val initial = CalendarState.initial()
        val state = CalendarState(initial.view.copy(view = kind, days = days), firstDay, scrollMinute)
        rule.setContent {
            CompositionLocalProvider(LocalRecompositionProbe provides probe) {
                DopeTheme(ThemeChoice()) {
                    CalendarScreen(planner, state, actions, Modifier.fillMaxSize().testTag(SCREEN))
                }
            }
        }
        rule.waitForIdle()
    }

    private fun centreOf(description: String): Offset =
        rule.onNodeWithContentDescription(description, substring = true).fetchSemanticsNode().boundsInRoot.center

    private fun topOf(description: String): Offset =
        rule.onNodeWithContentDescription(description, substring = true).fetchSemanticsNode().boundsInRoot.topCenter

    private fun boundsOf(description: String) =
        rule.onNodeWithContentDescription(description, substring = true).fetchSemanticsNode().boundsInRoot

    private val density: Float get() = rule.density.density

    private fun at(day: LocalDate, minute: Int) = atWallTime(day, minute, zone)

    @Test
    fun theDayShowsItsCardsWithTheirTitlesAndTimes() {
        show()
        rule.onNodeWithContentDescription("Lunch with Ana, Mon 23 Nov, 12:30–1:30 PM").assertIsDisplayed()
        rule.onNodeWithContentDescription("Design review, Mon 23 Nov, 10:00–11:30 AM").assertExists()
        rule.onNodeWithContentDescription("Stand-up, Mon 23 Nov, 9:00–9:15 AM, repeats").assertExists()
        rule.onNodeWithText("Lunch with Ana").assertExists()
    }

    @Test
    fun theHeaderShowsTheDaysBars() {
        show()
        rule.onNodeWithContentDescription("Renew passport, Mon 23 Nov", substring = true).assertIsDisplayed()
    }

    @Test
    fun aWeekShowsBarsAcrossDaysAndAFlightAcrossMidnight() {
        show(CalendarViewKind.WEEK)
        rule.onNodeWithContentDescription("Team offsite, Wed 25 Nov – Thu 26 Nov", substring = true).assertIsDisplayed()
        rule.onNodeWithContentDescription(
            "Flight to Lisbon, Thu 26 Nov – Fri 27 Nov, 10:00 PM",
            substring = true
        ).assertIsDisplayed()
    }

    @Test
    fun laterDaysOfARepeatingTaskAreUpcomingOccurrences() {
        show(CalendarViewKind.WEEK)
        rule.onNodeWithContentDescription("Stand-up, Tue 24 Nov, 9:00–9:15 AM, upcoming occurrence").assertExists()
    }

    @Test
    fun theNowLineIsOnToday() {
        show()
        rule.onAllNodesWithTag(NOW_LINE_TAG).fetchSemanticsNodes().let { assertEquals(1, it.size) }
    }

    @Test
    fun anotherDayHasNoNowLine() {
        show(firstDay = monday.plusDays(3))
        rule.onAllNodesWithTag(NOW_LINE_TAG).fetchSemanticsNodes().let { assertEquals(0, it.size) }
    }

    @Test
    fun aTapOnACardOpensIt() {
        show()
        rule.onNodeWithContentDescription("Lunch with Ana, ", substring = true).performClick()
        rule.waitForIdle()
        assertEquals(listOf(RecordingActions.Open("lunch", null)), actions.opened)
        assertEquals(0, actions.writes)
    }

    @Test
    fun aTapOnARepeatingTasksCardOpensItsOccurrence() {
        show(CalendarViewKind.WEEK, scrollMinute = 8 * 60 + 30)
        rule.onNodeWithContentDescription("Stand-up, Wed 25 Nov", substring = true).performClick()
        rule.waitForIdle()
        assertEquals(listOf(RecordingActions.Open("standup", monday.plusDays(2))), actions.opened)
    }

    @Test
    fun theCheckboxTogglesTheTaskAndShowsItAtOnce() {
        show()
        rule.onNodeWithContentDescription("Complete Lunch with Ana").performClick()
        rule.waitForIdle()
        assertEquals(listOf(RecordingActions.Toggle("lunch", null)), actions.toggled)
        assertEquals(1, actions.writes)
        assertTrue(actions.opened.isEmpty())
        // The tap's state shows before the store's change arrives.
        rule.onNodeWithContentDescription("Mark Lunch with Ana as not done").assertExists()
    }

    @Test
    fun aTapJustRightOfTheCheckboxOnTheTitleOpensWithoutCompleting() {
        show()
        val card = boundsOf("Lunch with Ana, ")
        // 28 dp in, 10 dp down: past the 26 dp check zone, where the checkbox's 44 dp target used to reach.
        val tap = Offset(card.left + 28 * density, card.top + 10 * density)
        rule.onNodeWithTag(SCREEN).performTouchInput { click(tap) }
        rule.waitForIdle()
        assertEquals(listOf(RecordingActions.Open("lunch", null)), actions.opened)
        assertTrue(actions.toggled.isEmpty())
    }

    @Test
    fun aTapBelowTheCheckboxOpensWithoutCompleting() {
        show()
        val card = boundsOf("Lunch with Ana, ")
        val tap = Offset(card.left + 12 * density, card.top + 30 * density)
        rule.onNodeWithTag(SCREEN).performTouchInput { click(tap) }
        rule.waitForIdle()
        assertEquals(listOf(RecordingActions.Open("lunch", null)), actions.opened)
        assertTrue(actions.toggled.isEmpty())
    }

    @Test
    fun aTapOnTheBoxCompletesWithoutOpening() {
        show()
        val card = boundsOf("Lunch with Ana, ")
        val tap = Offset(card.left + 12 * density, card.top + 13 * density)
        rule.onNodeWithTag(SCREEN).performTouchInput { click(tap) }
        rule.waitForIdle()
        assertEquals(listOf(RecordingActions.Toggle("lunch", null)), actions.toggled)
        assertTrue(actions.opened.isEmpty())
    }

    @Test
    fun aCancelledTouchOnACardIsNeitherATapNorADrop() {
        show()
        val start = centreOf("Lunch with Ana, ")
        rule.onNodeWithTag(SCREEN).performTouchInput {
            down(start)
            cancel()
        }
        rule.waitForIdle()
        assertTrue(actions.opened.isEmpty())
        assertEquals(0, actions.writes)
    }

    @Test
    fun aCancelledDragAfterTheHoldWritesNothingAndLeavesNoGhost() {
        show()
        val start = centreOf("Lunch with Ana, ")
        rule.onNodeWithTag(SCREEN).performTouchInput {
            down(start)
            advanceEventTime(800)
            moveTo(start + Offset(0f, 120f))
            advanceEventTime(100)
            cancel()
        }
        rule.waitForIdle()
        assertEquals(0, actions.writes)
        rule.onAllNodesWithTag(GHOST_TAG).fetchSemanticsNodes().let { assertEquals(0, it.size) }
    }

    @Test
    fun aCancelledTouchOnAnEmptyAllDayCellCreatesNoDraft() {
        show(CalendarViewKind.WEEK)
        val bar = boundsOf("Renew passport, Mon 23 Nov")
        rule.onNodeWithTag(SCREEN).performTouchInput {
            down(Offset(bar.center.x, bar.bottom + 4 * density))
            cancel()
        }
        rule.waitForIdle()
        assertTrue(actions.drafts.isEmpty())
    }

    @Test
    fun aTapJustRightOfABarsCheckboxOpensWithoutCompleting() {
        show()
        val bar = boundsOf("Renew passport, Mon 23 Nov")
        val tap = Offset(bar.left + 28 * density, bar.center.y)
        rule.onNodeWithTag(SCREEN).performTouchInput { click(tap) }
        rule.waitForIdle()
        assertEquals(1, actions.opened.size)
        assertTrue(actions.toggled.isEmpty())
    }

    @Test
    fun aBarsCheckboxKeepsTheCardsGapFromTheColourEdge() {
        // Owner 2026-11-30 (screenshot): an all-day lane bar's checkbox touched its colour edge; a card's keeps a gap.
        show()
        fun offset(item: String, title: String): Float {
            val box = boundsOf(item)
            val check = rule.onNode(
                hasContentDescription(title, substring = true) and
                    SemanticsMatcher.expectValue(SemanticsProperties.Role, Role.Checkbox),
                useUnmergedTree = true
            ).fetchSemanticsNode().boundsInRoot
            return check.center.x - box.left
        }
        assertEquals(
            offset("Lunch with Ana, ", "Lunch with Ana"),
            offset("Renew passport, Mon 23 Nov", "Renew passport"),
            1f
        )
    }

    @Test
    fun holdingAndDraggingACardMovesItOnceBySnappedSteps() {
        show()
        val start = centreOf("Lunch with Ana, ")
        rule.onNodeWithTag(SCREEN).performTouchInput {
            down(start)
            advanceEventTime(LONG_PRESS)
            moveTo(start + Offset(0f, 20 * density))
            moveTo(start + Offset(0f, 47 * density))
            moveTo(start + Offset(0f, 62 * density))
            up()
        }
        rule.waitForIdle()
        // 12:30 dragged by 62 minutes snaps to 13:30, the hour kept.
        assertEquals(
            listOf(
                RecordingActions.Reschedule(
                    "lunch",
                    null,
                    Schedule.Timed(
                        at(monday, 13 * 60 + 30),
                        at(
                            monday,
                            14 * 60 + 30
                        ),
                        zone.id
                    )
                )
            ),
            actions.rescheduled
        )
        assertEquals(1, actions.writes)
    }

    @Test
    fun aDragBackToWhereItStartedChangesNothing() {
        show()
        val start = centreOf("Lunch with Ana, ")
        rule.onNodeWithTag(SCREEN).performTouchInput {
            down(start)
            advanceEventTime(LONG_PRESS)
            moveTo(start + Offset(0f, 60 * density))
            moveTo(start + Offset(0f, 2 * density))
            up()
        }
        rule.waitForIdle()
        assertEquals(0, actions.writes)
    }

    @Test
    fun aLiftedCardsBottomHandleResizesIt() {
        show()
        val start = centreOf("Lunch with Ana, ")
        rule.onNodeWithTag(SCREEN).performTouchInput {
            down(start)
            advanceEventTime(LONG_PRESS)
            up()
        }
        rule.waitForIdle()
        rule.onNodeWithContentDescription("Lifted", substring = true).assertExists()
        val bottom = rule.onNodeWithContentDescription(
            "Lunch with Ana, ",
            substring = true
        ).fetchSemanticsNode().boundsInRoot.bottomCenter
        rule.onNodeWithTag(SCREEN).performTouchInput {
            down(bottom)
            moveTo(bottom + Offset(0f, 20 * density))
            moveTo(bottom + Offset(0f, 31 * density))
            up()
        }
        rule.waitForIdle()
        assertEquals(
            listOf(
                RecordingActions.Reschedule(
                    "lunch",
                    null,
                    Schedule.Timed(
                        at(monday, 12 * 60 + 30),
                        at(
                            monday,
                            14 * 60
                        ),
                        zone.id
                    )
                )
            ),
            actions.rescheduled
        )
    }

    @Test
    fun holdingAnEmptySlotDraftsTheDefaultDuration() {
        show()
        // 14:07 on Monday is empty: 97 minutes below the lunch card's top (12:30).
        val slot = topOf("Lunch with Ana, ") + Offset(0f, 97 * density)
        rule.onNodeWithTag(SCREEN).performTouchInput {
            down(slot)
            advanceEventTime(LONG_PRESS)
            up()
        }
        rule.waitForIdle()
        assertEquals(
            listOf<DraftSchedule>(DraftSchedule.Timed(at(monday, 14 * 60), at(monday, 15 * 60), zone)),
            actions.drafts
        )
    }

    @Test
    fun whileEditingIsPausedAHoldStartsNoDragOrDrawAndTheBoxDoesNotFlip() {
        actions.editable = false
        show()
        val start = centreOf("Lunch with Ana, ")
        rule.onNodeWithTag(SCREEN).performTouchInput {
            down(start)
            advanceEventTime(LONG_PRESS)
            moveTo(start + Offset(0f, 62 * density))
            up()
        }
        val slot = topOf("Lunch with Ana, ") + Offset(0f, 97 * density)
        rule.onNodeWithTag(SCREEN).performTouchInput {
            down(slot)
            advanceEventTime(LONG_PRESS)
            up()
        }
        rule.onNodeWithContentDescription("Complete Lunch with Ana").performClick()
        rule.waitForIdle()
        assertEquals(0, actions.writes)
        assertEquals(3, actions.pausedNotices)
        rule.onNodeWithContentDescription("Complete Lunch with Ana").assertExists()
        // A tap still opens the (read-only) editor.
        rule.onNodeWithContentDescription("Lunch with Ana, ", substring = true).performClick()
        rule.waitForIdle()
        assertEquals(listOf(RecordingActions.Open("lunch", null)), actions.opened)
    }

    @Test
    fun theSameDragExtendsTheDraft() {
        show()
        val slot = topOf("Lunch with Ana, ") + Offset(0f, 97 * density)
        rule.onNodeWithTag(SCREEN).performTouchInput {
            down(slot)
            advanceEventTime(LONG_PRESS)
            moveTo(slot + Offset(0f, 60 * density))
            moveTo(slot + Offset(0f, 100 * density))
            up()
        }
        rule.waitForIdle()
        // From the slot's 14:00 to past 15:47, ceiled to 16:00.
        assertEquals(
            listOf<DraftSchedule>(DraftSchedule.Timed(at(monday, 14 * 60), at(monday, 16 * 60), zone)),
            actions.drafts
        )
    }

    @Test
    fun aTapOnAnEmptyAllDayCellDraftsAnAllDayTask() {
        show(firstDay = monday.plusDays(1))
        val cell = rule.onNodeWithContentDescription("Tuesday 24 November").fetchSemanticsNode().boundsInRoot
        rule.onNodeWithTag(SCREEN).performTouchInput { click(Offset(cell.center.x, cell.bottom + 20 * density)) }
        rule.waitForIdle()
        val tuesday = monday.plusDays(1)
        assertEquals(listOf<DraftSchedule>(DraftSchedule.AllDay(tuesday, tuesday)), actions.drafts)
    }

    @Test
    fun aBarDraggedOneDayOverMovesInTheHeader() {
        show(CalendarViewKind.WEEK)
        // Near the bar's end: its start is the checkbox's (a week's column is narrow).
        val bar = rule.onNodeWithContentDescription(
            "Pick up the parcel, ",
            substring = true
        ).fetchSemanticsNode().boundsInRoot
        val start = Offset(bar.right - 4 * density, bar.center.y)
        val wednesday = rule.onNodeWithContentDescription("Wednesday 25 November").fetchSemanticsNode().boundsInRoot
        rule.onNodeWithTag(SCREEN).performTouchInput {
            down(start)
            advanceEventTime(LONG_PRESS)
            moveTo(start + Offset(wednesday.width / 2, 0f))
            moveTo(start + Offset(wednesday.width, 0f))
            up()
        }
        rule.waitForIdle()
        val thursday = monday.plusDays(3)
        val move = actions.headerMoves.single()
        assertEquals("parcel", move.task)
        assertEquals(Schedule.AllDay(thursday.toIso(), thursday.toIso()), move.schedule)
        assertEquals(thursday, move.place.day)
        assertEquals(1, actions.writes)
    }

    @Test
    fun aBarDraggedAboveAnotherOfItsDayReordersThemAndItsGhostFollows() {
        val wednesday = monday.plusDays(2)
        show(firstDay = wednesday)
        val offsite = boundsOf("Team offsite, ")
        val parcel = boundsOf("Pick up the parcel, ")
        assertTrue(parcel.top > offsite.top, "the parcel starts below the offsite")
        val start = Offset(parcel.center.x, parcel.center.y)
        val above = Offset(start.x, offsite.top + 2 * density)
        rule.onNodeWithTag(SCREEN).performTouchInput {
            down(start)
            advanceEventTime(LONG_PRESS)
            moveTo(start - Offset(0f, 8 * density))
            moveTo(above)
        }
        rule.waitForIdle()
        // The ghost stands in the first lane, allowed (owner 2026-11-24: a refused ghost read as "cannot reorder").
        val ghost = rule.onNodeWithTag(GHOST_TAG).fetchSemanticsNode().boundsInRoot
        assertTrue(kotlin.math.abs(ghost.top - offsite.top) < 4 * density, "ghost ${ghost.top} vs ${offsite.top}")
        rule.onNodeWithTag(SCREEN).performTouchInput { up() }
        rule.waitForIdle()
        val move = actions.headerMoves.single()
        assertEquals("parcel", move.task)
        assertEquals(null, move.schedule)
        assertEquals(wednesday, move.place.day)
        assertEquals(null, move.place.after)
        assertTrue(move.key != null)
    }

    @Test
    fun aCardDroppedInTheAllDayLanesTakesAPlaceAmongTheDaysBars() {
        show()
        val start = centreOf("Lunch with Ana, ")
        val passport = boundsOf("Renew passport, ")
        val below = Offset(start.x, passport.bottom + 14 * density)
        rule.onNodeWithTag(SCREEN).performTouchInput {
            down(start)
            advanceEventTime(LONG_PRESS)
            moveTo(start - Offset(0f, 30 * density))
            moveTo(below)
            up()
        }
        rule.waitForIdle()
        val move = actions.headerMoves.single()
        assertEquals("lunch", move.task)
        assertEquals(Schedule.AllDay(monday.toIso(), monday.toIso()), move.schedule)
        assertEquals(monday, move.place.day)
        assertEquals("passport", move.place.after)
        assertTrue(move.key != null)
        assertEquals(1, actions.writes)
    }

    @Test
    fun switchingToWeekShowsSevenDaysFromTheWeeksStart() {
        show(firstDay = monday.plusDays(2))
        rule.onNodeWithText("Day").performClick()
        rule.waitForIdle()
        rule.onNodeWithContentDescription("Week").performClick()
        rule.waitForIdle()
        rule.onNodeWithContentDescription("Monday 23 November, today").assertIsDisplayed()
        rule.onNodeWithContentDescription("Sunday 29 November").assertIsDisplayed()
        val last = actions.states.last()
        assertEquals(CalendarViewKind.WEEK, last.view.view)
        assertEquals(monday, last.firstDay)
    }

    @Test
    @org.robolectric.annotation.Config(qualifiers = "ru")
    fun inRussianTheViewChipAndItsMenuAreRussianAndSwitchByKind() {
        show()
        rule.onNodeWithText("День").assertExists()
        rule.onNodeWithContentDescription("Поиск").assertExists()
        rule.onNodeWithText("День").performClick()
        rule.waitForIdle()
        // The counts are named with Russian plurals.
        rule.onNodeWithContentDescription("2 дня").assertExists()
        rule.onNodeWithContentDescription("5 дней").assertExists()
        rule.onNodeWithContentDescription("Неделя").performClick()
        rule.waitForIdle()
        assertEquals(CalendarViewKind.WEEK, actions.states.last().view.view)
        rule.onNodeWithText("Неделя").assertExists()
    }

    @Test
    fun todayBringsTodayBack() {
        show(firstDay = monday.plusDays(10))
        rule.onAllNodesWithTag(NOW_LINE_TAG).fetchSemanticsNodes().let { assertEquals(0, it.size) }
        rule.onNodeWithText("Today").performClick()
        rule.waitForIdle()
        rule.onNodeWithContentDescription("Monday 23 November, today").assertIsDisplayed()
        assertEquals(monday, actions.states.last().firstDay)
    }

    @Test
    fun aSwipeSettlesOnADayEdge() {
        show()
        val cell = rule.onNodeWithContentDescription("Monday 23 November, today").fetchSemanticsNode().boundsInRoot
        rule.onNodeWithTag(SCREEN).performTouchInput {
            swipeLeft(startX = cell.right - 4 * density, endX = cell.right - cell.width * 0.7f, durationMillis = 900)
        }
        rule.waitForIdle()
        assertEquals(monday.plusDays(1), actions.states.last().firstDay)
        val tuesday = rule.onNodeWithContentDescription("Tuesday 24 November").fetchSemanticsNode().boundsInRoot
        assertEquals(cell.left, tuesday.left, 1f)
    }

    @Test
    fun aFastFlickInThreeDaysTurnsExactlyThreeDays() {
        show(CalendarViewKind.DAYS)
        val cell = rule.onNodeWithContentDescription("Tuesday 24 November").fetchSemanticsNode().boundsInRoot
        rule.onNodeWithTag(SCREEN).performTouchInput {
            swipeLeft(startX = cell.right, endX = cell.left - cell.width * 0.2f, durationMillis = 60)
        }
        rule.waitForIdle()
        // Owner 2026-11-24: a flick in 3 days ran on uncontrolled; it turns the days shown (spec §8.2).
        assertEquals(monday.plusDays(3), actions.states.last().firstDay)
    }

    @Test
    fun aHoldOnACardWhileTheRibbonStillMovesDragsTheCardNotTheRibbon() {
        // Owner 2026-11-24 (phone): a card held right after a swipe lifted, but the same drag scrolled the ribbon
        // and the card stayed on its day. A touch on a moving ribbon starts its drag at once, and the ribbon is the
        // calendar's ancestor: the hold must win it back.
        show(CalendarViewKind.DAYS, firstDay = monday.minusDays(1))
        val cell = rule.onNodeWithContentDescription("Monday 23 November, today").fetchSemanticsNode().boundsInRoot
        rule.mainClock.autoAdvance = false
        rule.onNodeWithTag(SCREEN).performTouchInput {
            swipeLeft(startX = cell.right, endX = cell.right - cell.width * 0.3f, durationMillis = 40)
        }
        rule.mainClock.advanceTimeByFrame()
        rule.mainClock.advanceTimeByFrame()
        val start = centreOf("Lunch with Ana, ")
        val col = rule.onNodeWithContentDescription("Monday 23 November, today").fetchSemanticsNode().boundsInRoot.width
        rule.onNodeWithTag(SCREEN).performTouchInput { down(start) }
        rule.mainClock.advanceTimeBy(LONG_PRESS)
        for (i in 1..10) {
            rule.onNodeWithTag(SCREEN).performTouchInput { moveTo(start + Offset(col * i / 10f, 0f)) }
            rule.mainClock.advanceTimeByFrame()
        }
        rule.mainClock.advanceTimeBy(1_000)
        rule.onNodeWithTag(SCREEN).performTouchInput { up() }
        rule.mainClock.autoAdvance = true
        rule.waitForIdle()
        assertEquals(
            listOf(
                RecordingActions.Reschedule(
                    "lunch",
                    null,
                    Schedule.Timed(at(monday.plusDays(1), 12 * 60 + 30), at(monday.plusDays(1), 13 * 60 + 30), zone.id)
                )
            ),
            actions.rescheduled
        )
    }

    @Test
    fun aVerticalDragRightAfterASwipeScrollsTheHoursAtOnceAndTheDaysStillLandOnAPage() {
        // Owner 2026-11-30 (POCO M6 Pro): after a swipe to the next day, scrolling the hours did nothing for half a
        // second to a second. A new touch during the ribbon's settle must scroll the hours at once, and the days still
        // land on a whole page (never between days).
        show(scrollMinute = 8 * 60)
        val cell = rule.onNodeWithContentDescription("Monday 23 November, today").fetchSemanticsNode().boundsInRoot
        val grid = rule.onNodeWithTag(SCREEN).fetchSemanticsNode().boundsInRoot
        rule.mainClock.autoAdvance = false
        rule.onNodeWithTag(SCREEN).performTouchInput {
            swipeLeft(startX = cell.right - 4 * density, endX = cell.right - cell.width * 0.4f, durationMillis = 60)
        }
        // ~50 ms later, while the settle still runs, a slow vertical drag up (the hours scroll down).
        repeat(3) { rule.mainClock.advanceTimeByFrame() }
        val start = Offset(cell.center.x, grid.top + grid.height * 0.75f)
        val dy = 160 * density
        rule.onNodeWithTag(SCREEN).performTouchInput { down(start) }
        rule.mainClock.advanceTimeByFrame()
        for (i in 1..16) {
            rule.onNodeWithTag(SCREEN).performTouchInput { moveTo(start - Offset(0f, dy * i / 16f)) }
            rule.mainClock.advanceTimeByFrame()
        }
        // Held still before the lift: no vertical fling adds to the drag.
        rule.mainClock.advanceTimeBy(300)
        rule.onNodeWithTag(SCREEN).performTouchInput { up() }
        rule.mainClock.autoAdvance = true
        rule.waitForIdle()
        val last = actions.states.last()
        assertEquals(monday.plusDays(1), last.firstDay)
        val tuesday = rule.onNodeWithContentDescription("Tuesday 24 November").fetchSemanticsNode().boundsInRoot
        assertEquals(cell.left, tuesday.left, 1f)
        // The drag (less the touch slop) scrolled the hours: at the default zoom 1 dp per minute.
        val scrolled = (checkNotNull(last.scrollMinute) - 8 * 60) * last.view.pxPerMin.toFloat()
        assertTrue(scrolled > 160 - 20, "the hours scrolled by the drag: $scrolled dp")
    }

    @Test
    fun aPinchZoomsTheTimeAxisWithinItsBounds() {
        show()
        val c = centreOf("Lunch with Ana, ")
        rule.onNodeWithTag(SCREEN).performTouchInput {
            pinch(
                c - Offset(0f, 20 * density),
                c - Offset(0f, 60 * density),
                c + Offset(0f, 20 * density),
                c + Offset(0f, 60 * density)
            )
        }
        rule.waitForIdle()
        val zoomed = actions.states.last().view.pxPerMin
        assertTrue(zoomed > 1.0, "zoomed in: $zoomed")
        rule.onNodeWithTag(SCREEN).performTouchInput {
            pinch(
                c - Offset(0f, 5 * density),
                c - Offset(0f, 300 * density),
                c + Offset(0f, 5 * density),
                c + Offset(0f, 300 * density)
            )
        }
        rule.waitForIdle()
        assertEquals(MAX_PX_PER_MIN, actions.states.last().view.pxPerMin)
        assertEquals(0, actions.writes)
    }

    @Test
    fun aDragRecomposesNoCard() {
        show()
        val start = centreOf("Lunch with Ana, ")
        rule.onNodeWithTag(SCREEN).performTouchInput {
            down(start)
            advanceEventTime(LONG_PRESS)
            moveTo(start + Offset(0f, 2 * density))
        }
        rule.waitForIdle()
        val lifted = probe.cards
        for (i in 1..12) {
            rule.onNodeWithTag(SCREEN).performTouchInput { moveTo(start + Offset(0f, i * 8 * density)) }
            rule.mainClock.advanceTimeByFrame()
        }
        rule.waitForIdle()
        assertEquals(lifted, probe.cards, "card compositions during the drag")
        rule.onNodeWithTag(SCREEN).performTouchInput { up() }
        rule.waitForIdle()
        assertEquals(1, actions.rescheduled.size)
    }

    @Test
    fun theSearchButtonAsksForSearch() {
        show()
        rule.onNodeWithContentDescription("Search").performClick()
        rule.waitForIdle()
        assertEquals(1, actions.searches)
    }

    private companion object {
        const val SCREEN = "calendar"
        const val LONG_PRESS = 700L
    }
}

private fun assertEquals(expected: Float, actual: Float, tolerance: Float) {
    assertTrue(kotlin.math.abs(expected - actual) <= tolerance, "expected $expected, got $actual")
}
