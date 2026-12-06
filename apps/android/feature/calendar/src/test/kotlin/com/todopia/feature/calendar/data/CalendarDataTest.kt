package com.todopia.feature.calendar.data

import androidx.test.ext.junit.runners.AndroidJUnit4
import com.todopia.core.atWallTime
import com.todopia.core.epochDayInt
import com.todopia.feature.calendar.CalendarPreviewData
import com.todopia.model.store.MapPlannerReader
import com.todopia.ui.theme.ListHue
import com.todopia.ui.theme.Priority
import java.util.Locale
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNotNull
import kotlin.test.assertSame
import kotlin.test.assertTrue
import org.junit.runner.RunWith

/** Robolectric: the builds are `android.os.Trace` sections. */
@RunWith(AndroidJUnit4::class)
class CalendarDataTest {
    private val zone = CalendarPreviewData.ZONE
    private val monday = CalendarPreviewData.TODAY.epochDayInt
    private val now = atWallTime(CalendarPreviewData.TODAY, 10 * 60 + 40, zone)

    private fun data(titleCase: Boolean = false, celebrations: Boolean = true, hour12: Boolean = true) = CalendarData(
        DataKey(zone, monday, hour12, titleCase, celebrations, Locale.US),
        now,
        ItemLabels(", upcoming occurrence", ", repeats", "Untitled task")
    )

    @Test
    fun aDaysCardsCarryTheirCascadeTimesAndNames() {
        val day = data().day(CalendarPreviewData.reader(), monday)
        val review = assertNotNull(day.card("design-review"))
        val oneOnOne = assertNotNull(day.card("one-on-one"))
        assertEquals(0, review.column)
        assertEquals(1, oneOnOne.column)
        assertEquals(2, oneOnOne.columns)
        assertEquals("10:00", review.start)
        assertEquals("11:30 AM", review.end)
        assertEquals("Design review, Mon 23 Nov, 10:00–11:30 AM", review.label)
        assertEquals(Priority.High, review.look.priority)
        assertEquals(ListHue.Blue, review.look.hue)
        // Later columns draw on top.
        assertTrue(day.cards.indexOf(review) < day.cards.indexOf(oneOnOne))
    }

    @Test
    fun aTwentyFourHourClockKeepsBothEnds() {
        val review = assertNotNull(data(hour12 = false).day(CalendarPreviewData.reader(), monday).card("design-review"))
        assertEquals("Design review, Mon 23 Nov, 10:00–11:30", review.label)
    }

    @Test
    fun aRepeatingTasksLaterDaysAreVirtualOccurrences() {
        val d = data()
        val tuesday = d.day(CalendarPreviewData.reader(), monday + 1)
        val standup = assertNotNull(tuesday.card("standup/2026-11-24"))
        assertTrue(standup.state.virtual)
        assertEquals("standup", standup.task)
        assertEquals("2026-11-24", standup.occ)
        assertEquals("Stand-up, Tue 24 Nov, 9:00–9:15 AM, upcoming occurrence", standup.label)
        val own = assertNotNull(d.day(CalendarPreviewData.reader(), monday).card("standup"))
        assertEquals("2026-11-23", own.occ)
        assertTrue(own.look.repeats)
    }

    @Test
    fun doneAndWontDoTasksAreFlaggedAndTheDaysProgressLeavesWontDoOut() {
        val d = data()
        val r = CalendarPreviewData.reader()
        assertTrue(assertNotNull(d.day(r, monday).card("gym")).state.done)
        val tuesday = d.day(r, monday + 1)
        assertTrue(assertNotNull(tuesday.card("dentist")).state.wontDo)
        // Tuesday: the report, the course and the stand-up's occurrence; the dentist (won't do) is in neither number.
        assertEquals(3, tuesday.progress.total)
        assertEquals(0, tuesday.progress.done)
    }

    @Test
    fun subtasksShowAsARingOnlyWithCelebrations() {
        val r = CalendarPreviewData.reader()
        val on = assertNotNull(data().day(r, monday).card("plan-trip")).look
        assertEquals(1, on.subtasksDone)
        assertEquals(3, on.subtasksTotal)
        assertEquals(0, assertNotNull(data(celebrations = false).day(r, monday).card("plan-trip")).look.subtasksTotal)
    }

    @Test
    fun titleCaseIsDisplayOnly() {
        val look = data(titleCase = true).look(CalendarPreviewData.reader(), "report")
        assertEquals("Write The Quarterly Report", look.title)
    }

    @Test
    fun theHeaderPlacesBarsAcrossTheWindowAndACrossMidnightFlight() {
        val header = data().header(CalendarPreviewData.reader(), monday - 1, monday + 7)
        val offsite = assertNotNull(header.bar("offsite"))
        assertEquals(2, offsite.span)
        assertEquals(3, offsite.startCol)
        val flight = assertNotNull(header.bar("flight"))
        assertEquals("10:00 PM", flight.time)
        assertEquals(1, header.bars.count { it.key == "parcel" })
        val clipped = data().header(CalendarPreviewData.reader(), monday + 3, monday + 3)
        assertTrue(assertNotNull(clipped.bar("offsite")).clippedStart)
    }

    @Test
    fun anUnchangedDayIsTheSameObjectAtTheNextRevision() {
        val d = data()
        val first = d.day(CalendarPreviewData.reader(revision = 1), monday)
        val next = d.day(CalendarPreviewData.reader(revision = 2), monday)
        assertSame(first, next)
        val header = d.header(CalendarPreviewData.reader(revision = 1), monday, monday + 6)
        assertSame(header, d.header(CalendarPreviewData.reader(revision = 2), monday, monday + 6))
    }

    @Test
    fun aReorderMovesTheBarsLanesWhileAScrollKeepsThem() {
        val d = data()
        val wednesday = monday + 2
        val before = d.header(CalendarPreviewData.reader(revision = 1), monday, monday + 6)
        assertEquals(0, before.bar("offsite")?.lane)
        assertEquals(1, before.bar("parcel")?.lane)
        // The parcel ordered first in its day (a key, the unkeyed offsite after it): at the next revision it leads.
        val r = CalendarPreviewData.reader(revision = 2)
        val keyed = MapPlannerReader(
            lists = r.lists,
            tasks = r.tasks + ("parcel" to r.tasks.getValue("parcel").copy(header_sort_key = "a0")),
            settings = r.settings,
            revision = 2
        )
        val after = d.header(keyed, monday, monday + 6)
        assertEquals(0, after.bar("parcel")?.lane)
        assertEquals(1, after.bar("offsite")?.lane)
        // A window moved a day while the ribbon scrolls keeps every bar's lane.
        val moved = d.header(keyed, monday + 1, monday + 7)
        assertEquals(0, moved.bar("parcel")?.lane)
        assertEquals(wednesday, moved.bar("parcel")?.from)
    }

    @Test
    fun aMissingTaskReadsAsUntitled() {
        assertEquals("Untitled task", data().look(MapPlannerReader(), "gone").title)
    }
}
