package com.todopia.model.repeat

import com.todopia.core.epochDayOfIso
import com.todopia.core.isoOfEpochDay
import com.todopia.model.array
import com.todopia.model.corpus
import com.todopia.model.schedule.Schedule
import com.todopia.model.str
import com.todopia.model.strings
import com.todopia.model.timed
import java.time.Instant
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNotNull
import kotlin.test.assertTrue
import kotlinx.serialization.json.jsonObject
import todopia.sync.v1.RepeatMode as PbRepeatMode

// Port of web/src/lib/model/repeat.occurrences.test.ts and of series_test.go TestOccurrencesCorpus: the instants of a
// timed series' occurrences across DST gaps and overlaps (Berlin, New York, Lord Howe, Kolkata), through the series.
class OccurrencesCorpusTest {
    private val cases = corpus("recurrence/occurrences.json").array("cases")

    @Test
    fun everyCaseGivesTheCorpusDatesAndInstants() {
        assertTrue(cases.size >= 16, "corpus too small: ${cases.size}")
        assertEquals(
            setOf("Europe/Berlin", "America/New_York", "Australia/Lord_Howe", "Asia/Kolkata"),
            cases.map { it.jsonObject.str("tz") }.toSet()
        )
        for (e in cases) {
            val c = e.jsonObject
            val name = c.str("name")
            val task =
                timed(
                    c.str("rule"),
                    c.str("start"),
                    c.str("end"),
                    c.str("tz"),
                    exdates = c.strings("exdates"),
                    mode = if (c.str("mode") ==
                        "completion"
                    ) {
                        PbRepeatMode.REPEAT_MODE_COMPLETION
                    } else {
                        PbRepeatMode.REPEAT_MODE_DUE
                    }
                )
            val s = assertNotNull(Series.of(task), "$name: a series")
            // The current occurrence first, then up to 6 more (a two-year window is plenty for the corpus).
            val days = listOf(s.anchor) + s.futureOccurrences(s.anchor + 1, s.anchor + 2 * 366).take(6)
            val occurrences = c.array("occurrences").map { it.jsonObject }
            assertEquals(occurrences.map { it.str("date") }, days.map(::isoOfEpochDay), "$name: dates")
            for (o in occurrences) {
                val date = o.str("date")
                val sch = s.occurrenceSchedule(requireNotNull(epochDayOfIso(date)))
                assertTrue(sch is Schedule.Timed, "$name $date: timed")
                assertEquals(Instant.parse(o.str("start")), sch.startAt, "$name $date: start")
                assertEquals(Instant.parse(o.str("end")), sch.endAt, "$name $date: end")
            }
            // The walk of the server's series: the same dates through after().
            val walked = generateSequence(s.anchor) { s.after(it) }.take(occurrences.size).map(::isoOfEpochDay).toList()
            assertEquals(occurrences.map { it.str("date") }, walked, "$name: walk")
        }
    }
}
