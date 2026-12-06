package com.todopia.model.sidebar

import com.todopia.model.view.jsonObject
import com.todopia.model.view.mkList
import com.todopia.model.view.mkTag
import com.todopia.model.view.reader
import kotlin.test.Test
import kotlin.test.assertEquals

// Ports web/src/lib/model/sidebar-view.test.ts.

private val DEFAULTS = SidebarView(GroupBy.LIST, emptyList(), hideScheduled = true, width = 320, hidden = false)

private fun parse(raw: String?) = parseSidebarView(jsonObject(raw))

class SidebarViewTest {
    @Test
    fun `returns defaults for null and unparsable input`() {
        assertEquals(DEFAULTS, parse(null))
        for (raw in listOf("{", "null", "[]", "\"list\"")) assertEquals(DEFAULTS, parse(raw), raw)
    }

    @Test
    fun `falls back per field`() {
        assertEquals(DEFAULTS, parse("""{"groupBy":"date"}"""))
        assertEquals(DEFAULTS, parse("""{"collapsed":"x"}"""))
        assertEquals(DEFAULTS.copy(groupBy = GroupBy.PRIORITY), parse("""{"groupBy":"priority","collapsed":"x"}"""))
        assertEquals(DEFAULTS.copy(collapsed = listOf("a")), parse("""{"groupBy":"date","collapsed":["a"]}"""))
    }

    @Test
    fun `reads the width clamped and rounded, and hidden only when it is true, garbage falls back`() {
        assertEquals(320, SIDEBAR_DEFAULT_WIDTH)
        assertEquals(400, parse("""{"width":400}""").width)
        assertEquals(401, parse("""{"width":400.6}""").width)
        assertEquals(SIDEBAR_MIN_WIDTH, parse("""{"width":10}""").width)
        assertEquals(SIDEBAR_MAX_WIDTH, parse("""{"width":9999}""").width)
        for (w in listOf("\"wide\"", "null", "[]", "{}", "true")) assertEquals(320, parse("""{"width":$w}""").width, w)
        assertEquals(true, parse("""{"hidden":true}""").hidden)
        for (h in listOf("\"true\"", "1", "null", "false")) assertEquals(false, parse("""{"hidden":$h}""").hidden, h)
    }

    @Test
    fun `clampSidebarWidth is a whole number in range, the default for NaN and infinity`() {
        assertEquals(300, clampSidebarWidth(300.4))
        assertEquals(240, clampSidebarWidth(-5.0))
        assertEquals(320, clampSidebarWidth(Double.POSITIVE_INFINITY))
        assertEquals(320, clampSidebarWidth(Double.NaN))
    }

    @Test
    fun `reads the three groupings`() {
        for (g in listOf("list", "priority", "tag")) {
            assertEquals(g, parse("""{"groupBy":"$g"}""").groupBy.stored)
        }
    }

    @Test
    fun `keeps ids it cannot check and every collapse key kind`() {
        val collapsed =
            listOf("0190a000-0000-7000-8000-000000000001", "p3", "t:0190a000-0000-7000-8000-000000000002", "t:none")
        val raw = """{"groupBy":"tag","collapsed":[${collapsed.joinToString(",") { "\"$it\"" }}]}"""
        assertEquals(DEFAULTS.copy(groupBy = GroupBy.TAG, collapsed = collapsed), parse(raw))
    }

    @Test
    fun `keeps at most 500 collapsed keys, dropping the oldest, the first stored`() {
        assertEquals(500, MAX_COLLAPSED)
        val many = List(600) { "k$it" }
        val read = parse("""{"collapsed":[${many.joinToString(",") { "\"$it\"" }}]}""")
        assertEquals(500, read.collapsed.size)
        assertEquals("k100", read.collapsed.first())
        assertEquals("k599", read.collapsed.last())
        assertEquals(many.drop(100), DEFAULTS.copy(collapsed = many).toMap()["collapsed"])
        assertEquals(listOf("a", "b"), DEFAULTS.copy(collapsed = listOf("a", "b")).toMap()["collapsed"])
    }

    @Test
    fun `keeps only string members of collapsed, without duplicates`() {
        assertEquals(DEFAULTS.copy(collapsed = listOf("a", "b")), parse("""{"collapsed":["a",1,null,"b","a"]}"""))
    }

    @Test
    fun `round trips`() {
        val v = SidebarView(GroupBy.PRIORITY, listOf("l1", "p2"), hideScheduled = false, width = 411, hidden = true)
        assertEquals(v, parseSidebarView(v.toMap()))
    }

    @Test
    fun `hides scheduled tasks unless the stored value says false`() {
        assertEquals(true, parse("""{"groupBy":"tag"}""").hideScheduled)
        assertEquals(false, parse("""{"hideScheduled":false}""").hideScheduled)
        assertEquals(true, parse("""{"hideScheduled":true}""").hideScheduled)
        for (bad in listOf(
            "\"no\"",
            "0",
            "null",
            "[]"
        )) {
            assertEquals(true, parse("""{"hideScheduled":$bad}""").hideScheduled, bad)
        }
    }

    @Test
    fun `builds the row options from the view and the synced preferences`() {
        val view = SidebarView(GroupBy.TAG, listOf("l1", "p2"), hideScheduled = false)
        val o =
            view.options(hideCompleted = true, hideNotes = true, hideCompletedSubtasks = false, doneOpen = setOf("l1"))
        assertEquals(
            SidebarOptions(
                groupBy = GroupBy.TAG,
                collapsed = setOf("l1", "p2"),
                doneOpen = setOf("l1"),
                hideScheduled = false,
                hideCompleted = true,
                hideNotes = true,
                hideCompletedSubtasks = false
            ),
            o
        )
    }
}

class PruneCollapsedTest {
    @Test
    fun `drops unknown ids and keeps the priority groups`() {
        assertEquals(
            listOf("a", "p2", "p0", "p3", "p1"),
            pruneCollapsed(listOf("a", "gone", "p2", "p0", "p3", "p1"), setOf("a", "b"))
        )
    }

    @Test
    fun `keeps tag group keys, which are not list ids`() {
        assertEquals(listOf("t:g1", "t:none"), pruneCollapsed(listOf("t:g1", "t:none", "gone"), emptySet()))
    }

    @Test
    fun `drops lookalikes of group keys`() {
        assertEquals(emptyList(), pruneCollapsed(listOf("p4", "p", "P2"), emptySet()))
    }
}

class SidebarHelpersTest {
    @Test
    fun `liveTags are alphabetical by collation, then by id, trashed ones left out`() {
        val r = reader(
            lists = listOf(mkList("x")),
            tags = listOf(mkTag("g1", "work"), mkTag("g2", "Home"), mkTag("g4", "alpha"), mkTag("g5", "Alpha"))
        )
        assertEquals(listOf("g4", "g5", "g2", "g1"), liveTags(r).map { it.id })
    }

    @Test
    fun `hueOf reads a stored colour, empty and unknown ones as neutral`() {
        assertEquals(Hue.AMBER, hueOf("amber"))
        assertEquals(Hue.NEUTRAL, hueOf(""))
        assertEquals(Hue.NEUTRAL, hueOf("teal"))
    }
}
