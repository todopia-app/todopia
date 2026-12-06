// The cases of web/src/lib/widgets/schedule/repeat-rules.test.ts, over the Kotlin port.
package com.todopia.feature.editor.schedule

import com.todopia.model.recurrence.Freq
import com.todopia.model.recurrence.Rule
import com.todopia.model.recurrence.formatRule
import com.todopia.model.recurrence.parseRule
import java.time.DayOfWeek
import java.time.LocalDate
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertSame

class RepeatRulesTest {
    private fun rule(s: String): Rule = checkNotNull(parseRule(s)) { "not a rule: $s" }

    private fun day(s: String): LocalDate = LocalDate.parse(s)

    private fun rrules(start: String) = panelPresets(day(start)).map { it.key to formatRule(it.rule) }

    @Test
    fun aMondayThe16thOffersDayAndNthWeekdayButNoLast() {
        assertEquals(
            listOf(
                PresetKey.DAILY to "FREQ=DAILY",
                PresetKey.WEEKLY to "FREQ=WEEKLY;BYDAY=MO",
                PresetKey.WEEKDAYS to "FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR",
                PresetKey.MONTHLY_DAY to "FREQ=MONTHLY;BYMONTHDAY=16",
                PresetKey.MONTHLY_NTH to "FREQ=MONTHLY;BYDAY=3MO",
                PresetKey.YEARLY to "FREQ=YEARLY;BYMONTHDAY=16;BYMONTH=11"
            ),
            rrules("2026-11-16")
        )
    }

    @Test
    fun aFridayThe30thAlsoOffersTheLastFridayAndTheLastDay() {
        assertEquals(
            listOf(
                PresetKey.MONTHLY_DAY to "FREQ=MONTHLY;BYMONTHDAY=30",
                PresetKey.MONTHLY_LAST to "FREQ=MONTHLY;BYDAY=-1FR",
                PresetKey.MONTHLY_LASTDAY to "FREQ=MONTHLY;BYMONTHDAY=-1",
                PresetKey.YEARLY to "FREQ=YEARLY;BYMONTHDAY=30;BYMONTH=10"
            ),
            rrules("2026-10-30").drop(3)
        )
    }

    @Test
    fun the25thOfA31DayMonthIsBothTheFourthAndTheLastWeekday() {
        assertEquals(
            listOf(
                PresetKey.DAILY,
                PresetKey.WEEKLY,
                PresetKey.WEEKDAYS,
                PresetKey.MONTHLY_DAY,
                PresetKey.MONTHLY_NTH,
                PresetKey.MONTHLY_LAST,
                PresetKey.YEARLY
            ),
            rrules("2026-12-25").map { it.first }
        )
    }

    @Test
    fun the31stAnd29FebruaryKeepTheirDay() {
        assertEquals(true, rrules("2026-12-31").any { it.first == PresetKey.MONTHLY_LASTDAY })
        assertEquals(true, PresetKey.MONTHLY_DAY to "FREQ=MONTHLY;BYMONTHDAY=31" in rrules("2026-12-31"))
        val leap = rrules("2028-02-29")
        assertEquals(true, PresetKey.YEARLY to "FREQ=YEARLY;BYMONTHDAY=29;BYMONTH=2" in leap)
        assertEquals(true, leap.any { it.first == PresetKey.MONTHLY_LASTDAY })
    }

    @Test
    fun everyPresetIsCanonical() {
        for (start in listOf("2026-11-16", "2026-10-30", "2026-12-31", "2028-02-29")) {
            for (p in panelPresets(day(start))) assertEquals(p.rule, parseRule(formatRule(p.rule)), "$start ${p.key}")
        }
    }

    @Test
    fun presetKeyOfNamesEachPresetByItsRule() {
        for (start in listOf("2026-11-16", "2026-10-30", "2028-02-29")) {
            for (p in panelPresets(day(start))) assertEquals(p.key, presetKeyOf(p.rule, day(start)))
        }
    }

    @Test
    fun anEndDoesNotMakeAPresetCustom() {
        assertEquals(PresetKey.WEEKLY, presetKeyOf(rule("FREQ=WEEKLY;BYDAY=MO;COUNT=4"), day("2026-11-16")))
        assertEquals(PresetKey.DAILY, presetKeyOf(rule("FREQ=DAILY;UNTIL=20261231"), day("2026-11-16")))
    }

    @Test
    fun aRuleWithoutByPartsTakesThemFromTheStart() {
        assertEquals(PresetKey.WEEKLY, presetKeyOf(rule("FREQ=WEEKLY"), day("2026-11-16")))
        assertEquals(PresetKey.WEEKLY, presetKeyOf(rule("FREQ=WEEKLY"), day("2026-11-17")))
        assertEquals(PresetKey.MONTHLY_DAY, presetKeyOf(rule("FREQ=MONTHLY"), day("2026-11-16")))
        assertEquals(PresetKey.YEARLY, presetKeyOf(rule("FREQ=YEARLY"), day("2026-11-16")))
    }

    @Test
    fun anythingElseIsCustom() {
        val start = day("2026-11-16")
        for (s in listOf(
            "FREQ=DAILY;INTERVAL=2",
            "FREQ=WEEKLY;BYDAY=TU",
            "FREQ=WEEKLY;BYDAY=MO,TH",
            "FREQ=MONTHLY;BYDAY=2MO"
        )) {
            assertEquals(PresetKey.CUSTOM, presetKeyOf(rule(s), start), s)
        }
    }

    @Test
    fun explicitWritesTheByPartsTheStartGivesAndKeepsTheOnesTheRuleHas() {
        fun e(s: String, start: String) = formatRule(explicit(rule(s), day(start)))
        assertEquals("FREQ=DAILY", e("FREQ=DAILY", "2026-11-16"))
        assertEquals("FREQ=WEEKLY;BYDAY=MO", e("FREQ=WEEKLY", "2026-11-16"))
        assertEquals("FREQ=WEEKLY;INTERVAL=2;BYDAY=TU", e("FREQ=WEEKLY;INTERVAL=2", "2026-11-17"))
        assertEquals("FREQ=MONTHLY;BYMONTHDAY=16;COUNT=3", e("FREQ=MONTHLY;COUNT=3", "2026-11-16"))
        assertEquals("FREQ=YEARLY;BYMONTHDAY=16;BYMONTH=11", e("FREQ=YEARLY", "2026-11-16"))
        assertEquals("FREQ=WEEKLY;BYDAY=TH", e("FREQ=WEEKLY;BYDAY=TH", "2026-11-16"))
        assertEquals("FREQ=MONTHLY;BYDAY=2MO", e("FREQ=MONTHLY;BYDAY=2MO", "2026-11-16"))
    }

    private fun view(s: String, start: String) = monthlyChoices(rule(s), day(start)).map {
        (if (it.checked) "*" else "") + it.kind.name + ":" + (it.day ?: it.nth?.let { n -> "${n.n}${n.weekday}" } ?: "")
    }

    @Test
    fun monthlyChoicesLabelTheChosenOneFromTheRuleAndTheRestFromTheStart() {
        assertEquals(listOf("*DAY:16", "NTH:3MONDAY", "LAST:"), view("FREQ=MONTHLY;BYMONTHDAY=16", "2026-11-16"))
        assertEquals("*DAY:5", view("FREQ=MONTHLY;BYMONTHDAY=5", "2026-11-16")[0])
        assertEquals(true, "*NTH:2TUESDAY" in view("FREQ=MONTHLY;BYDAY=2TU", "2026-11-16"))
    }

    @Test
    fun aStartThatIsBothTheFourthAndTheLastWeekdayOffersBoth() {
        // 25 Dec 2026 is a Friday: the fourth and the last.
        val kinds = monthlyChoices(rule("FREQ=MONTHLY;BYMONTHDAY=25"), day("2026-12-25")).map { it.kind }
        assertEquals(listOf(MonthlyKind.DAY, MonthlyKind.NTH, MonthlyKind.LAST_WEEKDAY, MonthlyKind.LAST), kinds)
        assertEquals(
            "FREQ=MONTHLY;BYDAY=4FR",
            formatRule(withMonthly(rule("FREQ=MONTHLY"), MonthlyKind.NTH, day("2026-12-25")))
        )
        assertEquals(
            "FREQ=MONTHLY;BYDAY=-1FR",
            formatRule(withMonthly(rule("FREQ=MONTHLY"), MonthlyKind.LAST_WEEKDAY, day("2026-12-25")))
        )
        assertEquals(true, "*LAST_WEEKDAY:-1FRIDAY" in view("FREQ=MONTHLY;BYDAY=-1FR", "2026-12-25"))
    }

    @Test
    fun aFifthWeekdayHasOnlyTheLastOne() {
        assertEquals(
            listOf(MonthlyKind.DAY, MonthlyKind.LAST_WEEKDAY, MonthlyKind.LAST),
            monthlyChoices(rule("FREQ=MONTHLY;BYMONTHDAY=30"), day("2026-10-30")).map { it.kind }
        )
    }

    @Test
    fun simplifyDropsTheByPartsAndTheWeekStartAndKeepsTheIntervalAndTheEnd() {
        assertEquals(
            "FREQ=WEEKLY;INTERVAL=2;COUNT=3",
            formatRule(simplify(rule("FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,TH;WKST=SU;COUNT=3")))
        )
        assertEquals("FREQ=MONTHLY;UNTIL=20270101", formatRule(simplify(rule("FREQ=MONTHLY;BYDAY=3MO;UNTIL=20270101"))))
        assertEquals("FREQ=YEARLY", formatRule(simplify(rule("FREQ=YEARLY;BYMONTHDAY=16;BYMONTH=11"))))
    }

    @Test
    fun withEndSetsOneEndAndClearsTheOther() {
        val r = rule("FREQ=DAILY;COUNT=4")
        assertEquals("FREQ=DAILY;UNTIL=20261201", formatRule(withEnd(r, RuleEnd.On(day("2026-12-01")))))
        assertEquals("FREQ=DAILY;COUNT=5", formatRule(withEnd(rule("FREQ=DAILY;UNTIL=20261201"), RuleEnd.After(5))))
        assertEquals("FREQ=DAILY", formatRule(withEnd(r, RuleEnd.Never)))
        assertEquals(1, withEnd(rule("FREQ=DAILY"), RuleEnd.After(0)).count)
        assertEquals(999, withEnd(rule("FREQ=DAILY"), RuleEnd.After(5000)).count)
    }

    @Test
    fun withIntervalClampsAndChangesTheUnitDroppingThePartsOfTheOldOne() {
        assertEquals(1, withInterval(rule("FREQ=DAILY"), 0).interval)
        assertEquals(99, withInterval(rule("FREQ=DAILY"), 120).interval)
        assertEquals("FREQ=DAILY;INTERVAL=2", formatRule(withInterval(rule("FREQ=DAILY"), 2)))
        assertEquals(
            "FREQ=MONTHLY;INTERVAL=2;COUNT=3",
            formatRule(withInterval(rule("FREQ=WEEKLY;BYDAY=MO,TH;COUNT=3"), 2, Freq.MONTHLY))
        )
        assertEquals(
            "FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,TH",
            formatRule(withInterval(rule("FREQ=WEEKLY;BYDAY=MO,TH"), 2, Freq.WEEKLY))
        )
    }

    @Test
    fun withWeekdaysWritesWkstOnlyWhereItMatters() {
        fun w(s: String, days: List<Int>, ws: Int) =
            formatRule(withWeekdays(rule(s), days.map { DayOfWeek.of(it) }, ws))
        assertEquals("FREQ=WEEKLY;BYDAY=MO,TH", w("FREQ=WEEKLY", listOf(1, 4), 7))
        assertEquals("FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,TH;WKST=SU", w("FREQ=WEEKLY;INTERVAL=2", listOf(4, 1), 7))
        assertEquals("FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,TH", w("FREQ=WEEKLY;INTERVAL=2", listOf(1, 4), 1))
        assertEquals("FREQ=WEEKLY;INTERVAL=2;BYDAY=TH", w("FREQ=WEEKLY;INTERVAL=2", listOf(4), 7))
        assertEquals(
            "FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,TH",
            w("FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,TH;WKST=SU", listOf(1, 4), 1)
        )
        assertEquals("FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,TH;WKST=SA", w("FREQ=WEEKLY;INTERVAL=2", listOf(1, 4), 6))
    }

    @Test
    fun withWeekdaysSortsAndDedupesAndRefusesNone() {
        assertEquals(
            listOf(DayOfWeek.MONDAY, DayOfWeek.FRIDAY),
            withWeekdays(rule("FREQ=WEEKLY"), listOf(DayOfWeek.FRIDAY, DayOfWeek.MONDAY, DayOfWeek.FRIDAY), 1).byDay
        )
        val r = rule("FREQ=WEEKLY;BYDAY=MO")
        assertSame(r, withWeekdays(r, emptyList(), 1))
    }

    @Test
    fun withMonthlyPicksTheDayTheNthWeekdayOrTheLastDayFromTheStart() {
        val r = rule("FREQ=MONTHLY;INTERVAL=2")
        val start = day("2026-11-16")
        assertEquals("FREQ=MONTHLY;INTERVAL=2;BYMONTHDAY=16", formatRule(withMonthly(r, MonthlyKind.DAY, start)))
        assertEquals("FREQ=MONTHLY;INTERVAL=2;BYDAY=3MO", formatRule(withMonthly(r, MonthlyKind.NTH, start)))
        assertEquals("FREQ=MONTHLY;INTERVAL=2;BYMONTHDAY=-1", formatRule(withMonthly(r, MonthlyKind.LAST, start)))
        // A fifth weekday is the last one.
        assertEquals(
            "FREQ=MONTHLY;INTERVAL=2;BYDAY=-1FR",
            formatRule(withMonthly(r, MonthlyKind.NTH, day("2026-10-30")))
        )
        // One choice replaces the other.
        assertEquals(
            "FREQ=MONTHLY;BYMONTHDAY=16",
            formatRule(withMonthly(rule("FREQ=MONTHLY;BYDAY=3MO"), MonthlyKind.DAY, start))
        )
    }

    @Test
    fun theWrittenRuleCarriesEveryByPartInDueModeAndIsSimpleInCompletionMode() {
        val start = day("2026-11-17")
        // A unit switch writes FREQ=WEEKLY;BYDAY=TU, not a bare FREQ=WEEKLY.
        assertEquals("FREQ=WEEKLY;BYDAY=TU", rruleToWrite(rule("FREQ=WEEKLY"), false, start, 1))
        assertEquals("FREQ=WEEKLY", rruleToWrite(rule("FREQ=WEEKLY"), true, start, 1))
        // The week start where it matters.
        assertEquals(
            "FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,TH;WKST=SU",
            rruleToWrite(rule("FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,TH"), false, start, 7)
        )
        assertEquals("", rruleToWrite(null, false, start, 1))
    }
}
