package com.todopia.app.shell

import com.todopia.model.store.MapPlannerReader
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull
import todopia.sync.v1.ScheduleKind
import todopia.sync.v1.Task

class RevealTest {
    private val zone = ZoneId.of("Europe/Istanbul")

    private val timed = Task(
        id = "t",
        title = "Dentist",
        schedule_kind = ScheduleKind.SCHEDULE_KIND_TIMED,
        start_at = Instant.parse("2026-12-30T06:45:00Z"),
        end_at = Instant.parse("2026-12-30T10:30:00Z"),
        tz = "Europe/Istanbul"
    )
    private val allDay = Task(
        id = "a",
        title = "Rent",
        schedule_kind = ScheduleKind.SCHEDULE_KIND_ALL_DAY,
        start_date = "2026-12-31",
        end_date = "2026-12-31"
    )
    private val undated = Task(id = "u", title = "Someday")
    private val reader = MapPlannerReader(tasks = hashMapOf("t" to timed, "a" to allDay, "u" to undated))

    @Test
    fun aTimedTaskShowsOnItsDayAtItsStart() {
        assertEquals(RevealPlace(LocalDate.of(2026, 12, 30), 9 * 60 + 45), revealPlace(reader, zone, "t", null))
    }

    @Test
    fun anOccurrenceShowsOnItsOwnDay() {
        assertEquals(RevealPlace(LocalDate.of(2027, 1, 6), 9 * 60 + 45), revealPlace(reader, zone, "t", "2027-01-06"))
    }

    @Test
    fun anAllDayTaskShowsOnItsFirstDayWithoutAMinute() {
        assertEquals(RevealPlace(LocalDate.of(2026, 12, 31), null), revealPlace(reader, zone, "a", null))
    }

    @Test
    fun aTaskWithoutADateOrGoneShowsNothing() {
        assertNull(revealPlace(reader, zone, "u", null))
        assertNull(revealPlace(reader, zone, "missing", null))
    }

    @Test
    fun showInCalendarClosesWhatIsOpenAndAsksTheCalendar() {
        val nav = ShellNavigation()
        nav.tab = Tab.Tasks
        nav.open(Overlay.Search)
        nav.openTask("t", null)
        nav.showInCalendar("t", "2027-01-06")
        assertNull(nav.editor)
        assertEquals(emptyList(), nav.overlays.toList())
        assertEquals(Tab.Calendar, nav.tab)
        assertEquals(Reveal("t", "2027-01-06"), nav.reveal)
    }
}
