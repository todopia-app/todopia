package com.todopia.core

import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertSame
import kotlin.test.assertTrue

// Port of the zone cases of web/src/lib/core/time.test.ts and server/internal/planner/series/wall_test.go
class WallTest {
    private val berlin = ZoneId.of("Europe/Berlin")

    private fun at(s: String) = Instant.parse(s)

    @Test
    fun localDayOfAnInstantDependsOnTheZone() {
        val i = at("2026-11-15T23:30:00Z")
        assertEquals(LocalDate.of(2026, 11, 16), localDay(i, berlin))
        assertEquals(LocalDate.of(2026, 11, 15), localDay(i, ZoneId.of("America/New_York")))
    }

    @Test
    fun wallClockAgreesWithLocalDayAndMinuteOfDayAlsoAroundTheDstChanges() {
        val bases = listOf("2026-03-28T00:00:00Z", "2026-10-24T00:00:00Z", "2026-11-15T20:00:00Z").map {
            Instant.parse(it)
        }
        for (zone in listOf("Europe/Berlin", "America/New_York", "Australia/Lord_Howe", "Asia/Kolkata")) {
            val z = ZoneId.of(zone)
            for (base in bases) {
                for (k in 0 until 4 * 24 * 3) {
                    val i = base.plusSeconds(k * 15L * 60)
                    assertEquals(WallClock(localDay(i, z).epochDayInt, minuteOfDay(i, z)), wallClock(i, z), "$zone $i")
                }
            }
        }
    }

    @Test
    fun atWallTimeInTheSpringForwardGapResolvesCompatibly() {
        val i = atWallTime(LocalDate.of(2026, 3, 29), 150, berlin)
        // 02:30 does not exist; "compatible" moves it forward to 03:30 CEST.
        assertEquals(at("2026-03-29T01:30:00Z"), i)
        assertEquals(210, minuteOfDay(i, berlin))
    }

    @Test
    fun atWallTimeInTheFallBackOverlapTakesTheEarlierInstant() {
        assertEquals(at("2026-10-25T00:30:00Z"), atWallTime(LocalDate.of(2026, 10, 25), 150, berlin))
    }

    @Test
    fun atWallTimeOfAnOrdinaryTimeRoundTripsThroughMinuteOfDay() {
        val ny = ZoneId.of("America/New_York")
        val i = atWallTime(LocalDate.of(2026, 11, 16), 570, ny)
        assertEquals(at("2026-11-16T14:30:00Z"), i)
        assertEquals(570, minuteOfDay(i, ny))
        assertEquals(LocalDate.of(2026, 11, 16), localDay(i, ny))
    }

    @Test
    fun atWallTimeAtMinute1440IsTheNextLocalMidnight() {
        val i = atWallTime(LocalDate.of(2026, 11, 16), 1440, berlin)
        assertEquals(LocalDate.of(2026, 11, 17), localDay(i, berlin))
        assertEquals(0, minuteOfDay(i, berlin))
    }

    @Test
    fun minuteOfDayIsTheWallClockAcrossTheFallBackNightInBerlin() {
        fun m(s: String) = minuteOfDay(at(s), berlin)
        assertEquals(30, m("2026-10-24T22:30:00Z")) // 00:30 CEST on the 25th
        assertEquals(2 * 60 + 30, m("2026-10-25T00:30:00Z")) // 02:30 CEST
        assertEquals(2 * 60 + 30, m("2026-10-25T01:30:00Z")) // 02:30 CET, the repeated hour
        assertEquals(3 * 60, m("2026-10-25T02:00:00Z")) // 03:00 CET
        assertEquals(23 * 60 + 59, m("2026-10-25T22:59:00Z"))
    }

    // The server's TestAtWall table (wall_test.go): a gap moves forward by its length, an overlap the earlier instant.
    private data class Case(val zone: String, val date: String, val minute: Int, val want: String)

    @Test
    fun atWallTimeMatchesTheServersTable() {
        val cases =
            listOf(
                Case("Europe/Berlin", "2026-03-29", 150, "2026-03-29T01:30:00Z"), // gap 02:00-03:00 -> 03:30 CEST
                Case("Europe/Berlin", "2026-10-25", 150, "2026-10-25T00:30:00Z"), // overlap -> the earlier (CEST)
                Case("America/New_York", "2026-03-08", 150, "2026-03-08T07:30:00Z"), // gap -> 03:30 EDT
                Case("America/New_York", "2026-11-01", 90, "2026-11-01T05:30:00Z"), // overlap -> the earlier (EDT)
                Case("Australia/Lord_Howe", "2026-10-04", 135, "2026-10-03T15:45:00Z"), // 30-minute gap -> 02:45 +11
                // 30-minute overlap -> the earlier (+11)
                Case("Australia/Lord_Howe", "2026-04-05", 105, "2026-04-04T14:45:00Z"),
                Case("Asia/Kolkata", "2026-03-29", 150, "2026-03-28T21:00:00Z"), // no DST
                Case("Europe/Berlin", "2026-03-29", 120, "2026-03-29T01:00:00Z"), // the gap's first minute
                Case("Europe/Berlin", "2026-03-29", 180, "2026-03-29T01:00:00Z"), // the first minute after the gap
                Case("Europe/Berlin", "2026-10-25", 120, "2026-10-25T00:00:00Z"), // the overlap's first minute, earlier
                Case("Europe/Berlin", "2026-10-25", 180, "2026-10-25T02:00:00Z"), // after the overlap
                Case("Europe/Berlin", "2026-11-23", 600, "2026-11-23T09:00:00Z"),
                Case("Europe/Berlin", "2026-11-23", 1440, "2026-11-23T23:00:00Z"), // minute 1440 is the next midnight
                Case("UTC", "2026-11-23", 0, "2026-11-23T00:00:00Z"),
                // 45-minute zone, gap 02:45-03:45 -> forward 1 h
                Case("Pacific/Chatham", "2026-09-27", 165, "2026-09-26T14:00:00Z"),
                Case("Pacific/Chatham", "2026-09-27", 180, "2026-09-26T14:15:00Z"),
                // overlap 02:45-03:45 -> the earlier
                Case("Pacific/Chatham", "2026-04-05", 165, "2026-04-04T13:00:00Z"),
                Case("Pacific/Chatham", "2026-04-05", 225, "2026-04-04T15:00:00Z")
            )
        for (c in cases) {
            assertEquals(
                Instant.parse(c.want),
                atWallTime(LocalDate.parse(c.date), c.minute, ZoneId.of(c.zone)),
                "${c.zone} ${c.date} +${c.minute} min"
            )
        }
    }

    @Test
    fun zoneOfAcceptsAnIanaNameTheServerAccepts() {
        for (ok in listOf("Europe/Berlin", "UTC", "America/Argentina/Buenos_Aires", "Etc/GMT+5", "Asia/Kolkata")) {
            assertNotNull(zoneOf(ok), ok)
            assertTrue(isZoneName(ok), ok)
        }
    }

    @Test
    fun zoneOfRefusesWhatTheServerRefuses() {
        val bad =
            listOf(
                "Local", "+01:00", "", "Mars/Olympus", "europe/berlin", "Europe/Berlin\n", "Europe//Berlin",
                "./Europe/Berlin", "Europe/../Berlin", "Europe/./Berlin", "Z", "UTC+1", "Europe/"
            )
        for (s in bad) {
            assertNull(zoneOf(s), s)
            assertFalse(isZoneName(s), s)
        }
    }

    @Test
    fun zoneOfAnswersEveryAskOfANameAlike() {
        // Asked per task and per revision: the answers come from a cache and never change.
        assertSame(zoneOf("Europe/Berlin"), zoneOf("Europe/Berlin"))
        assertEquals(ZoneId.of("Asia/Kolkata"), zoneOf("Asia/Kolkata"))
        repeat(2) { assertNull(zoneOf("Mars/Olympus")) }
    }
}
