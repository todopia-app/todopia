package com.todopia.feature.reminders

import com.todopia.model.reminders.OccurrenceStart
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.util.Locale
import kotlin.test.Test
import kotlin.test.assertEquals

/** The cases of `web/src/sw/notification.test.ts`, in the device's zone. */
internal class ReminderTextTest {
    private val words = ReminderWords("Today", "Tomorrow", "Untitled task")
    private val berlin = ZoneId.of("Europe/Berlin")
    private val now = Instant.parse("2026-11-23T10:00:00Z") // Mon 23 Nov, 11:00 in Berlin

    private fun timed(iso: String): OccurrenceStart {
        val at = Instant.parse(iso)
        return OccurrenceStart.Timed(at.atZone(berlin).toLocalDate(), at, at.plusSeconds(3600))
    }

    private fun label(
        start: OccurrenceStart,
        hour12: Boolean = true,
        zone: ZoneId = berlin,
        locale: Locale = Locale.US
    ) = ReminderText.whenLabel(start, now, zone, hour12, locale, words)

    @Test
    fun aTimedStartTodayIsJustTheTimeInTheDevicesZone() {
        assertEquals("12:00 PM", label(timed("2026-11-23T11:00:00Z")))
        assertEquals("12:00", label(timed("2026-11-23T11:00:00Z"), hour12 = false))
        assertEquals("8:30 PM", label(timed("2026-11-23T19:30:00Z")))
    }

    @Test
    fun aTimedStartTomorrowIsPrecededByTomorrow() {
        assertEquals("Tomorrow 9:00 AM", label(timed("2026-11-24T08:00:00Z")))
    }

    @Test
    fun aTimedStartLaterIsPrecededByTheWeekdayAndDate() {
        assertEquals("Fri 27 Nov 9:00 AM", label(timed("2026-11-27T08:00:00Z")))
        assertEquals("Fri 27 Nov 09:00", label(timed("2026-11-27T08:00:00Z"), hour12 = false))
    }

    @Test
    fun theDayIsTheDevicesNotTheSeriesZone() {
        // Tue 00:30 in Berlin is Mon 18:30 in New York: the label follows the zone given.
        val start = timed("2026-11-23T23:30:00Z")
        assertEquals("Tomorrow 12:30 AM", label(start))
        assertEquals("6:30 PM", label(start, zone = ZoneId.of("America/New_York")))
    }

    @Test
    fun anAllDayStartIsTodayTomorrowOrTheDate() {
        assertEquals("Today", label(OccurrenceStart.AllDay(LocalDate.parse("2026-11-23"))))
        assertEquals("Tomorrow", label(OccurrenceStart.AllDay(LocalDate.parse("2026-11-24"))))
        assertEquals("Fri 27 Nov", label(OccurrenceStart.AllDay(LocalDate.parse("2026-11-27"))))
    }

    @Test
    fun theDateFollowsTheLocale() {
        val ru = label(OccurrenceStart.AllDay(LocalDate.parse("2026-11-27")), locale = Locale.forLanguageTag("ru"))
        assertEquals("пт 27 нояб.", ru)
    }

    @Test
    fun theTitleIsTheTaskAndTheWhen() {
        assertEquals("Call mum · 12:00 PM", ReminderText.title("Call mum", "12:00 PM", words))
    }

    @Test
    fun aBlankTitleReadsUntitledTask() {
        assertEquals("Untitled task · Today", ReminderText.title("", "Today", words))
        assertEquals("Untitled task · Today", ReminderText.title("  ", "Today", words))
    }
}
