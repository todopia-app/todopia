// Port of web/src/lib/core/time.ts (parseTime, formatTime, formatTimeRange, formatHour, formatDay, formatWeekday,
// formatMonth, formatMonthSpan, localeWeekStart, localeHour12). The web names days and months in English from Intl;
// here they come from java.time for the given Locale (en-US reads as the web: "Mon 16 Nov", "November 2026").
package com.todopia.core

import java.time.LocalDate
import java.time.chrono.IsoChronology
import java.time.format.DateTimeFormatterBuilder
import java.time.format.FormatStyle
import java.time.format.TextStyle
import java.time.temporal.WeekFields
import java.util.Locale

/** The clock style: the preference `user_settings.time_format` (UNSPECIFIED follows the locale). */
enum class HourCycle {
    H12,
    H24,
    LOCALE
    ;

    fun is12(locale: Locale): Boolean = when (this) {
        H12 -> true
        H24 -> false
        LOCALE -> localeHour12(locale)
    }
}

/** Whether the locale shows a 12-hour clock (its short time pattern uses `h` or `K`). */
fun localeHour12(locale: Locale): Boolean {
    val pattern = DateTimeFormatterBuilder.getLocalizedDateTimePattern(
        null,
        FormatStyle.SHORT,
        IsoChronology.INSTANCE,
        locale
    )
    var quoted = false
    for (c in pattern) {
        if (c == '\'') {
            quoted = !quoted
        } else if (!quoted && (c == 'h' || c == 'K')) {
            return true
        }
    }
    return false
}

/** First day of the week of the locale as an ISO weekday (1 Monday ... 7 Sunday). */
fun localeWeekStart(locale: Locale): Int = WeekFields.of(locale).firstDayOfWeek.value

private val TIME_INPUT = Regex("""^(\d{1,2})(?::(\d{2})|(\d{2}))?\s*(am|pm)?$""")

/**
 * A typed time as a minute of day: `9`, `930`, `9:30`, `21:30`, `9:30pm`, `12am`. Null when it is not a time of day
 * (`24:00`, `abc`, `9:60`, `13pm`).
 */
fun parseTime(s: String): Int? {
    val m = TIME_INPUT.matchEntire(s.trim().lowercase(Locale.ROOT)) ?: return null
    var hour = m.groupValues[1].toInt()
    val minuteText = m.groupValues[2].ifEmpty { m.groupValues[3] }
    val min = if (minuteText.isEmpty()) 0 else minuteText.toInt()
    val meridiem = m.groupValues[4]
    if (min > 59) return null
    if (meridiem.isNotEmpty()) {
        if (hour < 1 || hour > 12) return null
        hour = hour % 12 + if (meridiem == "pm") 12 else 0
    } else if (hour > 23) {
        return null
    }
    return hour * 60 + min
}

private fun two(n: Int): String = if (n < 10) "0$n" else n.toString()

/**
 * `09:30` or `9:30 AM`, for a whole minute of day 0-1440; throws [IllegalArgumentException] outside it. 1440 is the
 * end of the day (a time-range end): `24:00`, or `12:00 AM` on a 12-hour clock (which has no 24). The meridiem is
 * the English "AM" / "PM" of the web.
 */
fun formatTime(minute: Int, hour12: Boolean): String {
    require(minute in 0..1440) { "invalid minute of day: $minute" }
    val h = minute / 60
    val mm = two(minute % 60)
    if (!hour12) return "${two(h)}:$mm"
    return "${if (h % 12 == 0) 12 else h % 12}:$mm ${if (h % 24 < 12) "AM" else "PM"}"
}

/** A time range's two ends as a calendar card shows them. */
data class TimeRange(val start: String, val end: String)

/**
 * A time range's two ends as a calendar card shows them: on a 12-hour clock the start drops its AM / PM when the
 * end has the same one ("2:00-10:15 AM", as Google and Apple Calendar), so a narrow card fits it on one line;
 * "11:00 AM-1:00 PM" keeps both. A 24-hour clock has nothing to drop.
 */
fun formatTimeRange(start: Int, end: Int, hour12: Boolean): TimeRange {
    val from = formatTime(start, hour12)
    val to = formatTime(end, hour12)
    if (!hour12 || from.takeLast(2) != to.takeLast(2)) return TimeRange(from, to)
    return TimeRange(from.dropLast(3), to)
}

/** An hour line's label (the calendar's gutter): "1 AM" / "12 PM" on a 12-hour clock, "13:00" on a 24-hour one. */
fun formatHour(hour: Int, hour12: Boolean): String {
    require(hour in 0..24) { "invalid hour: $hour" }
    if (!hour12) return "${two(hour)}:00"
    return "${if (hour % 12 == 0) 12 else hour % 12} ${if (hour % 24 < 12) "AM" else "PM"}"
}

/** An hour line's label as the calendar's gutter shows it: the [figure] and, only for noon and midnight, its [period]. */
data class GutterHour(val figure: String, val period: String?)

/**
 * The calendar gutter's label of [hour] (web `Calendar.svelte`, owner 2026-11-30: a column of "AM" / "PM" capitals was
 * noise): on a 12-hour clock the bare figure, its period kept for noon and midnight alone; on a 24-hour clock "13:00".
 */
fun gutterHour(hour: Int, hour12: Boolean): GutterHour {
    val label = formatHour(hour, hour12)
    if (!hour12) return GutterHour(label, null)
    val figure = label.substringBefore(' ')
    return GutterHour(figure, if (hour % 12 == 0) label.substringAfter(' ') else null)
}

/** The style of [formatDay]: `short` "16", `date` "16 Nov", `chip` "Mon 16 Nov", `header` "Mon 16". */
enum class DayStyle { SHORT, DATE, CHIP, HEADER }

private fun weekdayName(isoWeekday: Int, locale: Locale): String =
    java.time.DayOfWeek.of(isoWeekday).getDisplayName(TextStyle.SHORT, locale)

private fun monthName(month: Int, locale: Locale): String =
    java.time.Month.of(month).getDisplayName(TextStyle.SHORT, locale)

private fun longMonthName(month: Int, locale: Locale): String =
    java.time.Month.of(month).getDisplayName(TextStyle.FULL_STANDALONE, locale)

fun formatDay(d: LocalDate, style: DayStyle, locale: Locale): String = when (style) {
    DayStyle.SHORT -> d.dayOfMonth.toString()
    DayStyle.HEADER -> "${weekdayName(d.dayOfWeek.value, locale)} ${d.dayOfMonth}"
    DayStyle.DATE -> "${d.dayOfMonth} ${monthName(d.monthValue, locale)}"
    DayStyle.CHIP -> "${weekdayName(d.dayOfWeek.value, locale)} ${d.dayOfMonth} ${monthName(d.monthValue, locale)}"
}

/** `Mon` ... `Sun` for an ISO weekday (1 Monday ... 7 Sunday); throws [IllegalArgumentException] outside it. */
fun formatWeekday(isoWeekday: Int, locale: Locale): String {
    require(isoWeekday in 1..7) { "invalid ISO weekday: $isoWeekday" }
    return weekdayName(isoWeekday, locale)
}

/** `November 2026`, from the full month name; [month] is 1-12, else [IllegalArgumentException]. */
fun formatMonth(year: Int, month: Int, locale: Locale): String {
    require(month in 1..12) { "invalid month: $month" }
    return "${longMonthName(month, locale)} $year"
}

/**
 * The months of the epoch days [from] ... [to] (inclusive), for the calendar's toolbar: `November 2026`,
 * `November - December 2026`, or `December 2026 - January 2027` across a year (an en dash). Only the first and the
 * last month are named.
 */
fun formatMonthSpan(from: Int, to: Int, locale: Locale): String {
    val a = civilOfEpochDay(from)
    val b = civilOfEpochDay(maxOf(from, to))
    if (a.year == b.year && a.month == b.month) return formatMonth(a.year, a.month, locale)
    if (a.year == b.year) return "${longMonthName(a.month, locale)} – ${formatMonth(b.year, b.month, locale)}"
    return "${formatMonth(a.year, a.month, locale)} – ${formatMonth(b.year, b.month, locale)}"
}
