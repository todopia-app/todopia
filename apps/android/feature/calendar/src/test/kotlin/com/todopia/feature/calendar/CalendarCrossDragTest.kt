package com.todopia.feature.calendar

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.width
import androidx.compose.runtime.MutableState
import androidx.compose.runtime.mutableStateOf
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.test.click
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.swipeUp
import androidx.compose.ui.unit.dp
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.todopia.appponents.PlannerSnapshot
import com.todopia.appponents.drag.DragSurface
import com.todopia.appponents.drag.DragTask
import com.todopia.appponents.drag.DropZone
import com.todopia.appponents.drag.DropZones
import com.todopia.appponents.drag.dropZone
import com.todopia.core.atWallTime
import com.todopia.core.toIso
import com.todopia.feature.calendar.ui.GHOST_TAG
import com.todopia.model.schedule.Schedule
import com.todopia.model.store.MapPlannerReader
import com.todopia.model.view.CalendarViewKind
import com.todopia.model.view.Night
import com.todopia.ui.theme.DopeTheme
import com.todopia.ui.theme.ThemeChoice
import java.time.LocalDate
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNotNull
import kotlin.test.assertTrue
import org.junit.Rule
import org.junit.runner.RunWith
import todopia.sync.v1.Task
import todopia.sync.v1.TaskStatus

/**
 * The calendar on each side of a cross drag (landscape spec §4) and its view switch per window width (§3): a task of the
 * Tasks panel carried over a slot or the all-day lanes, a card carried off onto another surface's zone.
 */
@RunWith(AndroidJUnit4::class)
class CalendarCrossDragTest {
    @get:Rule
    val rule = createComposeRule()

    private val actions = RecordingActions()
    private val zones = DropZones()
    private val zone = CalendarPreviewData.ZONE
    private val monday: LocalDate = CalendarPreviewData.TODAY
    private val density: Float get() = rule.density.density

    /** Another surface's zone (a stand-in for the Tasks panel): records what it is asked. */
    private class FakeZone : DropZone() {
        val calls = mutableListOf<String>()

        override fun over(item: DragTask, local: Offset): Boolean {
            val call = "over:${item.taskId}:${item.occurrence}:${item.repeating}"
            if (calls.lastOrNull() != call) calls += call
            return true
        }

        override fun leave() {
            calls += "leave"
        }

        override fun drop(item: DragTask, local: Offset) {
            calls += "drop:${item.taskId}"
        }
    }

    /** The preview week plus a note ("idea"), which takes no date. */
    private fun snapshot(night: Night? = null): PlannerSnapshot {
        val base = CalendarPreviewData.snapshot()
        val r = base.reader as MapPlannerReader
        val note = Task(
            id = "idea",
            list_id = "list-inbox",
            title = "An idea",
            sort_key = "z",
            status = TaskStatus.TASK_STATUS_NOTE
        )
        val reader = MapPlannerReader(lists = r.lists, tasks = r.tasks + ("idea" to note), settings = r.settings)
        val prefs = if (night == null) base.prefs else base.prefs.copy(night = night)
        return PlannerSnapshot(reader, prefs, base.zone, base.locale, base.now)
    }

    private fun show(
        kind: CalendarViewKind = CalendarViewKind.DAY,
        compact: MutableState<Boolean> = mutableStateOf(false),
        fake: FakeZone? = null,
        night: Night? = null,
        scrollMinute: Int = 8 * 60
    ) {
        val planner = mutableStateOf(snapshot(night))
        val initial = CalendarState.initial()
        val state = CalendarState(initial.view.copy(view = kind), null, scrollMinute)
        rule.setContent {
            DopeTheme(ThemeChoice()) {
                Row(Modifier.fillMaxSize()) {
                    val calendarWidth = if (fake == null) Modifier.fillMaxSize() else Modifier.width(280.dp)
                    Box(calendarWidth.fillMaxHeight()) {
                        CalendarScreen(
                            planner,
                            state,
                            actions,
                            Modifier.testTag(SCREEN),
                            compact = compact.value,
                            zones = zones
                        )
                    }
                    if (fake != null) Box(Modifier.fillMaxSize().dropZone(zones, fake))
                }
            }
        }
        rule.waitForIdle()
    }

    private fun windowCentreOf(description: String): Offset = rule.onNodeWithContentDescription(
        description,
        substring = true
    ).fetchSemanticsNode().boundsInWindow.center

    private fun rootCentreOf(description: String): Offset = rule.onNodeWithContentDescription(
        description,
        substring = true
    ).fetchSemanticsNode().boundsInRoot.center

    private fun row(id: String, title: String) = DragTask(id, null, title, false, DragSurface.TASKS)

    /** The calendar's zone under [window] and the point in its coordinates. */
    private fun zoneAt(window: Offset, item: DragTask): Pair<DropZone, Offset> {
        val z = assertNotNull(zones.zoneAt(window, item, except = null), "no zone at $window")
        return z to assertNotNull(z.toLocal(window))
    }

    private fun at(minute: Int) = atWallTime(monday, minute, zone)

    // ---- A task of the Tasks panel carried over the calendar ---------------------------------------------------

    @Test
    fun aPanelTaskOverASlotShowsAGhostAndDropsTimedWithTheDefaultDuration() {
        show()
        val item = row("trip-hotel", "Book a hotel")
        // Lunch is 12:30–13:30 at 1 dp a minute: its middle plus 130 minutes is 15:10, in the 15:00 slot.
        val (z, local) = zoneAt(windowCentreOf("Lunch with Ana, ") + Offset(0f, 130 * density), item)
        assertTrue(z.over(item, local), "the calendar draws the task")
        rule.waitForIdle()
        assertEquals(1, rule.onAllNodesWithTag(GHOST_TAG).fetchSemanticsNodes().size)
        z.drop(item, local)
        rule.waitForIdle()
        assertEquals(
            listOf(RecordingActions.Reschedule("trip-hotel", null, Schedule.Timed(at(15 * 60), at(16 * 60), zone.id))),
            actions.rescheduled
        )
        assertEquals(1, actions.writes)
        assertEquals(0, rule.onAllNodesWithTag(GHOST_TAG).fetchSemanticsNodes().size)
    }

    @Test
    fun aPanelTaskOverTheAllDayLanesDropsAllDayAmongTheBarsOfThatDay() {
        show()
        val item = row("trip-hotel", "Book a hotel")
        val (z, local) = zoneAt(windowCentreOf("Renew passport, "), item)
        z.over(item, local)
        z.drop(item, local)
        rule.waitForIdle()
        val move = actions.headerMoves.single()
        assertEquals("trip-hotel", move.task)
        assertEquals(Schedule.AllDay(monday.toIso(), monday.toIso()), move.schedule)
        assertEquals(monday, move.place.day)
        assertEquals(1, actions.writes)
    }

    @Test
    fun aPanelTaskThatLeavesTakesItsGhostAwayAndANoteIsRefused() {
        show()
        val item = row("trip-hotel", "Book a hotel")
        val point = windowCentreOf("Lunch with Ana, ") + Offset(0f, 130 * density)
        val (z, local) = zoneAt(point, item)
        z.over(item, local)
        z.leave()
        rule.waitForIdle()
        assertEquals(0, rule.onAllNodesWithTag(GHOST_TAG).fetchSemanticsNodes().size)
        val note = row("idea", "An idea")
        assertFalse(z.over(note, local), "a note takes no date")
        z.drop(note, local)
        rule.waitForIdle()
        assertEquals(0, actions.writes)
    }

    // ---- A task waiting to be placed by a tap (the Tasks screen's swipe) -------------------------------------------

    private fun tap(at: Offset) {
        rule.onNodeWithTag(SCREEN).performTouchInput { click(at) }
        rule.waitForIdle()
    }

    @Test
    fun aTapOnASlotPlacesTheWaitingTaskTimedWithTheDefaultDurationAndEndsThePlacement() {
        show()
        zones.startPlacing(row("trip-hotel", "Book a hotel"))
        // Lunch's middle (13:00) plus 130 minutes is 15:10, in the 15:00 slot.
        tap(rootCentreOf("Lunch with Ana, ") + Offset(0f, 130 * density))
        assertEquals(
            listOf(RecordingActions.Reschedule("trip-hotel", null, Schedule.Timed(at(15 * 60), at(16 * 60), zone.id))),
            actions.rescheduled
        )
        assertEquals(1, actions.writes)
        assertEquals(null, zones.placing)
        assertEquals(0, rule.onAllNodesWithTag(GHOST_TAG).fetchSemanticsNodes().size)
    }

    @Test
    fun aTapOnACardWhilePlacingPlacesTheTaskAtThatTimeInsteadOfOpeningTheCard() {
        show()
        zones.startPlacing(row("trip-hotel", "Book a hotel"))
        tap(rootCentreOf("Lunch with Ana, "))
        assertTrue(actions.opened.isEmpty(), "${actions.opened}")
        // At the slot under the finger, within Lunch (12:30–13:30), the default hour long.
        val placed = actions.rescheduled.single()
        val s = placed.schedule as Schedule.Timed
        assertEquals("trip-hotel", placed.task)
        assertTrue(s.startAt >= at(12 * 60 + 30) && s.startAt < at(13 * 60 + 30), "$s")
        assertEquals(60L, java.time.Duration.between(s.startAt, s.endAt).toMinutes())
    }

    @Test
    fun aTapOnTheAllDayLanesPlacesTheTaskAllDayThatDay() {
        show()
        zones.startPlacing(row("trip-hotel", "Book a hotel"))
        tap(rootCentreOf("Renew passport, "))
        val move = actions.headerMoves.single()
        assertEquals("trip-hotel", move.task)
        assertEquals(Schedule.AllDay(monday.toIso(), monday.toIso()), move.schedule)
        assertEquals(1, actions.writes)
        assertEquals(null, zones.placing)
    }

    @Test
    fun aClosedTaskIsRefusedAndThePlacementEnds() {
        show()
        zones.startPlacing(row("gym", "Gym"))
        tap(rootCentreOf("Lunch with Ana, ") + Offset(0f, 130 * density))
        assertEquals(0, actions.writes)
        assertEquals(null, zones.placing)
    }

    @Test
    fun aHeldPlacementShowsItsGhostWhichTheSameTouchMovesAndTheReleaseDrops() {
        show()
        zones.startPlacing(row("trip-hotel", "Book a hotel"))
        val start = rootCentreOf("Lunch with Ana, ") + Offset(0f, 130 * density)
        rule.onNodeWithTag(SCREEN).performTouchInput { down(start) }
        rule.mainClock.advanceTimeBy(LONG_PRESS)
        rule.waitForIdle()
        assertEquals(1, rule.onAllNodesWithTag(GHOST_TAG).fetchSemanticsNodes().size, "the ghost shows on the hold")
        rule.onNodeWithTag(SCREEN).performTouchInput {
            for (i in 1..10) {
                moveTo(start + Offset(0f, 60 * density * i / 10f))
                advanceEventTime(16)
            }
            up()
        }
        rule.waitForIdle()
        assertEquals(
            listOf(RecordingActions.Reschedule("trip-hotel", null, Schedule.Timed(at(16 * 60), at(17 * 60), zone.id))),
            actions.rescheduled
        )
        assertEquals(null, zones.placing)
    }

    @Test
    fun aScrollWhilePlacingIsTheCalendarsAndThePlacementWaitsOn() {
        show()
        val item = row("trip-hotel", "Book a hotel")
        zones.startPlacing(item)
        rule.onNodeWithTag(SCREEN).performTouchInput { swipeUp() }
        rule.waitForIdle()
        assertEquals(0, actions.writes)
        assertEquals(item, zones.placing)
    }

    // ---- A card carried off the calendar ------------------------------------------------------------------------

    /** Holds the card [description], drags it to [to] in ten steps a frame apart, and lifts. */
    private fun carry(description: String, to: Offset) {
        val start = rootCentreOf(description)
        rule.onNodeWithTag(SCREEN).performTouchInput {
            down(start)
            advanceEventTime(LONG_PRESS)
            for (i in 1..10) {
                moveTo(start + (to - start) * (i / 10f))
                advanceEventTime(16)
            }
            up()
        }
        rule.waitForIdle()
    }

    @Test
    fun aCardCarriedOntoAnotherSurfacesZoneIsHandedToItAndNotRescheduled() {
        val fake = FakeZone()
        show(fake = fake)
        // From the calendar (280 dp of a 360 dp window) into the zone beside it.
        val start = rootCentreOf("Lunch with Ana, ")
        carry("Lunch with Ana, ", Offset(start.x + 150 * density, start.y))
        assertEquals(listOf("over:lunch:null:false", "drop:lunch"), fake.calls)
        assertEquals(0, actions.writes)
        assertEquals(null, zones.session)
    }

    @Test
    fun aRepeatingCardSaysSoToTheZone() {
        val fake = FakeZone()
        show(fake = fake)
        val start = rootCentreOf("Stand-up, Mon")
        carry("Stand-up, Mon", Offset(start.x + 150 * density, start.y))
        assertEquals("over:standup:${monday.toIso()}:true", fake.calls.first())
        assertEquals(0, actions.writes)
    }

    @Test
    fun overAnotherSurfaceTheNightsHoldStopsAndCountsAfreshBackOverTheStrip() {
        // Review fix: a hold left running while the card is over the panel opened the night under it.
        val fake = FakeZone()
        show(fake = fake, night = Night(true, 60, 480), scrollMinute = 0)
        val start = rootCentreOf("Lunch with Ana, ")
        val label = rule.onNodeWithContentDescription("Show night hours", substring = true)
            .fetchSemanticsNode().boundsInRoot
        val strip = Offset(start.x, label.center.y)
        fun opened() = rule.onAllNodes(hasContentDescription("Night starts at", substring = true))
            .fetchSemanticsNodes().isNotEmpty()
        rule.mainClock.autoAdvance = false
        rule.onNodeWithTag(SCREEN).performTouchInput {
            down(start)
            advanceEventTime(LONG_PRESS)
            moveTo(start + Offset(0f, -40 * density))
            moveTo(strip)
        }
        rule.mainClock.advanceTimeBy(400)
        rule.onNodeWithTag(SCREEN).performTouchInput { moveTo(Offset(start.x + 150 * density, strip.y)) }
        rule.mainClock.advanceTimeBy(800)
        assertFalse(opened(), "no open over the panel")
        rule.onNodeWithTag(SCREEN).performTouchInput { moveTo(strip) }
        rule.mainClock.advanceTimeBy(400)
        assertFalse(opened(), "the hold counts afresh back over the strip")
        rule.mainClock.advanceTimeBy(400)
        assertTrue(opened())
        rule.onNodeWithTag(SCREEN).performTouchInput { up() }
        rule.mainClock.autoAdvance = true
        rule.waitForIdle()
    }

    // ---- The view switch per window width -----------------------------------------------------------------------

    @Test
    fun aNarrowWindowOffersOneToThreeDaysAndShowsAStoredWeekAsThreeDays() {
        val compact = mutableStateOf(true)
        show(CalendarViewKind.WEEK, compact)
        // The chip names the days shown; its menu offers 1, 2 and 3 days only.
        rule.onNodeWithText("3 days").performClick()
        rule.waitForIdle()
        rule.onNodeWithContentDescription("Day").assertExists()
        rule.onNodeWithContentDescription("2 days").assertExists()
        assertEquals(0, rule.onAllNodes(hasText("Week")).fetchSemanticsNodes().size, "no Week on a narrow window")
        assertEquals(0, rule.onAllNodes(hasContentDescription("Week")).fetchSemanticsNodes().size)
        assertEquals(0, rule.onAllNodes(hasContentDescription("4 days")).fetchSemanticsNodes().size)
        rule.onNodeWithContentDescription("Day").performClick() // closes the menu with a choice
        rule.waitForIdle()
        assertEquals(CalendarViewKind.DAY, actions.states.last().view.view)
    }

    @Test
    fun aStoredWeekComesBackWhenTheWindowWidens() {
        val compact = mutableStateOf(true)
        show(CalendarViewKind.WEEK, compact)
        rule.onNodeWithText("3 days").assertExists()
        assertEquals(0, rule.onAllNodes(hasContentDescription("Sunday 29 November")).fetchSemanticsNodes().size)
        compact.value = false
        rule.waitForIdle()
        rule.onNodeWithText("Week").assertExists()
        rule.onNodeWithContentDescription("Monday 23 November, today").assertExists()
        rule.onNodeWithContentDescription("Sunday 29 November").assertExists()
    }

    private companion object {
        const val SCREEN = "calendar"
        const val LONG_PRESS = 700L
    }
}
