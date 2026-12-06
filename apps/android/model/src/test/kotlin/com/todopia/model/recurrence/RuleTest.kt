@file:Suppress("ktlint:standard:max-line-length") // tables of rule strings read better one per column

package com.todopia.model.recurrence

import com.todopia.core.epochDayInt
import com.todopia.core.epochDayOfIso
import com.todopia.core.isoOfEpochDay
import com.todopia.core.localDateOfEpochDay
import com.todopia.model.array
import com.todopia.model.corpus
import com.todopia.model.str
import java.time.DayOfWeek
import java.time.LocalDate
import kotlin.random.Random
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue
import kotlin.test.fail
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive

// Port of web/src/lib/model/recurrence.test.ts (the parse / format / isSimple / nextDate cases and the oracle property),
// recurrence.corpus.test.ts and server/internal/planner/recurrence/recurrence_test.go
class RuleTest {
    private fun day(s: String) = requireNotNull(epochDayOfIso(s)) { "bad date $s" }

    private fun iso(n: Int?) = n?.let(::isoOfEpochDay)

    private fun rule(s: String) = requireNotNull(parseRule(s)) { "not a rule: $s" }

    private val mo = DayOfWeek.MONDAY
    private val su = DayOfWeek.SUNDAY

    // ---- parse.json ----

    @Test
    fun parseCorpusValidRulesRoundTripAndInvalidOnesAreRefused() {
        val c = corpus("recurrence/parse.json")
        val valid = c.array("valid")
        val invalid = c.array("invalid")
        assertTrue(valid.size >= 30 && invalid.size >= 40, "corpus too small")
        for (e in valid) {
            val s = e.jsonPrimitive.content
            val r = parseRule(s)
            assertNotNull(r, "valid: $s")
            assertEquals(s, formatRule(r), "valid: $s")
        }
        for (e in invalid) {
            val s = e.jsonObject.str("rule")
            val got = parseRuleResult(s)
            assertTrue(got is RuleParse.Refused, "invalid (${e.jsonObject.str("why")}): $s accepted as $got")
        }
    }

    // ---- web recurrence.test.ts ----

    @Test
    fun acceptsTheCanonicalFormsAndGivesThemBack() {
        val accepted =
            listOf(
                "FREQ=DAILY", "FREQ=DAILY;INTERVAL=99", "FREQ=DAILY;COUNT=1", "FREQ=DAILY;COUNT=999", "FREQ=WEEKLY",
                "FREQ=WEEKLY;INTERVAL=2", "FREQ=WEEKLY;BYDAY=MO", "FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR,SA,SU",
                "FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,TH", "FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,SU;WKST=SU",
                "FREQ=WEEKLY;INTERVAL=3;BYDAY=TU,TH;WKST=WE", "FREQ=WEEKLY;BYDAY=MO;UNTIL=20261231", "FREQ=MONTHLY",
                "FREQ=MONTHLY;INTERVAL=2", "FREQ=MONTHLY;BYMONTHDAY=16", "FREQ=MONTHLY;BYMONTHDAY=31",
                "FREQ=MONTHLY;BYMONTHDAY=-1", "FREQ=MONTHLY;BYDAY=3MO", "FREQ=MONTHLY;BYDAY=4SU", "FREQ=MONTHLY;BYDAY=-1FR",
                "FREQ=MONTHLY;INTERVAL=3;BYDAY=1TU;COUNT=4", "FREQ=YEARLY", "FREQ=YEARLY;INTERVAL=2;UNTIL=20300101",
                "FREQ=YEARLY;BYMONTHDAY=16;BYMONTH=11", "FREQ=YEARLY;INTERVAL=4;BYMONTHDAY=29;BYMONTH=2"
            )
        for (s in accepted) assertEquals(s, formatRule(rule(s)), s)
    }

    @Test
    fun readsEachPartIntoTheRule() {
        assertEquals(Rule(Freq.DAILY), parseRule("FREQ=DAILY"))
        assertEquals(
            Rule(Freq.WEEKLY, 2, byDay = listOf(mo, su), wkst = su, count = 10),
            parseRule("FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,SU;WKST=SU;COUNT=10")
        )
        assertEquals(
            Rule(Freq.MONTHLY, nth = Nth(-1, DayOfWeek.FRIDAY), until = LocalDate.of(2026, 12, 31)),
            parseRule("FREQ=MONTHLY;BYDAY=-1FR;UNTIL=20261231")
        )
        assertEquals(Rule(Freq.MONTHLY, monthDay = -1), parseRule("FREQ=MONTHLY;BYMONTHDAY=-1"))
        assertEquals(Rule(Freq.YEARLY, month = 2, monthDay = 29), parseRule("FREQ=YEARLY;BYMONTHDAY=29;BYMONTH=2"))
    }

    @Test
    fun refusesWhatIsNotCanonical() {
        val refused =
            listOf(
                "", "FREQ=DAILY;", "RRULE:FREQ=DAILY", "freq=daily", "FREQ=Daily", "FREQ=DAILY; INTERVAL=2", "FREQ=HOURLY",
                "INTERVAL=2", "INTERVAL=2;FREQ=DAILY", "FREQ=DAILY;INTERVAL=1", "FREQ=DAILY;INTERVAL=0",
                "FREQ=DAILY;INTERVAL=100", "FREQ=DAILY;INTERVAL=02", "FREQ=DAILY;INTERVAL=2.0", "FREQ=DAILY;INTERVAL=+2",
                "FREQ=DAILY;INTERVAL=2;INTERVAL=2", "FREQ=DAILY;FOO=1", "FREQ=DAILY;BYDAY=MO", "FREQ=DAILY;BYMONTHDAY=1",
                "FREQ=WEEKLY;BYDAY=TU,MO", "FREQ=WEEKLY;BYDAY=MO,MO", "FREQ=WEEKLY;BYDAY=", "FREQ=WEEKLY;BYDAY=1MO",
                "FREQ=WEEKLY;BYDAY=XX", "FREQ=WEEKLY;BYMONTHDAY=1", "FREQ=WEEKLY;BYDAY=MO;WKST=SU",
                "FREQ=WEEKLY;BYDAY=MO,TU;WKST=SU", "FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,TU;WKST=MO", "FREQ=WEEKLY;INTERVAL=2;WKST=SU",
                "FREQ=MONTHLY;BYMONTHDAY=0", "FREQ=MONTHLY;BYMONTHDAY=32", "FREQ=MONTHLY;BYMONTHDAY=-2", "FREQ=MONTHLY;BYDAY=5MO",
                "FREQ=MONTHLY;BYDAY=0MO", "FREQ=MONTHLY;BYDAY=+1MO", "FREQ=MONTHLY;BYDAY=-2MO", "FREQ=MONTHLY;BYDAY=MO",
                "FREQ=MONTHLY;BYDAY=1MO,2TU", "FREQ=MONTHLY;BYDAY=1MO;BYMONTHDAY=1", "FREQ=MONTHLY;BYMONTHDAY=1;BYMONTH=1",
                "FREQ=MONTHLY;BYMONTHDAY=1;WKST=SU", "FREQ=YEARLY;BYMONTH=11", "FREQ=YEARLY;BYMONTHDAY=16",
                "FREQ=YEARLY;BYMONTH=11;BYMONTHDAY=16", "FREQ=YEARLY;BYMONTHDAY=1;BYMONTH=13", "FREQ=YEARLY;BYMONTHDAY=-1;BYMONTH=2",
                "FREQ=YEARLY;BYMONTHDAY=30;BYMONTH=2", "FREQ=YEARLY;BYMONTHDAY=31;BYMONTH=4", "FREQ=YEARLY;BYDAY=MO",
                "FREQ=DAILY;COUNT=0", "FREQ=DAILY;COUNT=1000", "FREQ=DAILY;COUNT=-1", "FREQ=DAILY;COUNT=5;UNTIL=20261231",
                "FREQ=DAILY;UNTIL=20260231", "FREQ=DAILY;UNTIL=2026-12-31", "FREQ=DAILY;UNTIL=20261231T000000Z"
            )
        for (s in refused) assertNull(parseRule(s), "\"$s\" must be refused")
    }

    @Test
    fun aRefusalSaysWhy() {
        val r = parseRuleResult("FREQ=DAILY;INTERVAL=1") as RuleParse.Refused
        assertTrue(r.reason.contains("canonical"), r.reason)
        assertTrue((parseRuleResult("FREQ=DAILY;BYDAY=MO") as RuleParse.Refused).reason.contains("BY"))
        assertTrue((parseRuleResult("FREQ=DAILY;COUNT=5;UNTIL=20261231") as RuleParse.Refused).reason.contains("COUNT"))
    }

    @Test
    fun formatWritesTheCanonicalFormOfWhatItIsGiven() {
        val fri = DayOfWeek.FRIDAY
        val wed = DayOfWeek.WEDNESDAY
        assertEquals("FREQ=WEEKLY;BYDAY=MO,WE,FR", formatRule(Rule(Freq.WEEKLY, byDay = listOf(fri, mo, wed, mo))))
        // WKST only where it changes the dates; Monday is never written.
        val tu = DayOfWeek.TUESDAY
        assertEquals("FREQ=WEEKLY;BYDAY=MO,TU", formatRule(Rule(Freq.WEEKLY, byDay = listOf(mo, tu), wkst = su)))
        assertEquals("FREQ=WEEKLY;INTERVAL=2;BYDAY=MO", formatRule(Rule(Freq.WEEKLY, 2, byDay = listOf(mo), wkst = su)))
        assertEquals(
            "FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,TU",
            formatRule(Rule(Freq.WEEKLY, 2, byDay = listOf(mo, tu), wkst = mo))
        )
        assertEquals("FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,TU", formatRule(Rule(Freq.WEEKLY, 2, byDay = listOf(mo, tu))))
        // Duplicates do not count as days: one day, so no WKST (the string parses back).
        assertEquals(
            "FREQ=WEEKLY;INTERVAL=2;BYDAY=MO",
            formatRule(Rule(Freq.WEEKLY, 2, byDay = listOf(mo, mo), wkst = su))
        )
        assertEquals(
            "FREQ=YEARLY;BYMONTHDAY=1;BYMONTH=3;UNTIL=20300101",
            formatRule(Rule(Freq.YEARLY, month = 3, monthDay = 1, until = LocalDate.of(2030, 1, 1)))
        )
    }

    @Test
    fun isSimpleMeansNoByParts() {
        assertTrue(rule("FREQ=DAILY;INTERVAL=3;COUNT=4").isSimple)
        assertTrue(rule("FREQ=WEEKLY;INTERVAL=2;UNTIL=20261231").isSimple)
        assertTrue(rule("FREQ=MONTHLY").isSimple)
        for (s in listOf(
            "FREQ=WEEKLY;BYDAY=MO",
            "FREQ=MONTHLY;BYDAY=3MO",
            "FREQ=MONTHLY;BYMONTHDAY=16",
            "FREQ=YEARLY;BYMONTHDAY=16;BYMONTH=11"
        )) {
            assertTrue(!rule(s).isSimple, s)
        }
    }

    // ---- Go recurrence_test.go: limits ----

    @Test
    fun theLimitsOfEveryPart() {
        val cases =
            mapOf(
                "FREQ=DAILY;INTERVAL=0" to false, "FREQ=DAILY;INTERVAL=2" to true, "FREQ=DAILY;INTERVAL=99" to true,
                "FREQ=DAILY;INTERVAL=100" to false, "FREQ=DAILY;COUNT=0" to false, "FREQ=DAILY;COUNT=1" to true,
                "FREQ=DAILY;COUNT=999" to true, "FREQ=DAILY;COUNT=1000" to false, "FREQ=DAILY;UNTIL=20260228" to true,
                "FREQ=DAILY;UNTIL=20260229" to false, "FREQ=DAILY;UNTIL=20280229" to true,
                "FREQ=DAILY;UNTIL=20260231" to false,
                "FREQ=MONTHLY;BYMONTHDAY=31" to true, "FREQ=MONTHLY;BYMONTHDAY=32" to false,
                "FREQ=MONTHLY;BYMONTHDAY=-1" to true,
                "FREQ=MONTHLY;BYDAY=4MO" to true, "FREQ=MONTHLY;BYDAY=5MO" to false, "FREQ=MONTHLY;BYDAY=-1MO" to true,
                "FREQ=YEARLY;BYMONTHDAY=29;BYMONTH=2" to true, "FREQ=YEARLY;BYMONTHDAY=30;BYMONTH=2" to false,
                "FREQ=YEARLY;BYMONTHDAY=30;BYMONTH=4" to true, "FREQ=YEARLY;BYMONTHDAY=31;BYMONTH=4" to false,
                "FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,TU;WKST=SU" to true, "FREQ=WEEKLY;INTERVAL=2;BYDAY=MO;WKST=SU" to false,
                "FREQ=WEEKLY;BYDAY=MO,TU;WKST=SU" to false, "FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,TU;WKST=MO" to false
            )
        for ((s, ok) in cases) assertEquals(ok, parseRule(s) != null, s)
        assertNull(parseRule("FREQ=DAILY;".repeat(1000) + "COUNT=1"), "a long repeated rule must fail")
    }

    // ---- nextDate ----

    @Test
    fun nextDateGivesUpAfter1000PeriodsOn29FebWithoutLeapYears() {
        // 2025 + 4k is never a leap year.
        assertNull(
            nextDate(rule("FREQ=YEARLY;INTERVAL=4;BYMONTHDAY=29;BYMONTH=2"), day("2025-03-01"), day("2025-03-01"))
        )
    }

    @Test
    fun untilIsInclusive() {
        val r = rule("FREQ=DAILY;UNTIL=20261120")
        val a = day("2026-11-16")
        assertEquals("2026-11-20", iso(nextDate(r, a, day("2026-11-19"))))
        assertNull(nextDate(r, a, day("2026-11-20")))
    }

    // ---- the day-by-day oracle (java.time, independent of the civil helpers under test) ----

    private fun oracleMatches(r: Rule, anchor: Int, n: Int): Boolean {
        val a = localDateOfEpochDay(anchor)
        val d = localDateOfEpochDay(n)
        val mod = { x: Int, m: Int -> Math.floorMod(x, m) }
        return when (r.freq) {
            Freq.DAILY -> mod(n - anchor, r.interval) == 0

            Freq.WEEKLY -> {
                val days = r.byDay ?: listOf(a.dayOfWeek)
                if (d.dayOfWeek !in days) return false
                val wkst = r.wkst?.value ?: 1
                fun startOf(m: Int) = m - mod(localDateOfEpochDay(m).dayOfWeek.value - wkst, 7)
                mod((startOf(n) - startOf(anchor)) / 7, r.interval) == 0
            }

            Freq.MONTHLY -> {
                if (mod((d.year * 12 + d.monthValue) - (a.year * 12 + a.monthValue), r.interval) != 0) return false
                val nth = r.nth
                if (nth != null) {
                    if (d.dayOfWeek != nth.weekday) return false
                    return if (nth.n == -1) d.dayOfMonth + 7 > d.lengthOfMonth() else (d.dayOfMonth + 6) / 7 == nth.n
                }
                val md = r.monthDay ?: a.dayOfMonth
                if (md == -1) d.dayOfMonth == d.lengthOfMonth() else d.dayOfMonth == md
            }

            Freq.YEARLY ->
                mod(d.year - a.year, r.interval) == 0 && d.monthValue == (r.month ?: a.monthValue) &&
                    d.dayOfMonth == (r.monthDay ?: a.dayOfMonth)
        }
    }

    private val horizon = 3 * 366

    /** The first matching day after [after] within the horizon, null past UNTIL, [beyond] when none within it. */
    private fun oracleNext(r: Rule, anchor: Int, after: Int): Int? {
        val until = r.until?.epochDayInt ?: Int.MAX_VALUE
        for (n in after + 1..after + horizon) {
            if (n > until) return null
            if (oracleMatches(r, anchor, n)) return n
        }
        return beyond
    }

    private val beyond = Int.MIN_VALUE

    private fun randomRule(rand: Random, anchor: Int): Rule {
        val freq = Freq.entries[rand.nextInt(4)]
        val interval = if (rand.nextDouble() < 0.3) 1 else rand.nextInt(2, 6)
        var byDay: List<DayOfWeek>? = null
        var nth: Nth? = null
        var monthDay: Int? = null
        var month: Int? = null
        var wkst: DayOfWeek? = null
        if (freq == Freq.WEEKLY && rand.nextDouble() < 0.8) {
            val days = DayOfWeek.entries.filter { rand.nextDouble() < 0.4 }
            byDay = days.ifEmpty { listOf(DayOfWeek.of(rand.nextInt(1, 8))) }
            if (interval > 1 && byDay.size >= 2 && rand.nextDouble() < 0.5) wkst = DayOfWeek.of(rand.nextInt(2, 8))
        } else if (freq == Freq.MONTHLY) {
            val k = rand.nextDouble()
            if (k < 0.4) {
                monthDay = if (rand.nextDouble() < 0.2) -1 else rand.nextInt(1, 32)
            } else if (k < 0.8) {
                nth = Nth(listOf(1, 2, 3, 4, -1)[rand.nextInt(5)], DayOfWeek.of(rand.nextInt(1, 8)))
            }
        } else if (freq == Freq.YEARLY && rand.nextDouble() < 0.8) {
            month = rand.nextInt(1, 13)
            monthDay =
                if (month == 2 &&
                    rand.nextDouble() < 0.5
                ) {
                    29
                } else {
                    rand.nextInt(
                        1,
                        intArrayOf(31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31)[month - 1] + 1
                    )
                }
        }
        val end = rand.nextDouble()
        var count: Int? = null
        var until: LocalDate? = null
        if (end <
            0.2
        ) {
            until = localDateOfEpochDay(anchor + rand.nextInt(0, 801))
        } else if (end <
            0.3
        ) {
            count = rand.nextInt(1, 1000)
        }
        return Rule(freq, interval, byDay, nth, monthDay, month, wkst, count, until)
    }

    private val trials: List<Pair<Rule, Int>> by lazy {
        val rand = Random(20261117)
        val first = day("2023-01-01")
        val span = day("2030-12-31") - first
        List(600) {
            val anchor = first + rand.nextInt(span)
            randomRule(rand, anchor) to anchor
        }
    }

    @Test
    fun theRandomRulesAreCanonical() {
        for ((r, _) in trials) assertEquals(r, parseRule(formatRule(r)), formatRule(r))
    }

    @Test
    fun nextDateEqualsTheOracleOverAThreeYearHorizon() {
        for ((r, anchor) in trials) {
            val label = "${formatRule(r)} anchor ${isoOfEpochDay(anchor)}"
            for (after in listOf(anchor - 40, anchor - 1, anchor, anchor + 1, anchor + 29, anchor + 200)) {
                val want = oracleNext(r, anchor, after)
                val got = nextDate(r, anchor, after)
                if (want == beyond) {
                    if (got != null) assertTrue(got - after > horizon, "$label after ${isoOfEpochDay(after)}")
                } else {
                    assertEquals(iso(want), iso(got), "$label after ${isoOfEpochDay(after)}")
                }
            }
            // A chain of up to 12 steps from the anchor, within the horizon.
            var after = anchor
            for (i in 0 until 12) {
                if (after > anchor + horizon) break
                val want = oracleNext(r, anchor, after)
                val got = nextDate(r, anchor, after)
                if (want == beyond) {
                    if (got != null) assertTrue(got - after > horizon, label)
                    break
                }
                assertEquals(iso(want), iso(got), "$label step $i")
                if (want == null) break
                after = want
            }
        }
    }

    @Test
    fun matchesAgreesWithTheOracle() {
        for ((r, anchor) in trials) {
            for (n in anchor - 60..anchor + 400) {
                if (matches(r, anchor, n) != oracleMatches(r, anchor, n)) {
                    fail("${formatRule(r)} anchor ${isoOfEpochDay(anchor)} day ${isoOfEpochDay(n)}")
                }
            }
        }
    }

    @Test
    fun addIntervalClampsMonthAndYearEnds() {
        assertEquals("2027-02-28", iso(addInterval(rule("FREQ=MONTHLY"), day("2027-01-31"))))
        assertEquals("2025-02-28", iso(addInterval(rule("FREQ=YEARLY"), day("2024-02-29"))))
        assertEquals("2028-02-29", iso(addInterval(rule("FREQ=YEARLY;INTERVAL=4"), day("2024-02-29"))))
        assertEquals("2026-11-30", iso(addInterval(rule("FREQ=WEEKLY"), day("2026-11-23"))))
        assertEquals("2026-11-19", iso(addInterval(rule("FREQ=DAILY;INTERVAL=3"), day("2026-11-16"))))
    }
}
