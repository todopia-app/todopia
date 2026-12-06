package com.todopia.feature.search

import com.todopia.model.schedule.DayName
import com.todopia.model.search.SearchHit
import com.todopia.model.search.SearchResult
import com.todopia.model.search.Snippet
import com.todopia.model.search.TextRange
import com.todopia.model.sidebar.Hue
import com.todopia.model.store.MapPlannerReader
import java.time.LocalDate
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertIs
import kotlin.test.assertNull
import kotlin.test.assertTrue
import todopia.sync.v1.ScheduleKind
import todopia.sync.v1.TaskStatus

class SearchRowsTest {
    private fun hit(id: String, inTitle: Boolean = true, snippet: Snippet? = null) =
        SearchHit(id, 1.0, listOf("x"), inTitle, snippet)

    private val everyoneLives: (String) -> Boolean = { true }

    // resultRows (web results.test.ts).

    @Test
    fun openHitsComeFirstThenTheCompletedToggleAndItsHitsWhenOpen() {
        val r = SearchResult(listOf(hit("a"), hit("b")), listOf(hit("c")), 2, 1)
        val closed = resultRows(r, doneOpen = false, everyoneLives)
        assertEquals(listOf("o:a", "o:b", "toggle"), closed.map { it.key })
        assertEquals(1, (closed.last() as ResultRow.Toggle).count)
        val open = resultRows(r, doneOpen = true, everyoneLives)
        assertEquals(listOf("o:a", "o:b", "toggle", "c:c"), open.map { it.key })
        assertTrue((open[2] as ResultRow.Toggle).open)
    }

    @Test
    fun noClosedMatchMeansNoToggle() {
        val rows = resultRows(SearchResult(listOf(hit("a")), emptyList(), 1, 0), doneOpen = true, everyoneLives)
        assertEquals(listOf("o:a"), rows.map { it.key })
    }

    @Test
    fun aHitWhoseTaskIsGoneIsSkipped() {
        val rows = resultRows(SearchResult(listOf(hit("a"), hit("b")), emptyList(), 2, 0), false) { it != "a" }
        assertEquals(listOf("o:b"), rows.map { it.key })
    }

    @Test
    fun aCappedSectionEndsWithTheMoreFooter() {
        val capped = SearchResult(listOf(hit("a")), emptyList(), 5, 0)
        assertEquals(4, (resultRows(capped, false, everyoneLives).last() as ResultRow.More).count)
        // Closed hits past their cap count only while the section is open and has rows.
        val done = SearchResult(emptyList(), listOf(hit("c")), 0, 3)
        assertIs<ResultRow.Toggle>(resultRows(done, false, everyoneLives).last())
        assertEquals(2, (resultRows(done, true, everyoneLives).last() as ResultRow.More).count)
    }

    @Test
    fun openedBeforeItsHitsWereAskedForCountsNothingAsMore() {
        val r = SearchResult(emptyList(), emptyList(), 0, 3)
        assertEquals(listOf("toggle"), resultRows(r, true, everyoneLives).map { it.key })
    }

    // resultMeta (web results.test.ts `resultMeta`).

    private val today = LocalDate.of(2026, 11, 23)
    private val reader = MapPlannerReader(
        lists = mapOf(
            "work" to Seed.lists[1],
            "gone" to Seed.lists[1].copy(id = "gone", name = "Gone", color = "red", deleted_at = NOW)
        ),
        tasks = mapOf(
            "parent" to Seed.task("parent", "Plan"),
            "untitled" to Seed.task("untitled", " "),
            "trashed" to Seed.task("trashed", "Trashed parent").copy(deleted_at = NOW)
        )
    )

    @Test
    fun aDescriptionOnlyHitShowsItsSnippetAndTheListsHue() {
        val snippet = Snippet("buy milk", listOf(TextRange(4, 8)))
        val t = Seed.task("t", "Groceries", "work")
        val m = resultMeta(t, hit("t", inTitle = false, snippet = snippet), reader, ZONE, today)
        assertEquals(Hue.BLUE, m.hue)
        assertEquals(snippet, m.snippet)
        assertNull(m.listName)
    }

    @Test
    fun aHitInTheTitleShowsTheListTheScheduleAndTheParent() {
        val t = Seed.task("t", "Outline", "work").copy(
            parent_task_id = "parent",
            schedule_kind = ScheduleKind.SCHEDULE_KIND_ALL_DAY,
            start_date = "2026-11-23",
            end_date = "2026-11-23"
        )
        val m = resultMeta(t, hit("t", snippet = Snippet("x", emptyList())), reader, ZONE, today)
        assertNull(m.snippet)
        assertEquals("Work", m.listName)
        assertEquals(DayName.TODAY, m.schedule?.from?.name)
        assertEquals("Plan", m.parentTitle)
    }

    @Test
    fun aClosedTaskWithoutADateShowsItsClosingDay() {
        val done = Seed.task("t", "A", "work", status = TaskStatus.TASK_STATUS_DONE, closedAt = "2026-03-03T10:00:00Z")
        assertEquals(
            ClosedOn(false, LocalDate.of(2026, 3, 3)),
            resultMeta(done, hit("t"), reader, ZONE, today).closedOn
        )
        val dropped = done.copy(status = TaskStatus.TASK_STATUS_WONT_DO)
        assertEquals(
            ClosedOn(true, LocalDate.of(2026, 3, 3)),
            resultMeta(dropped, hit("t"), reader, ZONE, today).closedOn
        )
        assertNull(resultMeta(Seed.task("t", "Open", "work"), hit("t"), reader, ZONE, today).closedOn)
    }

    @Test
    fun aBacklogTaskIsMarkedEitherWay() {
        val t = Seed.task("t", "Later", "work", status = TaskStatus.TASK_STATUS_BACKLOG)
        assertTrue(resultMeta(t, hit("t"), reader, ZONE, today).backlog)
        assertTrue(resultMeta(t, hit("t", false, Snippet("s", emptyList())), reader, ZONE, today).backlog)
    }

    @Test
    fun aTrashedListOrParentAndAMissingListAreLeftOut() {
        val inGone = Seed.task("t", "A", "gone").copy(parent_task_id = "trashed")
        val m = resultMeta(inGone, hit("t"), reader, ZONE, today)
        assertEquals(Hue.NEUTRAL, m.hue)
        assertNull(m.listName)
        assertNull(m.parentTitle)
        val noList = resultMeta(Seed.task("t", "A", "nowhere"), hit("t"), reader, ZONE, today)
        assertNull(noList.listName)
        assertEquals(
            "",
            resultMeta(
                Seed.task("t", "A", "work").copy(parent_task_id = "untitled"),
                hit("t"),
                reader,
                ZONE,
                today
            ).parentTitle?.trim()
        )
    }

    // marked (the matched words).

    @Test
    fun theMatchedRangesAreSemiBoldAndTheTextIsUnchanged() {
        val s = marked("buy milk now", listOf(TextRange(4, 8)))
        assertEquals("buy milk now", s.text)
        assertEquals(1, s.spanStyles.size)
        assertEquals(4, s.spanStyles[0].start)
        assertEquals(8, s.spanStyles[0].end)
        assertTrue(marked("plain", emptyList()).spanStyles.isEmpty())
    }
}
