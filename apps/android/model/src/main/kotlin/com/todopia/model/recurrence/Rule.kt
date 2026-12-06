// Port of web/src/lib/model/recurrence.ts (parseRule, formatRule, isSimple) and of
// server/internal/planner/recurrence/recurrence.go (Parse, String, Simple)
package com.todopia.model.recurrence

import com.todopia.core.daysInMonth
import com.todopia.core.epochDayOfIso
import com.todopia.core.localDateOfEpochDay
import java.time.DayOfWeek
import java.time.LocalDate

enum class Freq(val token: String) {
    DAILY("DAILY"),
    WEEKLY("WEEKLY"),
    MONTHLY("MONTHLY"),
    YEARLY("YEARLY")
}

/** The n-th weekday of the month: [n] 1-4, or -1 = the last. */
data class Nth(val n: Int, val weekday: DayOfWeek)

/**
 * A repeat rule of the canonical RRULE subset (ADR 0017). Null means "absent": a rule without BY parts takes its
 * weekday, day or month from the anchor (RFC 5545's DTSTART).
 */
data class Rule(
    val freq: Freq,
    /** 1-99. */
    val interval: Int = 1,
    /** Weekly: the weekdays, ascending, unique. */
    val byDay: List<DayOfWeek>? = null,
    /** Monthly: the n-th weekday of the month. */
    val nth: Nth? = null,
    /** Monthly or yearly: the day of the month (1-31, or -1 = the last day; yearly 1-31 only). */
    val monthDay: Int? = null,
    /** Yearly: the month (1-12). */
    val month: Int? = null,
    /** Weekly, interval > 1, two or more days: the week start. */
    val wkst: DayOfWeek? = null,
    /** 1-999. */
    val count: Int? = null,
    /** Inclusive. */
    val until: LocalDate? = null
) {
    /** Whether completion mode accepts it: no `byDay` / `nth` / `monthDay` / `month`. */
    val isSimple: Boolean get() = byDay == null && nth == null && monthDay == null && month == null

    /** The canonical string. Expects a valid rule: [parseRule] of the result is then the same rule. */
    fun format(): String = formatRule(this)
}

/** The result of reading a stored rule: the rule, or why it is not in the canonical subset. */
sealed interface RuleParse {
    data class Ok(val rule: Rule) : RuleParse

    data class Refused(val reason: String) : RuleParse
}

private val CODES = listOf("MO", "TU", "WE", "TH", "FR", "SA", "SU")
private val PARTS = setOf("FREQ", "INTERVAL", "BYDAY", "BYMONTHDAY", "BYMONTH", "WKST", "COUNT", "UNTIL")
private val NTH_DAY = Regex("""^(-1|[1-4])(MO|TU|WE|TH|FR|SA|SU)$""")

private fun code(d: DayOfWeek) = CODES[d.value - 1]

private fun weekdayOf(s: String): DayOfWeek? = CODES.indexOf(s).takeIf { it >= 0 }?.let { DayOfWeek.of(it + 1) }

/** An integer as written (sign and digits only, up to 4); the canonical check rejects leading zeros. */
private fun int(s: String?): Int? {
    if (s == null || s.isEmpty() || s.length > 5) return null
    val digits = if (s[0] == '-') s.drop(1) else s
    if (digits.isEmpty() || digits.length > 4 || digits.any { it !in '0'..'9' }) return null
    return s.toInt()
}

/** The weekly days as written: sorted and unique. */
private fun daysOf(r: Rule): List<DayOfWeek> = (r.byDay ?: emptyList()).distinct().sortedBy { it.value }

/** WKST is written only where it changes the dates: weekly, interval > 1, two or more days, not Monday. */
private fun wkstApplies(r: Rule) =
    (r.wkst ?: DayOfWeek.MONDAY) != DayOfWeek.MONDAY && r.freq == Freq.WEEKLY && r.interval > 1 && daysOf(r).size >= 2

private fun refused(reason: String): RuleParse = RuleParse.Refused(reason)

/** The canonical string's rule, or null: [parseRuleResult] without the reason. */
fun parseRule(s: String): Rule? = (parseRuleResult(s) as? RuleParse.Ok)?.rule

/**
 * Reads the canonical string (parts in order `FREQ;INTERVAL;BYDAY;BYMONTHDAY;BYMONTH;WKST;COUNT;UNTIL`, upper case,
 * no spaces, no leading zeros, no default written out: no `INTERVAL=1`, no `WKST=MO`). `BY` parts are optional (a
 * simple rule, completion mode); when given, weekly takes weekdays, monthly one of a month day or an ordinal weekday,
 * yearly a month and a month day together (a day the month has in some year: 29 February yes, 30 February no).
 */
fun parseRuleResult(s: String): RuleParse {
    val p = HashMap<String, String>()
    for (part in s.split(";")) {
        val eq = part.indexOf('=')
        if (eq <= 0) return refused("part \"$part\" is not NAME=VALUE")
        val key = part.substring(0, eq)
        if (key !in PARTS) return refused("unknown part \"$key\"")
        if (p.containsKey(key)) return refused("part $key is repeated")
        p[key] = part.substring(eq + 1)
    }
    val freq = Freq.entries.firstOrNull { it.token == p["FREQ"] } ?: return refused("FREQ is missing or unsupported")
    var interval = 1
    if (p.containsKey("INTERVAL")) {
        interval = int(p["INTERVAL"]) ?: return refused("INTERVAL is not an integer")
        if (interval !in 1..99) return refused("INTERVAL must be 1-99")
    }
    val byDayText = p["BYDAY"]
    val monthDay = if (p.containsKey("BYMONTHDAY")) {
        int(p["BYMONTHDAY"])
            ?: return refused("BYMONTHDAY is not an integer")
    } else {
        null
    }
    val month = if (p.containsKey("BYMONTH")) int(p["BYMONTH"]) ?: return refused("BYMONTH is not an integer") else null
    var byDay: List<DayOfWeek>? = null
    var nth: Nth? = null
    var ruleMonthDay: Int? = null
    var ruleMonth: Int? = null
    when (freq) {
        Freq.DAILY ->
            if (byDayText != null || monthDay != null || month != null) return refused("a daily rule takes no BY parts")

        Freq.WEEKLY -> {
            if (monthDay != null || month != null) return refused("a weekly rule takes only BYDAY")
            if (byDayText != null) {
                val days = ArrayList<DayOfWeek>()
                for (c in byDayText.split(",")) {
                    val d = weekdayOf(c) ?: return refused("unknown weekday \"$c\"")
                    if (days.isNotEmpty() &&
                        d.value <= days.last().value
                    ) {
                        return refused("weekdays must be unique, in MO..SU order")
                    }
                    days.add(d)
                }
                byDay = days
            }
        }

        Freq.MONTHLY -> {
            if (month != null) return refused("a monthly rule takes no BYMONTH")
            if (byDayText != null && monthDay != null) return refused("BYMONTHDAY or an ordinal BYDAY, not both")
            if (byDayText != null) {
                val m = NTH_DAY.matchEntire(byDayText) ?: return refused("BYDAY needs one ordinal 1-4 or -1")
                nth = Nth(m.groupValues[1].toInt(), weekdayOf(m.groupValues[2]) ?: return refused("unknown weekday"))
            } else if (monthDay != null) {
                if (!((monthDay in 1..31) || monthDay == -1)) return refused("BYMONTHDAY must be 1-31 or -1")
                ruleMonthDay = monthDay
            }
        }

        Freq.YEARLY -> {
            if (byDayText != null) return refused("a yearly rule takes no BYDAY")
            if ((monthDay == null) !=
                (month == null)
            ) {
                return refused("a yearly rule takes BYMONTH and BYMONTHDAY together")
            }
            if (month != null && monthDay != null) {
                if (!(
                        month in 1..12 && monthDay in 1..daysInMonth(
                            2000,
                            month
                        )
                        )
                ) {
                    return refused("day $monthDay of month $month never occurs")
                }
                ruleMonth = month
                ruleMonthDay = monthDay
            }
        }
    }
    var wkst: DayOfWeek? = null
    if (p.containsKey("WKST")) wkst = weekdayOf(p["WKST"].orEmpty()) ?: return refused("WKST: unknown weekday")
    var count: Int? = null
    if (p.containsKey("COUNT")) {
        count = int(p["COUNT"]) ?: return refused("COUNT is not an integer")
        if (count !in 1..999) return refused("COUNT must be 1-999")
        if (p.containsKey("UNTIL")) return refused("COUNT and UNTIL exclude each other")
    }
    var until: LocalDate? = null
    if (p.containsKey("UNTIL")) {
        val u = p["UNTIL"].orEmpty()
        val day = if (u.length == 8 &&
            u.all { it in '0'..'9' }
        ) {
            epochDayOfIso("${u.substring(0, 4)}-${u.substring(4, 6)}-${u.substring(6)}")
        } else {
            null
        }
        until = localDateOfEpochDay(day ?: return refused("UNTIL \"$u\" is not a date YYYYMMDD"))
    }
    val rule = Rule(freq, interval, byDay, nth, ruleMonthDay, ruleMonth, wkst, count, until)
    val canonical = formatRule(rule)
    return if (canonical == s) RuleParse.Ok(rule) else refused("not canonical (want \"$canonical\")")
}

/**
 * The canonical string: weekdays sorted and unique, WKST only where it applies (never Monday). Expects a valid
 * [Rule] (a non-empty `byDay`, fields in range).
 */
fun formatRule(r: Rule): String {
    val sb = StringBuilder("FREQ=").append(r.freq.token)
    if (r.interval > 1) sb.append(";INTERVAL=").append(r.interval)
    if (r.byDay != null) sb.append(";BYDAY=").append(daysOf(r).joinToString(",") { code(it) })
    if (r.nth != null) sb.append(";BYDAY=").append(r.nth.n).append(code(r.nth.weekday))
    if (r.monthDay != null) sb.append(";BYMONTHDAY=").append(r.monthDay)
    if (r.month != null) sb.append(";BYMONTH=").append(r.month)
    if (wkstApplies(r)) sb.append(";WKST=").append(code(r.wkst ?: DayOfWeek.MONDAY))
    if (r.count != null) sb.append(";COUNT=").append(r.count)
    if (r.until != null) {
        val u = r.until
        sb.append(
            ";UNTIL="
        ).append(u.year.toString().padStart(4, '0')).append(two(u.monthValue)).append(two(u.dayOfMonth))
    }
    return sb.toString()
}

private fun two(n: Int) = if (n < 10) "0$n" else n.toString()
