package com.todopia.model.recurrence

import com.todopia.core.epochDayOfIso
import com.todopia.core.isoOfEpochDay
import com.todopia.model.allDay
import com.todopia.model.array
import com.todopia.model.corpus
import com.todopia.model.repeat.RepeatMode
import com.todopia.model.repeat.Series
import com.todopia.model.str
import com.todopia.model.strings
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNotNull
import kotlin.test.assertTrue
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import todopia.sync.v1.RepeatMode as PbRepeatMode

// Port of web/src/lib/model/repeat.occurrences-style corpus tests (recurrence.corpus.test.ts, the expand.json half of
// recurrence.corpus.test.ts in model/) and of server/internal/planner/recurrence/expand_test.go + series_test.go
// TestExpandCorpusFuture: expand.json through the rule (next, addInterval) and through the series of a fixture task
// (future: COUNT relative to the current occurrence, UNTIL, exdates, the mode).
class ExpandCorpusTest {
    private fun day(s: String) = requireNotNull(epochDayOfIso(s)) { "bad date $s" }

    private val cases = corpus("recurrence/expand.json").array("cases")

    @Test
    fun theCorpusIsAsBigAsThePlanAsksFor() {
        assertTrue(cases.size >= 25, "corpus too small: ${cases.size}")
    }

    @Test
    fun everyCaseThroughTheRuleAndTheSeries() {
        for (e in cases) {
            val c = e.jsonObject
            val name = c.str("name")
            val rule = c.str("rule")
            val mode = c.str("mode")
            val r = assertNotNull(parseRule(rule), "$name: parse")
            assertEquals(rule, formatRule(r), "$name: canonical")
            val anchor = day(c.str("anchor"))
            val task =
                allDay(
                    rule,
                    c.str("anchor"),
                    exdates = c.strings("exdates"),
                    mode = if (mode ==
                        "completion"
                    ) {
                        PbRepeatMode.REPEAT_MODE_COMPLETION
                    } else {
                        PbRepeatMode.REPEAT_MODE_DUE
                    }
                )
            val s = assertNotNull(Series.of(task), "$name: a series")
            assertEquals(anchor, s.anchor, "$name: anchor")
            assertEquals(if (mode == "completion") RepeatMode.COMPLETION else RepeatMode.DUE, s.mode, name)

            // The first <= 8 occurrences after the anchor; a 50-year window (every 4 years on 29 Feb needs 36).
            val future = c.strings("future")
            val got = s.futureOccurrences(anchor + 1, anchor + 50 * 366).take(8).map(::isoOfEpochDay)
            assertEquals(future, got, "$name: future")
            // The same through `after`, the occurrence walk of the server's series.
            val walked = generateSequence(s.after(anchor)) { s.after(it) }.take(8).map(::isoOfEpochDay).toList()
            assertEquals(future, walked, "$name: walk through after()")
            assertTrue(s.isOccurrence(anchor), "$name: the anchor is an occurrence")
            for (f in future) assertTrue(s.isOccurrence(day(f)), "$name: $f is an occurrence")
            assertEquals(anchor, s.after(anchor - 1), "$name: after(anchor - 1)")

            for (n in c.array("next")) {
                val after = n.jsonObject.str("after")
                val wantIs = n.jsonObject.getValue("is")
                val want = if (wantIs is JsonNull) null else wantIs.jsonPrimitive.content
                assertEquals(want, nextDate(r, anchor, day(after))?.let(::isoOfEpochDay), "$name: next after $after")
            }
            if (mode == "due") {
                // The advance target is the first future occurrence (null when the series ends at the current one).
                assertEquals(future.firstOrNull()?.let(::day), s.nextStart(anchor), "$name: nextStart")
                for (a in c.array("addInterval")) {
                    val from = a.jsonObject.str("from")
                    assertEquals(
                        a.jsonObject.str("is"),
                        isoOfEpochDay(addInterval(r, day(from))),
                        "$name: addInterval from $from"
                    )
                }
            } else {
                for (a in c.array("addInterval")) {
                    val from = a.jsonObject.str("from")
                    val next = assertNotNull(s.nextStart(day(from)), "$name: nextStart from $from")
                    assertEquals(a.jsonObject.str("is"), isoOfEpochDay(next), "$name: nextStart from $from")
                }
            }
        }
    }
}
