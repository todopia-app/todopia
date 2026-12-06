package com.todopia.model.calendar

import com.todopia.model.view.day
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNotSame
import kotlin.test.assertSame
import kotlin.test.assertTrue

// Ports web/src/lib/model/calendar.test.ts (keepUnchanged, layoutDay, layoutHeader, headerOrder, header keys).

private fun g(id: String, startMin: Int, endMin: Int) =
    GridItem(id = id, task = id, day = 0, startMin = startMin, endMin = endMin)

private fun h(id: String, from: String, to: String = from) =
    HeaderItem(id = id, task = id, from = day(from), to = day(to))

private fun hk(id: String, key: String, from: String, to: String = from) = h(id, from, to).copy(key = key)

class KeepUnchangedTest {
    @Test
    fun `is the previous list itself when nothing changed`() {
        val prev = listOf(g("a", 60, 120), g("b", 90, 150))
        assertSame(prev, keepUnchanged(prev, listOf(g("a", 60, 120), g("b", 90, 150))))
        val none = emptyList<GridItem>()
        assertSame(none, keepUnchanged(none, emptyList()))
    }

    @Test
    fun `keeps the objects of unchanged items and takes the changed ones`() {
        val prev = listOf(g("a", 60, 120), g("b", 90, 150), g("c", 200, 260))
        val next = keepUnchanged(prev, listOf(g("a", 60, 120), g("b", 270, 330), g("c", 200, 260)))
        assertNotSame(prev, next)
        assertEquals(listOf(g("a", 60, 120), g("b", 270, 330), g("c", 200, 260)), next)
        assertSame(prev[0], next[0])
        assertNotSame(prev[1], next[1])
        assertSame(prev[2], next[2])
        // A done flag is a change too.
        val flagged = keepUnchanged(prev, listOf(g("a", 60, 120).copy(done = true), prev[1], prev[2]))
        assertEquals(g("a", 60, 120).copy(done = true), flagged[0])
    }

    @Test
    fun `follows the new order, additions and removals`() {
        val prev = listOf(g("a", 60, 120), g("b", 90, 150))
        val reordered = keepUnchanged(prev, listOf(g("b", 90, 150), g("a", 60, 120)))
        assertNotSame(prev, reordered)
        assertSame(prev[1], reordered[0])
        assertSame(prev[0], reordered[1])
        val removed = keepUnchanged(prev, listOf(g("a", 60, 120)))
        assertEquals(listOf(g("a", 60, 120)), removed)
        assertSame(prev[0], removed[0])
        val added = keepUnchanged(prev, listOf(g("a", 60, 120), g("b", 90, 150), g("c", 0, 30)))
        assertEquals(3, added.size)
        assertSame(prev[1], added[1])
        assertEquals(listOf(g("a", 60, 120)), keepUnchanged(emptyList(), listOf(g("a", 60, 120))))
    }

    @Test
    fun `compares header items by every field, an optional start included`() {
        val bar = HeaderItem(id = "h", task = "h", from = 10, to = 12)
        val timedBar = bar.copy(startMin = 600)
        val prev = listOf(bar)
        assertSame(prev, keepUnchanged(prev, listOf(bar.copy())))
        assertSame(timedBar, keepUnchanged(prev, listOf(timedBar))[0])
    }
}

class LayoutDayTest {
    @Test
    fun `puts two overlapping items in columns 0 and 1 of 2`() {
        val lay = layoutDay(listOf(g("a", 60, 120), g("b", 90, 150)))
        assertEquals(ColumnPlacement(0, 2), lay["a"])
        assertEquals(ColumnPlacement(1, 2), lay["b"])
    }

    @Test
    fun `gives separate clusters their own widths`() {
        val lay = layoutDay(listOf(g("a", 0, 60), g("b", 60, 120), g("c", 120, 180), g("d", 130, 170)))
        assertEquals(ColumnPlacement(0, 1), lay["a"])
        assertEquals(ColumnPlacement(0, 1), lay["b"])
        assertEquals(ColumnPlacement(0, 2), lay["c"])
        assertEquals(ColumnPlacement(1, 2), lay["d"])
    }

    @Test
    fun `a chain A-B-C with A and C apart reuses column 0 and all three share 2 columns`() {
        val lay = layoutDay(listOf(g("a", 0, 60), g("b", 30, 90), g("c", 60, 120)))
        assertEquals(ColumnPlacement(0, 2), lay["a"])
        assertEquals(ColumnPlacement(1, 2), lay["b"])
        assertEquals(ColumnPlacement(0, 2), lay["c"])
    }

    @Test
    fun `packs a 5-minute task as 15 minutes`() {
        val lay = layoutDay(listOf(g("short", 60, 65), g("next", 70, 100)))
        assertEquals(ColumnPlacement(0, 2), lay["short"])
        assertEquals(ColumnPlacement(1, 2), lay["next"])
        // 15 minutes later they no longer share.
        val apart = layoutDay(listOf(g("short", 60, 65), g("next", 75, 100)))
        assertEquals(ColumnPlacement(0, 1), apart["next"])
    }

    @Test
    fun `orders by start, then longer first, then id, whatever the input order`() {
        val lay = layoutDay(listOf(g("c", 60, 90), g("b", 60, 120), g("a", 60, 90)))
        assertEquals(0, lay["b"]?.column) // longest first
        assertEquals(1, lay["a"]?.column) // then id
        assertEquals(2, lay["c"]?.column)
        assertEquals(3, lay["a"]?.columns)
    }

    @Test
    fun `is empty for no items`() {
        assertTrue(layoutDay(emptyList()).isEmpty())
    }
}

private val RANGE = DayRange(day("2026-11-16"), day("2026-11-22"))

class LayoutHeaderTest {
    @Test
    fun `packs greedily by start, then longer, then id, with column and span`() {
        val r = layoutHeader(
            RANGE,
            listOf(
                h("c", "2026-11-17"),
                h("b", "2026-11-16", "2026-11-17"),
                h("a", "2026-11-16", "2026-11-19"),
                h("d", "2026-11-18")
            )
        )
        val byId = r.lanes.associateBy { it.id }
        assertEquals(Lane("a", 0, 0, 4), byId["a"])
        assertEquals(Lane("b", 1, 0, 2), byId["b"])
        assertEquals(Lane("c", 2, 1, 1), byId["c"])
        assertEquals(Lane("d", 1, 2, 1), byId["d"])
        assertEquals(3, r.laneCount)
    }

    @Test
    fun `clips a bar to the range`() {
        val r = layoutHeader(RANGE, listOf(h("wide", "2026-11-10", "2026-11-30"), h("out", "2026-11-01", "2026-11-05")))
        assertEquals(listOf(Lane("wide", 0, 0, 7)), r.lanes)
    }

    @Test
    fun `with prev, a bar that is still there keeps its lane while a new earlier bar is added`() {
        val first = layoutHeader(RANGE, listOf(h("a", "2026-11-17", "2026-11-18"), h("b", "2026-11-17")))
        val prev = first.lanes.associate { it.id to it.lane }
        assertEquals(listOf(0, 1), listOf(prev["a"], prev["b"]))
        val next = layoutHeader(
            RANGE,
            listOf(h("new", "2026-11-16", "2026-11-19"), h("a", "2026-11-17", "2026-11-18"), h("b", "2026-11-17")),
            prev
        )
        val byId = next.lanes.associate { it.id to it.lane }
        assertEquals(0, byId["a"])
        assertEquals(1, byId["b"])
        assertEquals(2, byId["new"])
        // without prev the new, earlier bar takes lane 0 and pushes the others down
        val repacked = layoutHeader(
            RANGE,
            listOf(h("new", "2026-11-16", "2026-11-19"), h("a", "2026-11-17", "2026-11-18"), h("b", "2026-11-17"))
        )
        assertEquals(1, repacked.lanes.first { it.id == "a" }.lane)
    }

    @Test
    fun `a kept lane that is taken falls back to the lowest free one`() {
        val prev = mapOf("a" to 0, "b" to 0)
        val r = layoutHeader(RANGE, listOf(h("a", "2026-11-16", "2026-11-18"), h("b", "2026-11-17")), prev)
        assertEquals(0, r.lanes.first { it.id == "a" }.lane)
        assertEquals(1, r.lanes.first { it.id == "b" }.lane)
    }

    @Test
    fun `places every bar, however many lanes they need`() {
        val items = listOf(
            h("a", "2026-11-16", "2026-11-18"),
            h("b", "2026-11-16", "2026-11-17"),
            h("c", "2026-11-16"),
            h("d", "2026-11-17")
        )
        val r = layoutHeader(RANGE, items)
        assertEquals(3, r.laneCount)
        assertEquals(listOf("a" to 0, "b" to 1, "c" to 2, "d" to 2), r.lanes.map { it.id to it.lane })
    }

    @Test
    fun `reports no lanes for no items`() {
        assertEquals(HeaderLayout(emptyList(), 0), layoutHeader(RANGE, emptyList()))
    }
}

// Header order (spec 2026-11-18 §5.2, ADR 0021): start day, then keyed by key, then unkeyed longer first, then id.
class HeaderOrderTest {
    private fun order(vararg xs: HeaderItem) = xs.sortedWith(headerOrder).map { it.id }

    @Test
    fun `an earlier start stays above a keyed later one`() {
        assertEquals(listOf("early", "late"), order(hk("late", "a1", "2026-11-17"), h("early", "2026-11-16")))
    }

    @Test
    fun `keyed before unkeyed within a start day`() {
        assertEquals(
            listOf("keyed", "plain"),
            order(h("plain", "2026-11-16", "2026-11-20"), hk("keyed", "z9", "2026-11-16"))
        )
    }

    @Test
    fun `keyed by key`() {
        assertEquals(
            listOf("c", "b", "a"),
            order(hk("b", "a5", "2026-11-16"), hk("a", "a7", "2026-11-16"), hk("c", "a1", "2026-11-16", "2026-11-18"))
        )
    }

    @Test
    fun `unkeyed longer first, then id`() {
        assertEquals(
            listOf("long", "a", "b"),
            order(h("b", "2026-11-16"), h("a", "2026-11-16"), h("long", "2026-11-16", "2026-11-17"))
        )
    }
}

class LayoutHeaderKeysTest {
    @Test
    fun `a short keyed bar above a long one in its group pushes the long one down over its span`() {
        val r =
            layoutHeader(
                RANGE,
                listOf(h("long", "2026-11-16", "2026-11-18"), hk("short", "a1", "2026-11-16"), h("next", "2026-11-17"))
            )
        val lane = r.lanes.associate { it.id to it.lane }
        assertEquals(listOf(0, 1, 0), listOf(lane["short"], lane["long"], lane["next"]))
    }

    @Test
    fun `an earlier group stays on top whatever the keys`() {
        val r = layoutHeader(RANGE, listOf(hk("tue", "a1", "2026-11-17"), h("mon", "2026-11-16", "2026-11-17")))
        val lane = r.lanes.associate { it.id to it.lane }
        assertEquals(listOf(0, 1), listOf(lane["mon"], lane["tue"]))
    }

    @Test
    fun `with prev, a key change keeps the lanes during a scroll, a fresh pack shows the new order`() {
        val first = layoutHeader(RANGE, listOf(hk("a", "a1", "2026-11-16"), hk("b", "a2", "2026-11-16")))
        val prev = first.lanes.associate { it.id to it.lane }
        val swapped = listOf(hk("a", "a3", "2026-11-16"), hk("b", "a2", "2026-11-16"))
        assertEquals(listOf("b" to 1, "a" to 0), layoutHeader(RANGE, swapped, prev).lanes.map { it.id to it.lane })
        assertEquals(listOf("b" to 0, "a" to 1), layoutHeader(RANGE, swapped).lanes.map { it.id to it.lane })
    }
}

class DayProgressTest {
    private fun card(id: String, d: Int, done: Boolean = false, wontDo: Boolean = false) =
        GridItem(id = id, task = id, day = d, startMin = 0, endMin = 60, done = done, wontDo = wontDo)

    private fun bar(id: String, from: Int, to: Int, done: Boolean = false, wontDo: Boolean = false) =
        HeaderItem(id = id, task = id, from = from, to = to, done = done, wontDo = wontDo)

    @Test
    fun `counts the day's cards and the bars covering it, a won't-do task in neither number`() {
        val grid = listOf(card("a", 5, done = true), card("b", 5), card("w", 5, wontDo = true), card("o", 6))
        val header = listOf(bar("x", 4, 6, done = true), bar("wx", 5, 5, wontDo = true))
        assertEquals(DayProgress(2, 3), dayProgress(5, grid, header))
        assertEquals(DayProgress(1, 2), dayProgress(6, grid, header))
        assertEquals(DayProgress(0, 0), dayProgress(9, grid, header))
        val all = dayProgresses(DayRange(4, 7), grid, header)
        assertEquals(listOf(DayProgress(1, 1), DayProgress(2, 3), DayProgress(1, 2), DayProgress(0, 0)), all)
    }

    @Test
    fun `a day of only won't-do tasks has no ring, a day whose every task is done is closed`() {
        val only = dayProgress(1, listOf(card("w", 1, wontDo = true)), emptyList())
        assertEquals(false, only.present)
        val closed = dayProgress(1, listOf(card("a", 1, done = true), card("w", 1, wontDo = true)), emptyList())
        assertTrue(closed.closed)
    }

    @Test
    fun `quiet when nothing is done, and with today-only on another day until it is closed`() {
        val half = DayProgress(1, 2)
        assertEquals(false, half.quiet(isToday = false, todayOnly = false))
        assertEquals(true, half.quiet(isToday = false, todayOnly = true))
        assertEquals(false, half.quiet(isToday = true, todayOnly = true))
        assertEquals(false, DayProgress(2, 2).quiet(isToday = false, todayOnly = true))
        assertEquals(true, DayProgress(0, 2).quiet(isToday = true, todayOnly = false))
    }
}
