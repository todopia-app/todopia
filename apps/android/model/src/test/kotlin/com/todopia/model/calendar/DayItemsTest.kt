package com.todopia.model.calendar

import com.todopia.core.epochDayOfIso
import com.todopia.core.zoneOf
import com.todopia.model.repeat.Series
import com.todopia.model.schedule.scheduleOf
import com.todopia.model.view.allDayTask
import com.todopia.model.view.day
import com.todopia.model.view.mkTask
import com.todopia.model.view.reader
import com.todopia.model.view.repeatingAllDay
import com.todopia.model.view.repeatingTimed
import com.todopia.model.view.timedTask
import com.todopia.model.view.ts
import java.time.ZoneId
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue
import todopia.sync.v1.RepeatMode
import todopia.sync.v1.Task
import todopia.sync.v1.TaskStatus

// Ports web/src/lib/model/calendar.test.ts (dayItems, mergeHeader, occurrenceItems, mergeHeader of occurrences).

private val BERLIN = ZoneId.of("Europe/Berlin")
private val NEW_YORK = ZoneId.of("America/New_York")
private const val BERLIN_ID = "Europe/Berlin"

/** C1 off: no rendered day is before a series' today. */
private const val LONG_AGO = -100_000_000

private fun items(vararg tasks: Task) = reader(tasks = tasks.toList())

private fun grid(
    id: String,
    startMin: Int,
    endMin: Int,
    d: String,
    occ: String? = null,
    done: Boolean = false,
    wontDo: Boolean = false
) = GridItem(
    id = id,
    task = id,
    occ = occ,
    day = day(d),
    startMin = startMin,
    endMin = endMin,
    done = done,
    wontDo = wontDo
)

private fun bar(
    id: String,
    from: String,
    to: String = from,
    startMin: Int? = null,
    occ: String? = null,
    key: String? = null,
    done: Boolean = false,
    wontDo: Boolean = false
) = HeaderItem(
    id = id, task = id, occ = occ,
    from = day(
        from
    ),
    to = day(to), startMin = startMin, key = key, done = done, wontDo = wontDo
)

private fun on(r: com.todopia.model.store.PlannerReader, d: String, zone: ZoneId = BERLIN) = dayItems(r, day(d), zone)

private fun byId(xs: List<GridItem>) = xs.sortedBy { it.id }

class DayItemsTest {
    @Test
    fun `puts a timed task inside the day on the grid, in wall-clock minutes`() {
        val r = items(timedTask("a", "2026-11-16T08:00:00Z", "2026-11-16T09:30:00Z")) // 09:00-10:30 Berlin
        val i = on(r, "2026-11-16")
        assertEquals(listOf(grid("a", 540, 630, "2026-11-16")), i.grid)
        assertEquals(emptyList(), i.header)
    }

    @Test
    fun `excludes trashed and backlog tasks, flags done ones`() {
        val r = items(
            timedTask("live", "2026-11-16T08:00:00Z", "2026-11-16T09:00:00Z"),
            timedTask("trashed", "2026-11-16T08:00:00Z", "2026-11-16T09:00:00Z").copy(deleted_at = ts(1)),
            timedTask(
                "backlog",
                "2026-11-16T08:00:00Z",
                "2026-11-16T09:00:00Z",
                status = TaskStatus.TASK_STATUS_BACKLOG
            ),
            timedTask("done", "2026-11-16T10:00:00Z", "2026-11-16T11:00:00Z", status = TaskStatus.TASK_STATUS_DONE),
            allDayTask("trashedAll", "2026-11-16").copy(deleted_at = ts(1)),
            allDayTask("backlogAll", "2026-11-16", status = TaskStatus.TASK_STATUS_BACKLOG),
            allDayTask("doneAll", "2026-11-16", status = TaskStatus.TASK_STATUS_DONE)
        )
        val i = on(r, "2026-11-16")
        assertEquals(listOf("done" to true, "live" to false), byId(i.grid).map { it.id to it.done })
        assertEquals(listOf("doneAll" to true), i.header.map { it.id to it.done })
    }

    @Test
    fun `a note is never on the calendar`() {
        val r =
            items(timedTask("n", "2026-11-16T08:00:00Z", "2026-11-16T09:00:00Z", status = TaskStatus.TASK_STATUS_NOTE))
        assertEquals(DayItems.EMPTY, on(r, "2026-11-16"))
    }

    @Test
    fun `a timed task crossing local midnight is a header item, not a grid item`() {
        val r = items(timedTask("night", "2026-11-16T22:00:00Z", "2026-11-17T00:00:00Z")) // 23:00-01:00 Berlin
        for (d in listOf("2026-11-16", "2026-11-17")) {
            val i = on(r, d)
            assertEquals(emptyList(), i.grid)
            assertEquals(listOf(bar("night", "2026-11-16", "2026-11-17", startMin = 1380)), i.header)
        }
    }

    @Test
    fun `a task ending exactly at local midnight ends at minute 1440 of its day`() {
        val r = items(timedTask("late", "2026-11-16T21:00:00Z", "2026-11-16T23:00:00Z")) // 22:00-24:00 Berlin
        assertEquals(listOf(grid("late", 1320, 1440, "2026-11-16")), on(r, "2026-11-16").grid)
        assertEquals(emptyList(), on(r, "2026-11-17").grid)
    }

    @Test
    fun `shows a timed card at the wall time of the zone asked for`() {
        val r = items(timedTask("x", "2026-11-15T23:30:00Z", "2026-11-16T00:30:00Z"))
        // Berlin: 00:30-01:30 on the 16th. New York: 18:30-19:30 on the 15th.
        assertEquals(listOf(grid("x", 30, 90, "2026-11-16")), on(r, "2026-11-16").grid)
        assertEquals(emptyList(), on(r, "2026-11-15").grid)
        assertEquals(listOf(grid("x", 1110, 1170, "2026-11-15")), on(r, "2026-11-15", NEW_YORK).grid)
        assertEquals(emptyList(), on(r, "2026-11-16", NEW_YORK).grid)
    }

    @Test
    fun `keeps an all-day bar on its floating dates whatever the zone`() {
        val r = items(allDayTask("trip", "2026-11-16", "2026-11-18"))
        for (zone in listOf("Europe/Berlin", "America/New_York", "Pacific/Auckland").map(ZoneId::of)) {
            assertEquals(emptyList(), on(r, "2026-11-15", zone).header)
            assertEquals(listOf(bar("trip", "2026-11-16", "2026-11-18")), on(r, "2026-11-17", zone).header)
            assertEquals(emptyList(), on(r, "2026-11-19", zone).header)
        }
    }

    @Test
    fun `lays a 23 h spring-forward day out`() {
        // Berlin 2026-03-29: 02:00 -> 03:00. 01:30 CET = 00:30Z, 03:30 CEST = 01:30Z.
        val r = items(
            timedTask("jump", "2026-03-29T00:30:00Z", "2026-03-29T01:30:00Z"),
            timedTask("eve", "2026-03-29T20:00:00Z", "2026-03-29T22:00:00Z")
        )
        val g = on(r, "2026-03-29").grid
        assertEquals(
            listOf(
                grid("eve", 1320, 1440, "2026-03-29"), // 22:00-24:00 CEST
                grid("jump", 90, 210, "2026-03-29") // 01:30-03:30 wall clock
            ),
            byId(g)
        )
        for (v in layoutDay(g).values) assertTrue(v.column < v.columns)
    }

    @Test
    fun `places a card in the repeated fall-back hour by wall clock`() {
        // Berlin 2026-10-25: 03:00 CEST -> 02:00 CET. 02:30 first pass = 00:30Z, second = 01:30Z.
        val r = items(
            timedTask("first", "2026-10-25T00:30:00Z", "2026-10-25T00:45:00Z"),
            timedTask("second", "2026-10-25T01:30:00Z", "2026-10-25T01:45:00Z")
        )
        assertEquals(
            listOf(grid("first", 150, 165, "2026-10-25"), grid("second", 150, 165, "2026-10-25")),
            byId(on(r, "2026-10-25").grid)
        )
    }

    @Test
    fun `a card that ends in the repeated hour before its wall-clock start gets no negative height`() {
        // 02:50 CEST (00:50Z) to 02:10 CET (01:10Z): 20 minutes long, but the wall clock reads 02:50 to 02:10.
        val r = items(timedTask("loop", "2026-10-25T00:50:00Z", "2026-10-25T01:10:00Z"))
        val i = on(r, "2026-10-25")
        assertEquals(emptyList(), i.header)
        assertEquals(listOf(grid("loop", 170, 170, "2026-10-25")), i.grid)
        // zero height in the model: the layout packs it as 15 minutes
        val next = grid("next", 180, 200, "2026-10-25")
        assertEquals(ColumnPlacement(1, 2), layoutDay(i.grid + next)["next"])
        assertEquals(ColumnPlacement(0, 1), layoutDay(i.grid + next.copy(startMin = 185))["next"])
    }

    @Test
    fun `shows a 300-day all-day task and a 14-day timed task on every day they cover`() {
        val r = items(
            allDayTask("year", "2026-01-10", "2026-11-06"),
            timedTask("fortnight", "2026-11-02T10:00:00Z", "2026-11-16T10:00:00Z")
        )
        var d = day("2026-01-10")
        while (d <= day("2026-11-06")) {
            assertTrue("year" in dayItems(r, d, BERLIN).header.map { it.id })
            d += 17
        }
        assertEquals(listOf("fortnight", "year"), on(r, "2026-11-06").header.map { it.id }.sorted())
        assertEquals(listOf("fortnight"), on(r, "2026-11-07").header.map { it.id })
        assertTrue("fortnight" in on(r, "2026-11-02").header.map { it.id })
        assertTrue("fortnight" in on(r, "2026-11-16").header.map { it.id })
        assertEquals(emptyList(), on(r, "2026-11-17").header)
    }

    @Test
    fun `a won't-do item carries wontDo not done, a done one done only`() {
        val w = TaskStatus.TASK_STATUS_WONT_DO
        val r = items(
            timedTask("w", "2026-11-16T08:00:00Z", "2026-11-16T09:00:00Z", status = w),
            allDayTask("wa", "2026-11-16", status = w),
            timedTask("d", "2026-11-16T10:00:00Z", "2026-11-16T11:00:00Z", status = TaskStatus.TASK_STATUS_DONE)
        )
        val i = on(r, "2026-11-16")
        assertEquals(
            listOf(grid("d", 660, 720, "2026-11-16", done = true), grid("w", 540, 600, "2026-11-16", wontDo = true)),
            byId(i.grid)
        )
        assertEquals(listOf(bar("wa", "2026-11-16", wontDo = true)), i.header)
    }

    @Test
    fun `a day of a window's items is that day's own items`() {
        // Android reads a week per pass and splits it: each day must be what a pass of its own gives.
        val r = items(
            timedTask("a", "2026-11-16T08:00:00Z", "2026-11-16T09:00:00Z"),
            timedTask("b", "2026-11-16T08:00:00Z", "2026-11-16T10:00:00Z"),
            timedTask("night", "2026-11-17T21:00:00Z", "2026-11-18T03:00:00Z"),
            timedTask("fortnight", "2026-11-02T10:00:00Z", "2026-11-16T10:00:00Z"),
            allDayTask("trip", "2026-11-14", "2026-11-17"),
            allDayTask("one", "2026-11-19", status = TaskStatus.TASK_STATUS_DONE),
            allDayTask("outside", "2026-12-01")
        )
        val week = dayItems(r, day("2026-11-14"), day("2026-11-20"), BERLIN)
        for (d in day("2026-11-14")..day("2026-11-20")) assertEquals(dayItems(r, d, BERLIN), week.on(d), "day $d")
        assertEquals(DayItems.EMPTY, week.on(day("2026-11-25")))
    }

    @Test
    fun `ignores unscheduled tasks and tasks of other days`() {
        val r = items(
            mkTask("none"),
            allDayTask("other", "2026-11-20"),
            timedTask("t", "2026-11-20T08:00:00Z", "2026-11-20T09:00:00Z")
        )
        assertEquals(DayItems.EMPTY, on(r, "2026-11-16"))
    }

    @Test
    fun `a window gives each card on its day and every bar once`() {
        val r = items(
            timedTask("a", "2026-11-16T08:00:00Z", "2026-11-16T09:00:00Z"),
            timedTask("b", "2026-11-18T08:00:00Z", "2026-11-18T09:00:00Z"),
            timedTask("outside", "2026-11-30T08:00:00Z", "2026-11-30T09:00:00Z"),
            allDayTask("trip", "2026-11-14", "2026-11-17"),
            timedTask("night", "2026-11-18T22:00:00Z", "2026-11-18T23:30:00Z")
        )
        val i = dayItems(r, day("2026-11-16"), day("2026-11-22"), BERLIN)
        assertEquals(listOf("a" to day("2026-11-16"), "b" to day("2026-11-18")), i.grid.map { it.id to it.day })
        assertEquals(listOf("trip", "night"), i.header.map { it.id })
    }

    @Test
    fun `dayItems carries a task's header key, and none when it is empty`() {
        val r = items(allDayTask("k", "2026-11-16").copy(header_sort_key = "a3"), allDayTask("n", "2026-11-16"))
        val header = on(r, "2026-11-16").header
        assertEquals("a3", header.first { it.id == "k" }.key)
        assertNull(header.first { it.id == "n" }.key)
    }
}

class MergeHeaderTest {
    private fun window(
        r: com.todopia.model.store.PlannerReader,
        from: String,
        to: String,
        zone: ZoneId
    ): List<HeaderItem> {
        val perDay = (day(from)..day(to)).map { dayItems(r, it, zone).header }
        return mergeHeader(perDay)
    }

    @Test
    fun `merges the per-day headers of a window into what a read of the whole window finds`() {
        val r = items(
            allDayTask("trip", "2026-11-14", "2026-11-17"),
            allDayTask("single", "2026-11-19"),
            allDayTask("year", "2026-01-10", "2026-11-06"),
            allDayTask("long", "2026-01-10", "2026-11-12"),
            allDayTask("longer", "2026-02-01", "2026-12-20"),
            allDayTask("later", "2026-11-30"),
            timedTask("night", "2026-11-18T22:00:00Z", "2026-11-18T23:30:00Z"),
            timedTask("inside", "2026-11-18T08:00:00Z", "2026-11-18T09:00:00Z"),
            allDayTask("gone", "2026-11-16").copy(deleted_at = ts(1)),
            allDayTask("back", "2026-11-16", status = TaskStatus.TASK_STATUS_BACKLOG),
            allDayTask("done", "2026-11-17", status = TaskStatus.TASK_STATUS_DONE)
        )
        val expected = listOf(
            bar("longer", "2026-02-01", "2026-12-20"),
            bar("trip", "2026-11-14", "2026-11-17"),
            bar("done", "2026-11-17", done = true),
            bar("night", "2026-11-18", "2026-11-19", startMin = 1380),
            bar("single", "2026-11-19")
        )
        assertEquals(expected, window(r, "2026-11-16", "2026-11-22", BERLIN))
        // The one-call window gives the same.
        assertEquals(expected, dayItems(r, day("2026-11-16"), day("2026-11-22"), BERLIN).header)
    }

    @Test
    fun `includes a 300-day bar that covers the window and none that ended before it`() {
        val r = items(allDayTask("cover", "2026-01-01", "2026-11-28"), allDayTask("over", "2026-01-01", "2026-11-10"))
        assertEquals(listOf("cover"), window(r, "2026-11-16", "2026-11-22", BERLIN).map { it.id })
    }

    @Test
    fun `takes the first occurrence of an id and orders by start, longer first, then id`() {
        val a = bar("a", "2026-11-16", "2026-11-17")
        val b = bar("b", "2026-11-16", "2026-11-19")
        val c = bar("c", "2026-11-16", "2026-11-19")
        val early = bar("e", "2026-11-14")
        val merged = mergeHeader(listOf(listOf(c, a), listOf(a, b), listOf(early, b.copy(done = true))))
        assertEquals(listOf(early, b, c, a), merged)
        assertFalse(merged[1].done)
        assertEquals(emptyList(), mergeHeader(emptyList()))
        assertEquals(emptyList(), mergeHeader(listOf(emptyList(), emptyList())))
    }

    @Test
    fun `finds a bar only in a zone where the task crosses midnight (Lisbon vs Berlin)`() {
        // 23:30Z-01:30Z is 00:30-02:30 on Nov 16 in Berlin (a card, no bar) but crosses midnight in Lisbon.
        val r = items(timedTask("x", "2026-11-15T23:30:00Z", "2026-11-16T01:30:00Z", "Europe/Lisbon"))
        assertEquals(emptyList(), window(r, "2026-11-16", "2026-11-16", BERLIN))
        assertEquals(
            listOf(bar("x", "2026-11-15", "2026-11-16", startMin = 1410)),
            window(r, "2026-11-16", "2026-11-16", ZoneId.of("Europe/Lisbon"))
        )
    }

    @Test
    fun `mergeHeader orders the window by headerOrder`() {
        val x = bar("x", "2026-11-16")
        val y = bar("y", "2026-11-16", key = "a1")
        val z = bar("z", "2026-11-17", key = "a0z")
        assertEquals(listOf("y", "x", "z"), mergeHeader(listOf(listOf(x, y), listOf(z))).map { it.id })
    }
}

class ItemKeyTest {
    @Test
    fun `is the task id, with the date only for a virtual occurrence, and parseItemKey reads it back`() {
        assertEquals("s", itemKey("s"))
        assertEquals("s", itemKey("s", "2026-11-23"))
        assertEquals("s/2026-11-23", itemKey("s", "2026-11-23", true))
        assertEquals(ItemKey("s", "2026-11-23"), parseItemKey("s/2026-11-23"))
        assertEquals(ItemKey("s", null), parseItemKey("s"))
    }
}

class RepeatingDayItemsTest {
    @Test
    fun `every item carries its task, a due-mode series' item its current occurrence, others none`() {
        val ny = repeatingTimed("ny", "FREQ=DAILY", "2026-11-16T01:30:00Z", "2026-11-16T02:30:00Z", "America/New_York")
        val r = items(
            timedTask("plain", "2026-11-16T08:00:00Z", "2026-11-16T09:00:00Z"),
            repeatingAllDay("due", "FREQ=DAILY", "2026-11-16"),
            repeatingAllDay("comp", "FREQ=DAILY", "2026-11-16").copy(repeat_mode = RepeatMode.REPEAT_MODE_COMPLETION),
            repeatingAllDay("over", "FREQ=DAILY", "2026-11-16").copy(status = TaskStatus.TASK_STATUS_DONE),
            // 20:30 in New York on the 15th is 02:30 on the 16th in Berlin: the occurrence is New York's date.
            ny
        )
        val i = on(r, "2026-11-16")
        assertEquals(
            listOf(grid("ny", 150, 210, "2026-11-16", occ = "2026-11-15"), grid("plain", 540, 600, "2026-11-16")),
            byId(i.grid)
        )
        assertEquals(
            listOf(
                bar("comp", "2026-11-16"),
                bar("due", "2026-11-16", occ = "2026-11-16"),
                bar("over", "2026-11-16", done = true)
            ),
            i.header.sortedBy { it.id }
        )
    }
}

private fun occ(
    r: com.todopia.model.store.PlannerReader,
    d: Int,
    zone: ZoneId = BERLIN,
    todayIn: (ZoneId) -> Int = { LONG_AGO }
) = occurrenceItems(calendarSeries(r), d, d, zone, todayIn)

private fun occ(
    r: com.todopia.model.store.PlannerReader,
    d: String,
    zone: ZoneId = BERLIN,
    todayIn: (ZoneId) -> Int = { LONG_AGO }
) = occ(r, day(d), zone, todayIn)

class OccurrenceItemsTest {
    private fun vbar(
        id: String,
        date: String,
        from: String = date,
        to: String = date,
        startMin: Int? = null,
        key: String? = null
    ) = bar(id, from, to, startMin, occ = date, key = key).copy(id = "$id/$date", virtual = true)

    private fun vgrid(id: String, date: String, d: String, startMin: Int, endMin: Int) =
        grid(id, startMin, endMin, d, occ = date).copy(id = "$id/$date", virtual = true)

    @Test
    fun `an all-day weekly series gives a virtual bar on each later rule date, none on its current date or between`() {
        val r = items(repeatingAllDay("s", "FREQ=WEEKLY;BYDAY=MO", "2026-11-16"))
        assertEquals(DayItems.EMPTY, occ(r, "2026-11-16"))
        assertEquals(DayItems.EMPTY, occ(r, "2026-11-19"))
        assertEquals(DayItems(emptyList(), listOf(vbar("s", "2026-11-23"))), occ(r, "2026-11-23"))
        assertEquals(listOf("s/2026-11-30"), occ(r, "2026-11-30").header.map { it.id })
    }

    @Test
    fun `a 3-day series shows each occurrence on every day it covers, the window's header once per occurrence`() {
        val r = items(repeatingAllDay("s", "FREQ=WEEKLY;BYDAY=SA", "2026-11-14", "2026-11-16"))
        val sat = vbar("s", "2026-11-21", to = "2026-11-23")
        for (d in listOf("2026-11-21", "2026-11-22", "2026-11-23")) assertEquals(listOf(sat), occ(r, d).header)
        assertEquals(emptyList(), occ(r, "2026-11-24").header)
        // The week Mon 23 - Sun 29: the occurrence from Saturday runs in, the next one starts on the 28th.
        val perDay = (day("2026-11-23")..day("2026-11-29")).map { dayItems(r, it, BERLIN).header + occ(r, it).header }
        assertEquals(
            listOf(
                Triple("s/2026-11-21", day("2026-11-21"), day("2026-11-23")),
                Triple("s/2026-11-28", day("2026-11-28"), day("2026-11-30"))
            ),
            mergeHeader(perDay).map { Triple(it.id, it.from, it.to) }
        )
        // The one-call window agrees.
        val window = occurrenceItems(calendarSeries(r), day("2026-11-23"), day("2026-11-29"), BERLIN) { LONG_AGO }
        assertEquals(listOf("s/2026-11-21", "s/2026-11-28"), window.header.map { it.id })
    }

    @Test
    fun `a timed daily series in New York seen from Berlin has New York dates at the Berlin wall clock`() {
        val r = items(
            // 09:00 NY = 15:00 Berlin
            repeatingTimed("ny", "FREQ=DAILY", "2026-11-16T14:00:00Z", "2026-11-16T15:00:00Z", "America/New_York"),
            // 20:30 NY on the 16th = 02:30 Berlin on the 17th
            repeatingTimed("late", "FREQ=DAILY", "2026-11-17T01:30:00Z", "2026-11-17T02:30:00Z", "America/New_York")
        )
        assertEquals(DayItems.EMPTY, occ(r, "2026-11-16"))
        assertEquals(listOf(vgrid("ny", "2026-11-17", "2026-11-17", 900, 960)), byId(occ(r, "2026-11-17").grid))
        assertEquals(
            listOf(
                vgrid("late", "2026-11-17", "2026-11-18", 150, 210),
                vgrid("ny", "2026-11-18", "2026-11-18", 900, 960)
            ),
            byId(occ(r, "2026-11-18").grid)
        )
    }

    @Test
    fun `places every occurrence where dayItems would place it as a task, across both Berlin DST changes`() {
        val series = listOf(
            // 01:30-02:30 CET: the spring gap on the 29th
            repeatingTimed("night", "FREQ=DAILY", "2026-03-24T00:30:00Z", "2026-03-24T01:30:00Z", BERLIN_ID),
            // 02:30 CEST: the repeated hour on the 25th
            repeatingTimed("fall", "FREQ=DAILY", "2026-10-21T00:30:00Z", "2026-10-21T01:00:00Z", BERLIN_ID),
            // 23:00-01:00: a bar every night
            repeatingTimed("eve", "FREQ=DAILY", "2026-03-24T22:00:00Z", "2026-03-25T00:00:00Z", BERLIN_ID),
            repeatingTimed(
                "ny",
                "FREQ=WEEKLY;BYDAY=MO,TH,SA",
                "2026-03-23T03:00:00Z",
                "2026-03-23T04:00:00Z",
                "America/New_York"
            ),
            repeatingTimed("ny2", "FREQ=DAILY", "2026-10-20T14:00:00Z", "2026-10-20T15:00:00Z", "America/New_York")
        )
        val r = items(*series.toTypedArray())
        fun shape(i: CalendarItem): List<Any?> = when (i) {
            is GridItem -> listOf(i.startMin, i.endMin, null, null)
            is HeaderItem -> listOf(i.startMin, null, i.from, i.to)
        }
        for ((first, last) in listOf("2026-03-25" to "2026-04-02", "2026-10-22" to "2026-10-30")) {
            for (d in day(first)..day(last)) {
                val expected = ArrayList<Pair<String, List<Any?>>>()
                for (t in series) {
                    val s = checkNotNull(Series.of(t))
                    for (o in s.futureOccurrences(d - 3, d + 3)) {
                        val sched = s.occurrenceSchedule(o) as com.todopia.model.schedule.Schedule.Timed
                        val plain = timedTask(
                            "${t.id}/x",
                            sched.startAt.toString(),
                            sched.endAt.toString(),
                            sched.tz
                        )
                        val got = dayItems(items(plain), d, BERLIN)
                        for (i in got.grid + got.header) {
                            expected += itemKey(t.id, com.todopia.core.isoOfEpochDay(o), true) to shape(i).let {
                                if (i is GridItem) listOf(i.startMin, i.endMin, null, null) else it
                            }
                        }
                    }
                }
                val got = occurrenceItems(calendarSeries(r), d, d, BERLIN) { LONG_AGO }
                val actual = (got.grid + got.header).map { it.id to shape(it) }
                assertEquals(
                    expected.sortedBy {
                        it.first
                    },
                    actual.sortedBy { it.first },
                    "day ${com.todopia.core.isoOfEpochDay(d)}"
                )
            }
        }
    }

    @Test
    fun `leaves out exdates and the dates past COUNT`() {
        val r = items(repeatingAllDay("s", "FREQ=DAILY;COUNT=3", "2026-11-16").copy(exdates = listOf("2026-11-17")))
        assertEquals(emptyList(), occ(r, "2026-11-17").header)
        assertEquals(listOf("s/2026-11-18"), occ(r, "2026-11-18").header.map { it.id })
        assertEquals(emptyList(), occ(r, "2026-11-19").header)
    }

    @Test
    fun `a repeating subtask draws its occurrences as a top-level series does`() {
        // ADR 0068.
        val r = items(repeatingAllDay("s", "FREQ=WEEKLY;BYDAY=MO", "2026-11-16").copy(parent_task_id = "p"))
        assertEquals(listOf("s" to "2026-11-16"), dayItems(r, day("2026-11-16"), BERLIN).header.map { it.id to it.occ })
        assertEquals(
            listOf(Triple("s/2026-11-23", "s", "2026-11-23")),
            occ(r, "2026-11-23").header.map { Triple(it.id, it.task, it.occ) }
        )
    }

    @Test
    fun `draws nothing for a completion-mode, done, trashed or backlog series`() {
        val r = items(
            repeatingAllDay("comp", "FREQ=DAILY", "2026-11-16").copy(repeat_mode = RepeatMode.REPEAT_MODE_COMPLETION),
            repeatingAllDay("done", "FREQ=DAILY", "2026-11-16").copy(status = TaskStatus.TASK_STATUS_DONE),
            repeatingAllDay("gone", "FREQ=DAILY", "2026-11-16").copy(deleted_at = ts(1)),
            repeatingAllDay("back", "FREQ=DAILY", "2026-11-16").copy(status = TaskStatus.TASK_STATUS_BACKLOG)
        )
        assertEquals(emptyList(), calendarSeries(r))
        assertEquals(DayItems.EMPTY, occ(r, "2026-11-18"))
    }

    @Test
    fun `C1 none on a day before the series' today, one begun before today that still covers it shows`() {
        val r = items(
            repeatingAllDay("s", "FREQ=WEEKLY;BYDAY=SA", "2026-11-14", "2026-11-16"),
            repeatingTimed("ny", "FREQ=DAILY", "2026-11-16T14:00:00Z", "2026-11-16T15:00:00Z", "America/New_York")
        )
        val asked = HashSet<ZoneId>()
        val todayIn = { zone: ZoneId ->
            asked += zone
            day("2026-11-22")
        }
        assertEquals(DayItems.EMPTY, occ(r, "2026-11-21", BERLIN, todayIn))
        assertEquals(listOf("s/2026-11-21"), occ(r, "2026-11-22", BERLIN, todayIn).header.map { it.id })
        assertEquals(listOf("ny/2026-11-22"), occ(r, "2026-11-22", BERLIN, todayIn).grid.map { it.id })
        // An all-day series' today is the calendar's (the device's), a timed one's that of its zone.
        assertEquals(setOf(BERLIN, NEW_YORK), asked)
    }

    @Test
    fun `C1 across zones a timed series ahead of the device draws each occurrence by its own zone's today`() {
        // Daily 03:00 in Berlin; the device is in New York at 2026-11-17T01:30Z: 02:30 on the 17th in Berlin (its
        // today), 20:30 on the 16th in New York. Berlin's 17th is New York's 16th at 21:00.
        val r = items(repeatingTimed("s", "FREQ=DAILY", "2026-11-15T02:00:00Z", "2026-11-15T03:00:00Z", BERLIN_ID))
        val todays = mapOf(BERLIN to day("2026-11-17"), NEW_YORK to day("2026-11-16"))
        val todayIn = { zone: ZoneId -> todays.getValue(zone) }
        assertEquals(
            listOf(vgrid("s", "2026-11-17", "2026-11-16", 1260, 1320)),
            occ(r, "2026-11-16", NEW_YORK, todayIn).grid
        )
        // Berlin's 16th (New York's 15th at 21:00) is past in Berlin: not drawn.
        assertEquals(emptyList(), occ(r, "2026-11-15", NEW_YORK, todayIn).grid)
        assertEquals(listOf("s/2026-11-18"), occ(r, "2026-11-17", NEW_YORK, todayIn).grid.map { it.id })
    }

    @Test
    fun `occurrenceItems carries the series' key`() {
        val r = items(repeatingAllDay("s", "FREQ=WEEKLY;BYDAY=MO", "2026-11-16").copy(header_sort_key = "b1"))
        assertEquals("b1", occ(r, "2026-11-23").header[0].key)
    }

    @Test
    fun `mergeHeader keeps two occurrences of one all-day series and the series' own bar`() {
        val r = items(repeatingAllDay("s", "FREQ=DAILY", "2026-11-16", "2026-11-17"))
        val perDay = (day("2026-11-16")..day("2026-11-18")).map { dayItems(r, it, BERLIN).header + occ(r, it).header }
        assertEquals(listOf("s", "s/2026-11-17", "s/2026-11-18"), mergeHeader(perDay).map { it.id })
    }

    @Test
    fun `current occurrence of a due series is its schedule's date`() {
        val t = repeatingAllDay("s", "FREQ=DAILY", "2026-11-16")
        assertEquals(epochDayOfIso("2026-11-16"), checkNotNull(Series.of(t)).anchor)
        assertEquals(com.todopia.model.schedule.Schedule.AllDay("2026-11-16", "2026-11-16"), scheduleOf(t))
        assertNull(zoneOf("Local"))
    }
}
