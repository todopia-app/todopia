// Port of web/src/lib/core/time.ts (atWallTime, localDay, minuteOfDay, wallClock, isZoneName) and of
// server/internal/planner/series/wall.go (AtWall).
package com.todopia.core

import java.time.Instant
import java.time.LocalDate
import java.time.LocalDateTime
import java.time.LocalTime
import java.time.ZoneId
import java.time.ZonedDateTime
import java.time.zone.ZoneRulesException
import java.util.concurrent.ConcurrentHashMap

// An IANA name as the server accepts it (Go's `time.LoadLocation` knows it): never "Local", an offset such as
// "+01:00" or an empty id.
private fun matchesIanaGrammar(s: String): Boolean {
    if (s.isEmpty() || !(s[0] in 'A'..'Z' || s[0] in 'a'..'z')) return false
    var segmentStart = 0
    for (i in s.indices) {
        val c = s[i]
        if (c == '/') {
            if (i == segmentStart || i == s.length - 1) return false
            segmentStart = i + 1
        } else if (!(c in 'A'..'Z' || c in 'a'..'z' || c in '0'..'9' || c == '_' || c == '+' || c == '-')) {
            return false
        }
    }
    return true
}

/**
 * The zone a stored `tz` / `user_settings.timezone` names, or null: the server's grammar (an IANA region name,
 * never "Local", an offset, "Z" or a `UTC+1` form) and a region this device's tzdata knows.
 */
fun zoneOf(name: String): ZoneId? {
    val known = zones[name]
    if (known != null) return known as? ZoneId
    val zone = resolveZone(name)
    // Names come from synced rows (a handful of zones): a flood of garbage names only starts the cache over.
    if (zones.size >= ZONE_CACHE_MAX) zones.clear()
    zones[name] = zone ?: NoZone
    return zone
}

/**
 * [zoneOf]'s answers by name: `ZoneId.getAvailableZoneIds()` copies the tzdata's ~600 names into a new set on every
 * call and `ZoneId.of` parses the rules, so the calendar and the reminders (a zone per timed task, per revision) ask
 * once per name. The tzdata does not change while the process runs.
 */
private val zones = ConcurrentHashMap<String, Any>()

/** A name [zoneOf] refused (a map cannot hold null). */
private object NoZone

private const val ZONE_CACHE_MAX = 512

private fun resolveZone(name: String): ZoneId? {
    if (name == "Local" || !matchesIanaGrammar(name) || name !in ZoneId.getAvailableZoneIds()) return null
    return try {
        ZoneId.of(name)
    } catch (_: ZoneRulesException) {
        null
    }
}

/** Whether [zone] is a name the server accepts for `user_settings.timezone` (spelled as the tzdata spells it). */
fun isZoneName(zone: String): Boolean = zoneOf(zone) != null

/** The calendar day of an instant on the wall clock of [zone]. */
fun localDay(i: Instant, zone: ZoneId): LocalDate = i.atZone(zone).toLocalDate()

/** Minutes since local midnight on the wall clock of [zone], 0-1439. */
fun minuteOfDay(i: Instant, zone: ZoneId): Int {
    val z = i.atZone(zone)
    return z.hour * 60 + z.minute
}

/** The wall clock of a zone at an instant: the epoch day and the minute of that day (0-1439). */
data class WallClock(val day: Int, val minute: Int)

fun wallClock(i: Instant, zone: ZoneId): WallClock {
    val z = i.atZone(zone)
    return WallClock(epochDayOfCivil(z.year, z.monthValue, z.dayOfMonth), z.hour * 60 + z.minute)
}

/**
 * The instant at which the wall clock of [zone] shows [minute] (0-1440) on [day]. A time in a spring-forward gap
 * moves forward by the gap's length, a repeated one takes the earlier instant (Temporal's `"compatible"`,
 * `ZonedDateTime.ofLocal` without a preferred offset).
 */
fun atWallTime(day: LocalDate, minute: Int, zone: ZoneId): Instant {
    val wall = LocalDateTime.of(day, LocalTime.MIDNIGHT).plusMinutes(minute.toLong())
    return ZonedDateTime.ofLocal(wall, zone, null).toInstant()
}

fun atWallTime(epochDay: Int, minute: Int, zone: ZoneId): Instant =
    atWallTime(localDateOfEpochDay(epochDay), minute, zone)
