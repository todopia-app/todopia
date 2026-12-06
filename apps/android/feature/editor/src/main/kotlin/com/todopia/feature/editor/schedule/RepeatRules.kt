// Port of web/src/lib/widgets/schedule/repeat-rules.ts: the repeat section's rule edits, pure functions from a rule to
// the rule a choice makes (the names the section shows are the UI's string resources). A rule is always the canonical
// subset of `:model` `recurrence`: `formatRule` of a result parses back to it. BY parts are optional there, a rule
// without them takes them from the series' start, which `explicit` writes out.
package com.todopia.feature.editor.schedule

import com.todopia.core.daysInMonth
import com.todopia.model.recurrence.Freq
import com.todopia.model.recurrence.Nth
import com.todopia.model.recurrence.Rule
import com.todopia.model.recurrence.formatRule
import java.time.DayOfWeek
import java.time.LocalDate

/** The presets the repeat menu offers; [CUSTOM] is "none of them", [NONE] "does not repeat". */
internal enum class PresetKey {
    NONE,
    DAILY,
    WEEKLY,
    WEEKDAYS,
    MONTHLY_DAY,
    MONTHLY_NTH,
    MONTHLY_LAST,
    MONTHLY_LASTDAY,
    YEARLY,
    CUSTOM
}

internal class PanelPreset(val key: PresetKey, val rule: Rule)

/** How the end of a rule is chosen (one at a time: a COUNT and an UNTIL exclude each other). */
internal sealed interface RuleEnd {
    data object Never : RuleEnd

    data class On(val date: LocalDate) : RuleEnd

    data class After(val n: Int) : RuleEnd
}

/** What a start date says: its weekday, day of the month, month, and how far into the month its weekday falls. */
internal class StartParts(val weekday: DayOfWeek, val day: Int, val month: Int, val ordinal: Int, val last: Boolean)

internal fun startParts(start: LocalDate) = StartParts(
    weekday = start.dayOfWeek,
    day = start.dayOfMonth,
    month = start.monthValue,
    ordinal = (start.dayOfMonth + 6) / 7,
    last = start.dayOfMonth + 7 > daysInMonth(start.year, start.monthValue)
)

private val WEEKDAYS = listOf(
    DayOfWeek.MONDAY,
    DayOfWeek.TUESDAY,
    DayOfWeek.WEDNESDAY,
    DayOfWeek.THURSDAY,
    DayOfWeek.FRIDAY
)

private const val MAX_INTERVAL = 99
private const val MAX_COUNT = 999
private const val LAST = -1
private const val LAST_DAY_FROM = 29
private const val FIFTH = 5

/** The presets for a start: the palette's, plus the monthly choices the start allows. */
internal fun panelPresets(start: LocalDate): List<PanelPreset> {
    val s = startParts(start)
    val out = mutableListOf(
        PanelPreset(PresetKey.DAILY, Rule(Freq.DAILY)),
        PanelPreset(PresetKey.WEEKLY, Rule(Freq.WEEKLY, byDay = listOf(s.weekday))),
        PanelPreset(PresetKey.WEEKDAYS, Rule(Freq.WEEKLY, byDay = WEEKDAYS)),
        PanelPreset(PresetKey.MONTHLY_DAY, Rule(Freq.MONTHLY, monthDay = s.day))
    )
    if (s.ordinal < FIFTH) {
        out.add(PanelPreset(PresetKey.MONTHLY_NTH, Rule(Freq.MONTHLY, nth = Nth(s.ordinal, s.weekday))))
    }
    if (s.last) out.add(PanelPreset(PresetKey.MONTHLY_LAST, Rule(Freq.MONTHLY, nth = Nth(LAST, s.weekday))))
    if (s.day >= LAST_DAY_FROM) out.add(PanelPreset(PresetKey.MONTHLY_LASTDAY, Rule(Freq.MONTHLY, monthDay = LAST)))
    out.add(PanelPreset(PresetKey.YEARLY, Rule(Freq.YEARLY, month = s.month, monthDay = s.day)))
    return out
}

/** The rule with the BY parts a simple one leaves to the start written out: what a due-mode rule carries, and what a comparison needs. */
internal fun explicit(r: Rule, start: LocalDate): Rule {
    val s = startParts(start)
    return when (r.freq) {
        Freq.WEEKLY -> if (r.byDay == null) r.copy(byDay = listOf(s.weekday)) else r
        Freq.MONTHLY -> if (r.nth == null && r.monthDay == null) r.copy(monthDay = s.day) else r
        Freq.YEARLY -> if (r.month == null) r.copy(month = s.month, monthDay = s.day) else r
        Freq.DAILY -> r
    }
}

/** The end dropped: a preset is a cadence, a rule with an end is still on it. */
private fun cadence(r: Rule): String = formatRule(r.copy(count = null, until = null))

/** The preset the rule is (its end ignored), [PresetKey.CUSTOM] when it is none. */
internal fun presetKeyOf(rule: Rule, start: LocalDate): PresetKey {
    val own = cadence(explicit(rule, start))
    return panelPresets(start).firstOrNull { cadence(it.rule) == own }?.key ?: PresetKey.CUSTOM
}

/** Completion mode takes only the interval and the end: the BY parts go. */
internal fun simplify(rule: Rule): Rule =
    rule.copy(byDay = null, nth = null, monthDay = null, month = null, wkst = null)

/** One end at a time; a count stays in 1..999. */
internal fun withEnd(rule: Rule, end: RuleEnd): Rule {
    val rest = rule.copy(count = null, until = null)
    return when (end) {
        RuleEnd.Never -> rest
        is RuleEnd.On -> rest.copy(until = end.date)
        is RuleEnd.After -> rest.copy(count = end.n.coerceIn(1, MAX_COUNT))
    }
}

/** The interval (1..99) and, optionally, the unit; another unit drops the parts of the old one (the start gives the new ones). */
internal fun withInterval(rule: Rule, n: Int, freq: Freq? = null): Rule {
    val interval = n.coerceIn(1, MAX_INTERVAL)
    return if (freq == null ||
        freq == rule.freq
    ) {
        rule.copy(interval = interval)
    } else {
        simplify(rule).copy(freq = freq, interval = interval)
    }
}

/** The weekly days (sorted, unique; none keeps the rule). `wkst` is written only where it matters and is not Monday. */
internal fun withWeekdays(rule: Rule, days: Collection<DayOfWeek>, weekStart: Int): Rule {
    val byDay = days.distinct().sortedBy { it.value }
    if (byDay.isEmpty()) return rule
    val out = rule.copy(byDay = byDay, wkst = null)
    return if (rule.interval > 1 && byDay.size >= 2 && weekStart != 1) {
        out.copy(wkst = DayOfWeek.of(weekStart.coerceIn(1, 7)))
    } else {
        out
    }
}

internal enum class MonthlyKind { DAY, NTH, LAST_WEEKDAY, LAST }

/**
 * The monthly choice from the start: DAY its day of the month, NTH its weekday's ordinal (the last one for a fifth),
 * LAST_WEEKDAY its weekday's last one, LAST the month's last day.
 */
internal fun withMonthly(rule: Rule, kind: MonthlyKind, start: LocalDate): Rule {
    val s = startParts(start)
    val rest = rule.copy(nth = null, monthDay = null)
    return when (kind) {
        MonthlyKind.DAY -> rest.copy(monthDay = s.day)
        MonthlyKind.NTH -> rest.copy(nth = Nth(if (s.ordinal < FIFTH) s.ordinal else LAST, s.weekday))
        MonthlyKind.LAST_WEEKDAY -> rest.copy(nth = Nth(LAST, s.weekday))
        MonthlyKind.LAST -> rest.copy(monthDay = LAST)
    }
}

/** One radio of the custom form's monthly choice; [day] / [nth] carry what the label names. */
internal class MonthlyChoice(val kind: MonthlyKind, val day: Int?, val nth: Nth?, val checked: Boolean)

/**
 * The custom form's monthly radios. The chosen one is labelled from the rule (a start the rule moved does not rename
 * it); the others from the start, each offered when the start allows it: the weekday's ordinal up to the fourth, its
 * last one when it is the month's last, the last day.
 */
internal fun monthlyChoices(rule: Rule, start: LocalDate): List<MonthlyChoice> {
    val s = startParts(start)
    val n = rule.nth?.n
    val out = mutableListOf<MonthlyChoice>()
    val day = rule.monthDay?.takeIf { it > 0 } ?: s.day
    out.add(MonthlyChoice(MonthlyKind.DAY, day, null, rule.nth == null && rule.monthDay != LAST))
    if (rule.nth != null && n != null && n > 0) {
        out.add(MonthlyChoice(MonthlyKind.NTH, null, rule.nth, true))
    } else if (s.ordinal < FIFTH) {
        out.add(MonthlyChoice(MonthlyKind.NTH, null, Nth(s.ordinal, s.weekday), false))
    }
    if (n == LAST && rule.nth != null) {
        out.add(MonthlyChoice(MonthlyKind.LAST_WEEKDAY, null, rule.nth, true))
    } else if (s.last) {
        out.add(MonthlyChoice(MonthlyKind.LAST_WEEKDAY, null, Nth(LAST, s.weekday), false))
    }
    out.add(MonthlyChoice(MonthlyKind.LAST, null, null, rule.monthDay == LAST))
    return out
}

/**
 * The string a repeat change writes: a due-mode rule carries every BY part (the start gives them, so a unit switch
 * writes `FREQ=WEEKLY;BYDAY=MO`, not a bare `FREQ=WEEKLY`) and the week start where it matters; a completion-mode rule
 * is the simple form. Null clears the repeat (`""`).
 */
internal fun rruleToWrite(next: Rule?, completion: Boolean, start: LocalDate, weekStart: Int): String {
    if (next == null) return ""
    var out = next
    if (!completion) {
        out = explicit(out, start)
        val days = out.byDay
        if (out.freq == Freq.WEEKLY && days != null) out = withWeekdays(out, days, weekStart)
    }
    return formatRule(out)
}
