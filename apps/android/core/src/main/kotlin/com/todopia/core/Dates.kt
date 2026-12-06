// Port of web/src/lib/core/time.ts (the civil-date helpers)
package com.todopia.core

import java.time.LocalDate

// Days from civil and its inverse: integer arithmetic of the proleptic Gregorian calendar (H. Hinnant's
// algorithms), so a conversion allocates nothing. The calendar layout converts per task per frame; `model.recurrence`
// expands rules on them. Epoch days are Ints (days since 1970-01-01), as the web's numbers.

/** A civil date; [month] 1-12. */
data class Civil(val year: Int, val month: Int, val day: Int)

/**
 * The epoch day (days since 1970-01-01) of a civil date. No validation: the day is linear, so day 0 is the last
 * day of the previous month and day 32 runs into the next one.
 */
fun epochDayOfCivil(year: Int, month: Int, day: Int): Int {
    val y = if (month <= 2) year - 1 else year
    val era = Math.floorDiv(y, 400)
    val yoe = y - era * 400
    val doy = (153 * (month + (if (month > 2) -3 else 9)) + 2) / 5 + day - 1
    val doe = yoe * 365 + yoe / 4 - yoe / 100 + doy
    return era * 146097 + doe - 719468
}

/** The year of an epoch day. */
fun yearOfEpochDay(n: Int): Int = civilOfEpochDay(n).year

/** The civil date of an epoch day. */
fun civilOfEpochDay(n: Int): Civil {
    val z = n + 719468
    val era = Math.floorDiv(z, 146097)
    val doe = z - era * 146097
    val yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365
    val doy = doe - (365 * yoe + yoe / 4 - yoe / 100)
    val mp = (5 * doy + 2) / 153
    val day = doy - (153 * mp + 2) / 5 + 1
    val month = if (mp < 10) mp + 3 else mp - 9
    return Civil(yoe + era * 400 + (if (month <= 2) 1 else 0), month, day)
}

/** The ISO weekday (1 Monday ... 7 Sunday) of an epoch day; 1970-01-01 is a Thursday (4). */
fun weekdayOfEpochDay(n: Int): Int = Math.floorMod(n + 3, 7) + 1

private val MONTH_DAYS = intArrayOf(31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31)

/** The number of days of a month (1-12) of the proleptic Gregorian calendar. */
fun daysInMonth(year: Int, month: Int): Int {
    if (month != 2) return MONTH_DAYS[month - 1]
    return if (year % 4 == 0 && (year % 100 != 0 || year % 400 == 0)) 29 else 28
}

private fun two(n: Int): String = if (n < 10) "0$n" else n.toString()

/** `YYYY-MM-DD` of an epoch day (years 0-9999). */
fun isoOfEpochDay(n: Int): String {
    val c = civilOfEpochDay(n)
    return "${c.year.toString().padStart(4, '0')}-${two(c.month)}-${two(c.day)}"
}

private fun digits(s: String, from: Int, to: Int): Int {
    var v = 0
    for (i in from until to) {
        val d = s[i] - '0'
        if (d !in 0..9) return -1
        v = v * 10 + d
    }
    return v
}

/** The epoch day of a real `YYYY-MM-DD` date; null when `s` is not one (`2026-02-31` is not February 3rd). */
fun epochDayOfIso(s: String): Int? {
    if (s.length != 10 || s[4] != '-' || s[7] != '-') return null
    val year = digits(s, 0, 4)
    val month = digits(s, 5, 7)
    val day = digits(s, 8, 10)
    if (year < 0 || month < 0 || day < 0) return null
    val n = epochDayOfCivil(year, month, day)
    val c = civilOfEpochDay(n)
    return if (c.year == year && c.month == month && c.day == day) n else null
}

/** [epochDayOfIso] or an [IllegalArgumentException] (the web's `parseIsoDate` throws `RangeError`). */
fun requireEpochDayOfIso(s: String): Int = requireNotNull(epochDayOfIso(s)) { "invalid ISO date: $s" }

/** The epoch day of the date (Int: years beyond +-5.8 million do not occur). */
val LocalDate.epochDayInt: Int get() = toEpochDay().toInt()

fun localDateOfEpochDay(n: Int): LocalDate = LocalDate.ofEpochDay(n.toLong())

/** `YYYY-MM-DD` (years 0-9999), as stored in `Task.start_date`. */
fun LocalDate.toIso(): String = isoOfEpochDay(epochDayInt)

/** The date of a stored `YYYY-MM-DD`; null when it is not a real date. */
fun parseIsoDate(s: String): LocalDate? = epochDayOfIso(s)?.let(::localDateOfEpochDay)
