// Port of web/src/lib/model/recurrence.ts (matches, nextDate, addInterval) and of
// server/internal/planner/recurrence/expand.go (Matches, Next, AddInterval)
package com.todopia.model.recurrence

import com.todopia.core.civilOfEpochDay
import com.todopia.core.daysInMonth
import com.todopia.core.epochDayInt
import com.todopia.core.epochDayOfCivil
import com.todopia.core.weekdayOfEpochDay

// Epoch days (Int, days since 1970-01-01 on the series' wall clock) in and out, integer arithmetic over `:core`'s
// civil helpers, so the calendar expands every series without a date object. Both sides (web, server) are bound by
// proto/testdata/recurrence/expand.json, as is this port.

/** Give up after this many periods (only 29 Feb with a large interval or a far UNTIL gets near it). */
const val MAX_PERIODS = 1000

private fun mod(a: Int, n: Int) = Math.floorMod(a, n)

private fun Rule.wkstValue(): Int = (wkst?.value ?: 1)

// A rule without its BY parts takes them from the anchor, as RFC 5545 takes them from DTSTART:
// weekly on the anchor's weekday, monthly on its day, yearly on its month and day.

/** The epoch day of the first day of [n]'s week, weeks starting on [wkst]. */
private fun weekStart(n: Int, wkst: Int) = n - mod(weekdayOfEpochDay(n) - wkst, 7)

/** The rule's date in a month (epoch day of the 1st, its length), null when the month has none. */
private fun Rule.dayInMonth(first: Int, dim: Int, anchorDay: Int): Int? {
    if (nth != null) {
        val weekday = nth.weekday.value
        if (nth.n > 0) return first + mod(weekday - weekdayOfEpochDay(first), 7) + (nth.n - 1) * 7
        val last = first + dim - 1
        return last - mod(weekdayOfEpochDay(last) - weekday, 7)
    }
    val md = monthDay ?: anchorDay
    if (md == -1) return first + dim - 1
    return if (md <= dim) first + md - 1 else null
}

/** Whether [day] is a date of the rule whose phase is anchored at [anchor] (COUNT / UNTIL / exdates ignored). */
fun matches(r: Rule, anchor: Int, day: Int): Boolean = when (r.freq) {
    Freq.DAILY -> mod(day - anchor, r.interval) == 0

    Freq.WEEKLY -> {
        val wd = weekdayOfEpochDay(day)
        val ok = if (r.byDay == null) wd == weekdayOfEpochDay(anchor) else r.byDay.any { it.value == wd }
        ok && mod((weekStart(day, r.wkstValue()) - weekStart(anchor, r.wkstValue())) / 7, r.interval) == 0
    }

    Freq.MONTHLY -> {
        val c = civilOfEpochDay(day)
        val a = civilOfEpochDay(anchor)
        mod(c.year * 12 + c.month - (a.year * 12 + a.month), r.interval) == 0 &&
            r.dayInMonth(day - c.day + 1, daysInMonth(c.year, c.month), a.day) == day
    }

    Freq.YEARLY -> {
        val c = civilOfEpochDay(day)
        val a = civilOfEpochDay(anchor)
        mod(c.year - a.year, r.interval) == 0 && c.month == (r.month ?: a.month) && c.day == (r.monthDay ?: a.day)
    }
}

/**
 * The first rule date strictly after [after] (phase anchored at [anchor], UNTIL applied, COUNT and exdates ignored);
 * null when none. Steps by periods (days, weeks, months, years by the interval), checking each period's candidates;
 * gives up after [MAX_PERIODS] periods.
 */
fun nextDate(r: Rule, anchor: Int, after: Int): Int? {
    val until = r.until?.epochDayInt ?: Int.MAX_VALUE
    val iv = r.interval
    fun within(d: Int): Int? = if (d <= until) d else null
    when (r.freq) {
        Freq.DAILY -> return within(after + 1 + mod(anchor - after - 1, iv))

        Freq.WEEKLY -> {
            val wkst = r.wkstValue()
            // Offsets from the week's first day, as a bit set, scanned in week order.
            var offsets = 0
            if (r.byDay == null) {
                offsets = 1 shl mod(weekdayOfEpochDay(anchor) - wkst, 7)
            } else {
                for (d in r.byDay) offsets = offsets or (1 shl mod(d.value - wkst, 7))
            }
            var w = weekStart(after + 1, wkst)
            w += mod(weekStart(anchor, wkst) - w, 7 * iv)
            var i = 0
            while (i < MAX_PERIODS && w <= until) {
                for (o in 0 until 7) if (offsets and (1 shl o) != 0 && w + o > after) return within(w + o)
                i++
                w += 7 * iv
            }
            return null
        }

        Freq.MONTHLY -> {
            val a = civilOfEpochDay(anchor)
            val c = civilOfEpochDay(after)
            var mi = c.year * 12 + c.month - 1
            mi += mod(a.year * 12 + a.month - 1 - mi, iv)
            for (i in 0 until MAX_PERIODS) {
                val year = Math.floorDiv(mi, 12)
                val month = mi - year * 12 + 1
                val first = epochDayOfCivil(year, month, 1)
                if (first > until) return null
                val d = r.dayInMonth(first, daysInMonth(year, month), a.day)
                if (d != null && d > after) return within(d)
                mi += iv
            }
            return null
        }

        Freq.YEARLY -> {
            val a = civilOfEpochDay(anchor)
            val month = r.month ?: a.month
            val md = r.monthDay ?: a.day
            // Years are compared with UNTIL's year, so a period that has no date costs no epoch day.
            val untilYear = if (r.until == null) Int.MAX_VALUE else r.until.year
            var year = civilOfEpochDay(after).year
            year += mod(a.year - year, iv)
            var i = 0
            while (i < MAX_PERIODS && year <= untilYear) {
                if (md <= daysInMonth(year, month)) { // 29 February in a common year has no date
                    val d = epochDayOfCivil(year, month, md)
                    if (d > after) return within(d)
                }
                i++
                year += iv
            }
            return null
        }
    }
}

/** The completion-mode next start: [day] plus the interval, months / years clamped to the month's end. */
fun addInterval(r: Rule, day: Int): Int = when (r.freq) {
    Freq.DAILY -> day + r.interval

    Freq.WEEKLY -> day + 7 * r.interval

    Freq.MONTHLY, Freq.YEARLY -> {
        val c = civilOfEpochDay(day)
        val mi = c.year * 12 + c.month - 1 + (if (r.freq == Freq.MONTHLY) r.interval else 12 * r.interval)
        val year = Math.floorDiv(mi, 12)
        val month = mi - year * 12 + 1
        epochDayOfCivil(year, month, minOf(c.day, daysInMonth(year, month)))
    }
}
