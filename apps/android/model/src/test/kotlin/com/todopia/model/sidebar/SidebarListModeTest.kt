package com.todopia.model.sidebar

import com.todopia.model.view.mkLink
import com.todopia.model.view.mkList
import com.todopia.model.view.mkTag
import com.todopia.model.view.reader
import com.todopia.model.view.ts
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue
import todopia.sync.v1.TaskStatus

// Ports web/src/lib/model/sidebar.test.ts: list mode, the subtask tree, priority mode, tag mode.

class SidebarListModeTest {
    @Test
    fun `shows the Inbox first, then lists depth-first with their open tasks`() {
        val r = reader(
            lists = listOf(
                INBOX,
                mkList("work", "b", color = "red"),
                mkList("deep", "a", parentId = "work"),
                mkList("home", "c", color = "teal")
            ),
            tasks = listOf(
                todo("t1", "inbox", "a"),
                todo("t2", "work", "b"),
                todo("t3", "work", "a"),
                todo("t4", "deep", "a"),
                todo("t5", "home", "a")
            )
        )
        val rows = sidebarRows(r)
        assertEquals(
            listOf("l:inbox", "t:t1", "l:work", "t:t3", "t:t2", "l:deep", "t:t4", "l:home", "t:t5", "new-list"),
            keys(rows)
        )
        assertEquals(ListRow("l:inbox", "inbox", 1, true, false, 1, 1, Hue.GREEN), rows[0])
        assertEquals(ListRow("l:work", "work", 1, false, false, 2, 2, Hue.RED), rows[2])
        assertEquals(ListRow("l:deep", "deep", 2, false, false, 1, 1, Hue.NEUTRAL), rows[5])
        assertEquals(Hue.NEUTRAL, (rows[7] as ListRow).hue) // an unknown colour is neutral
        assertEquals(trow("t1", "inbox"), rows[1])
        assertEquals(trow("t4", "deep", depth = 2), rows[6])
    }

    @Test
    fun `hides the tasks and sublists of a collapsed list`() {
        val r = reader(
            lists = listOf(INBOX, mkList("work", "b"), mkList("deep", parentId = "work")),
            tasks = listOf(todo("t1", "work", "a"), todo("t2", "deep", "a"))
        )
        val rows = sidebarRows(r, SidebarOptions(collapsed = setOf("work")))
        assertEquals(listOf("l:inbox", "l:work", "new-list"), keys(rows))
        assertEquals(ListRow("l:work", "work", 1, false, true, 1, 1, Hue.NEUTRAL), rows[1])
    }

    @Test
    fun `skips trashed lists with their subtrees and trashed tasks`() {
        val r = reader(
            lists = listOf(
                INBOX,
                mkList("gone", "b").copy(deleted_at = ts(1)),
                mkList("under", parentId = "gone"),
                mkList("ok", "c")
            ),
            tasks = listOf(
                todo("t1", "ok", "a"),
                todo("t2", "ok", "b").trashed(),
                todo("t3", "ok", "c", parent = "t1"),
                todo("t4", "under", "a")
            )
        )
        assertEquals(listOf("l:inbox", "l:ok", "t:t1", "t:t3", "new-list"), keys(sidebarRows(r)))
    }

    @Test
    fun `lists the Inbox once`() {
        val r = reader(lists = listOf(INBOX, mkList("a", "b")))
        assertEquals(1, keys(sidebarRows(r)).count { it == "l:inbox" })
    }

    @Test
    fun `has a done-toggle only when the list has done tasks, with the done rows only when open`() {
        val r = reader(
            lists = listOf(INBOX, mkList("work", "b")),
            tasks = listOf(
                todo("t1", "work", "a"),
                done("d1", "work", "b", 1000),
                done("d2", "work", "c", 2000),
                done("d3", "work", "d", 500).trashed()
            )
        )
        val closed = sidebarRows(r)
        assertEquals(listOf("l:inbox", "l:work", "t:t1", "d:work", "new-list"), keys(closed))
        assertEquals(DoneToggleRow("d:work", "work", 1, 2, false), closed[3])

        val open = sidebarRows(r, SidebarOptions(doneOpen = setOf("work")))
        assertEquals(listOf("l:inbox", "l:work", "t:t1", "d:work", "t:d2", "t:d1", "new-list"), keys(open))
        assertEquals(DoneToggleRow("d:work", "work", 1, 2, true), open[3])
        assertEquals(trow("d2", "work", done = true), open[4])
    }

    @Test
    fun `hideCompleted drops the Completed row and its done rows, open or not`() {
        val r = reader(
            lists = listOf(INBOX, mkList("work", "b")),
            tasks = listOf(todo("t1", "work", "a"), done("d1", "work", "b", 1000), done("d2", "work", "c", 2000))
        )
        val rows = sidebarRows(r, SidebarOptions(doneOpen = setOf("work"), hideCompleted = true))
        assertEquals(listOf("l:inbox", "l:work", "t:t1", "new-list"), keys(rows))
        assertEquals(1, (rows[1] as ListRow).openCount)
    }

    @Test
    fun `hideCompleted keeps a lingering done task in place`() {
        val r = reader(
            lists = listOf(INBOX, mkList("work", "b")),
            tasks = listOf(todo("a", "work", "a"), done("b", "work", "b", 5000), done("d", "work", "d", 1000))
        )
        val rows = sidebarRows(
            r,
            SidebarOptions(lingering = setOf("b"), doneOpen = setOf("work"), hideCompleted = true)
        )
        assertEquals(listOf("l:inbox", "l:work", "t:a", "t:b", "new-list"), keys(rows))
    }

    @Test
    fun `a list of only done tasks keeps its list row and add row under hideCompleted`() {
        val r = reader(lists = listOf(INBOX, mkList("work", "b")), tasks = listOf(done("d1", "work", "a", 1000)))
        val rows = withAdd(r, SidebarOptions(hideCompleted = true))
        assertEquals(0, rows.filterIsInstance<ListRow>().first { it.id == "work" }.openCount)
        assertTrue(rows.any { it is AddTaskRow && it.group == AddTarget.ByList("work") })
        assertFalse(rows.any { it is DoneToggleRow })
    }

    @Test
    fun `keeps a lingering task in its open position, out of the done rows and of openCount`() {
        val r = reader(
            lists = listOf(INBOX, mkList("work", "b")),
            tasks = listOf(
                todo("a", "work", "a"),
                done("b", "work", "b", 5000),
                todo("c", "work", "c"),
                done("d", "work", "d", 1000)
            )
        )
        val rows = sidebarRows(r, SidebarOptions(lingering = setOf("b"), doneOpen = setOf("work")))
        assertEquals(listOf("l:inbox", "l:work", "t:a", "t:b", "t:c", "d:work", "t:d", "new-list"), keys(rows))
        assertEquals(2, (rows[1] as ListRow).openCount)
        assertEquals(trow("b", "work", done = true, lingering = true), rows[3])
        assertEquals(1, (rows[5] as DoneToggleRow).count)
    }

    @Test
    fun `shows a lingering id once when it is open again, and not at all when it was deleted`() {
        val r = reader(
            lists = listOf(INBOX, mkList("work", "b")),
            tasks = listOf(
                todo("a", "work", "a"),
                todo("b", "work", "b"),
                done("c", "work", "c", 1).copy(deleted_at = ts(2))
            )
        )
        val rows = sidebarRows(r, SidebarOptions(lingering = setOf("b", "c")))
        assertEquals(listOf("l:inbox", "l:work", "t:a", "t:b", "new-list"), keys(rows))
        assertEquals(trow("b", "work"), rows[3])
        assertEquals(2, (rows[1] as ListRow).openCount)
    }

    @Test
    fun `places the draft row under its parent list, after the sublists, and at top level before new-list`() {
        val r = reader(
            lists = listOf(INBOX, mkList("work", "b"), mkList("deep", parentId = "work"), mkList("home", "c"))
        )
        val under = sidebarRows(r, SidebarOptions(draft = Draft.NewList("work")))
        assertEquals(listOf("l:inbox", "l:work", "l:deep", "draft", "l:home", "new-list"), keys(under))
        assertEquals(ListDraftRow("draft", "work", 2), under[3])

        val top = sidebarRows(r, SidebarOptions(draft = Draft.NewList(null)))
        assertEquals(listOf("l:inbox", "l:work", "l:deep", "l:home", "draft", "new-list"), keys(top))
        assertEquals(ListDraftRow("draft", null, 1), top[top.size - 2])
    }

    @Test
    fun `does not show the draft of a collapsed parent`() {
        val r = reader(lists = listOf(INBOX, mkList("work", "b")))
        val rows = sidebarRows(r, SidebarOptions(draft = Draft.NewList("work"), collapsed = setOf("work")))
        assertEquals(listOf("l:inbox", "l:work", "new-list"), keys(rows))
    }

    @Test
    fun `returns without throwing on a cycle in the lists`() {
        val r = reader(
            lists = listOf(INBOX, mkList("x", parentId = "y"), mkList("y", parentId = "x"), mkList("ok", "c")),
            tasks = listOf(todo("t1", "ok", "a"))
        )
        assertEquals(listOf("l:inbox", "l:ok", "t:t1", "new-list"), keys(sidebarRows(r)))
    }

    @Test
    fun `walks a cycle that hangs under a reachable list once`() {
        // a pending local move of "a" under "c" over the confirmed tree
        val r = reader(
            lists = listOf(
                INBOX,
                mkList("a", "b", parentId = "c"),
                mkList("b", parentId = "a"),
                mkList("c", parentId = "b")
            )
        )
        assertEquals(listOf("l:inbox", "new-list"), keys(sidebarRows(r)))
        // a cycle through a list the tree reaches is walked once
        val reach = reader(
            lists = listOf(INBOX, mkList("a", "b"), mkList("b", parentId = "a"), mkList("c", parentId = "b"))
        )
        assertEquals(listOf("l:inbox", "l:a", "l:b", "l:c", "new-list"), keys(sidebarRows(reach)))
    }
}

class SidebarSubtaskTreeTest {
    // work: a (a2 (a2x), a1), b, in sort-key order; home: h
    private fun tree(vararg more: todopia.sync.v1.Task) = reader(
        lists = listOf(INBOX, mkList("work", "b"), mkList("home", "c")),
        tasks = listOf(
            todo("a", "work", "a"),
            todo("b", "work", "b"),
            todo("a1", "work", "b", parent = "a"),
            todo("a2", "work", "a", parent = "a"),
            todo("a2x", "work", "a", parent = "a2"),
            todo("h", "home", "a")
        ) + more
    )

    @Test
    fun `puts open children after their parent, depth-first by sort key, one level deeper`() {
        val rows = sidebarRows(tree())
        assertEquals(
            listOf("l:inbox", "l:work", "t:a", "t:a2", "t:a2x", "t:a1", "t:b", "l:home", "t:h", "new-list"),
            keys(rows)
        )
        assertEquals(2, (rows[1] as ListRow).openCount) // top-level tasks only
        assertEquals(trow("a", "work", hasChildren = true), rows[2])
        assertEquals(trow("a2", "work", depth = 2, hasChildren = true), rows[3])
        assertEquals(trow("a2x", "work", depth = 3), rows[4])
        assertEquals(trow("a1", "work", depth = 2), rows[5])
        assertEquals(trow("b", "work"), rows[6])
    }

    @Test
    fun `nests under the list's depth`() {
        val r = reader(
            lists = listOf(INBOX, mkList("work", "b"), mkList("deep", parentId = "work")),
            tasks = listOf(todo("p", "deep", "a"), todo("c", "deep", "a", parent = "p"))
        )
        val rows = sidebarRows(r)
        assertEquals(listOf("l:inbox", "l:work", "l:deep", "t:p", "t:c", "new-list"), keys(rows))
        assertEquals(2, (rows[3] as TaskRow).depth)
        assertEquals(trow("c", "deep", depth = 3), rows[4])
    }

    @Test
    fun `a collapsed task hides its whole subtree, a collapsed leaf id changes nothing`() {
        val r = tree()
        val inner = sidebarRows(r, SidebarOptions(collapsed = setOf("a2")))
        assertEquals(
            listOf("l:inbox", "l:work", "t:a", "t:a2", "t:a1", "t:b", "l:home", "t:h", "new-list"),
            keys(inner)
        )
        assertEquals(trow("a2", "work", depth = 2, hasChildren = true, collapsed = true), inner[3])
        assertFalse((inner[2] as TaskRow).collapsed)
        val outer = sidebarRows(r, SidebarOptions(collapsed = setOf("a", "a2")))
        assertEquals(listOf("l:inbox", "l:work", "t:a", "t:b", "l:home", "t:h", "new-list"), keys(outer))
        assertTrue((outer[2] as TaskRow).collapsed)
        val leaf = sidebarRows(r, SidebarOptions(collapsed = setOf("b")))
        val b = leaf.filterIsInstance<TaskRow>().first { it.id == "b" }
        assertFalse(b.collapsed)
        assertFalse(b.hasChildren)
    }

    @Test
    fun `hides done subtasks and what hangs under them, hasChildren counts open children`() {
        val r = reader(
            lists = listOf(INBOX, mkList("work", "b")),
            tasks = listOf(
                todo("p", "work", "a"),
                done("c1", "work", "a", 1, parent = "p"),
                todo("c1x", "work", "a", parent = "c1"),
                todo("q", "work", "b"),
                todo("q1", "work", "a", parent = "q"),
                done("q2", "work", "b", 2, parent = "q")
            )
        )
        val rows = sidebarRows(r, SidebarOptions(doneOpen = setOf("work")))
        assertEquals(listOf("l:inbox", "l:work", "t:p", "t:q", "t:q1", "new-list"), keys(rows))
        assertFalse((rows[2] as TaskRow).hasChildren)
        assertTrue((rows[3] as TaskRow).hasChildren)
    }

    @Test
    fun `closed subtasks shown (the synced default) sit in place under an open parent with what hangs under them`() {
        val r = reader(
            lists = listOf(INBOX, mkList("work", "b")),
            tasks = listOf(
                todo("p", "work", "a"),
                done("c1", "work", "a", 1, parent = "p"),
                todo("c1x", "work", "a", parent = "c1"),
                todo("q", "work", "b"),
                todo("q1", "work", "a", parent = "q"),
                wontDo("q2", "work", "b", 2, parent = "q")
            )
        )
        val rows = sidebarRows(r, SidebarOptions(hideCompletedSubtasks = false))
        assertEquals(
            listOf("l:inbox", "l:work", "t:p", "t:c1", "t:c1x", "t:q", "t:q1", "t:q2", "new-list"),
            keys(rows)
        )
        assertTrue((rows[2] as TaskRow).hasChildren)
        assertEquals(trow("c1", "work", depth = 2, done = true, hasChildren = true), rows[3])
        assertEquals(3, (rows[4] as TaskRow).depth)
        assertEquals(trow("q2", "work", depth = 2, done = true, wontDo = true), rows[7])
        // The list counts its open top-level tasks only; hidden again under "hide completed subtasks".
        assertEquals(2, (rows[1] as ListRow).openCount)
        assertEquals(
            listOf("l:inbox", "l:work", "t:p", "t:q", "t:q1", "new-list"),
            keys(sidebarRows(r, SidebarOptions(hideCompletedSubtasks = true)))
        )
    }

    @Test
    fun `closed subtasks shown, a done parent still sits in Completed without its children`() {
        val r = reader(
            lists = listOf(INBOX, mkList("work", "b")),
            tasks = listOf(done("p", "work", "b", 5), done("c", "work", "a", 5, parent = "p"))
        )
        val rows = sidebarRows(r, SidebarOptions(hideCompletedSubtasks = false, doneOpen = setOf("work")))
        assertEquals(listOf("l:inbox", "l:work", "d:work", "t:p", "new-list"), keys(rows))
    }

    @Test
    fun `closed subtasks shown, only a lingering one is marked lingering, and hide scheduled does not hide one`() {
        val r = reader(
            lists = listOf(INBOX, mkList("work", "b")),
            tasks = listOf(
                todo("p", "work", "a"),
                done("a", "work", "a", 5, parent = "p"),
                done("b", "work", "b", 5, parent = "p").allDay(),
                todo("o", "work", "c", parent = "p")
            )
        )
        val o = SidebarOptions(hideCompletedSubtasks = false, hideScheduled = true, lingering = setOf("a"))
        val rows = sidebarRows(r, o)
        assertEquals(listOf("l:inbox", "l:work", "t:p", "t:a", "t:b", "t:o", "new-list"), keys(rows))
        assertEquals(trow("a", "work", depth = 2, done = true, lingering = true), rows[3])
        assertEquals(trow("b", "work", depth = 2, done = true), rows[4])
    }

    @Test
    fun `shows a done parent in Completed without its children, which count nowhere`() {
        val r = reader(
            lists = listOf(INBOX, mkList("work", "b")),
            tasks = listOf(
                todo("o", "work", "a"),
                done("p", "work", "b", 5),
                todo("c", "work", "a", parent = "p"),
                done("c2", "work", "b", 6, parent = "p")
            )
        )
        val rows = sidebarRows(r, SidebarOptions(doneOpen = setOf("work")))
        assertEquals(listOf("l:inbox", "l:work", "t:o", "d:work", "t:p", "new-list"), keys(rows))
        assertEquals(1, (rows[1] as ListRow).openCount)
        assertEquals(1, (rows[3] as DoneToggleRow).count)
        assertEquals(trow("p", "work", done = true), rows[4])
    }

    @Test
    fun `a lingering subtask stays in place, a lingering parent keeps its lingering subtree`() {
        val r = reader(
            lists = listOf(INBOX, mkList("work", "b")),
            tasks = listOf(
                todo("a", "work", "a"),
                done("a1", "work", "a", 5, parent = "a"),
                todo("a2", "work", "b", parent = "a"),
                done("a3", "work", "c", 4, parent = "a"),
                done("p", "work", "b", 6),
                done("p1", "work", "a", 6, parent = "p"),
                done("p0", "work", "b", 1, parent = "p")
            )
        )
        val rows = sidebarRows(r, SidebarOptions(lingering = setOf("a1", "p", "p1")))
        assertEquals(listOf("l:inbox", "l:work", "t:a", "t:a1", "t:a2", "t:p", "t:p1", "new-list"), keys(rows))
        assertEquals(trow("a1", "work", depth = 2, done = true, lingering = true), rows[3])
        assertEquals(trow("p", "work", done = true, lingering = true, hasChildren = true), rows[5])
        assertEquals(trow("p1", "work", depth = 2, done = true, lingering = true), rows[6])
        assertEquals(1, (rows[1] as ListRow).openCount)
    }

    @Test
    fun `hides trashed subtasks and the subtree of a trashed parent`() {
        val r = tree(
            todo("x", "work", "c").trashed(),
            todo("x1", "work", "a", parent = "x"),
            todo("b1", "work", "a", parent = "b").trashed()
        )
        val rows = sidebarRows(r)
        assertEquals(
            listOf("l:inbox", "l:work", "t:a", "t:a2", "t:a2x", "t:a1", "t:b", "l:home", "t:h", "new-list"),
            keys(rows)
        )
        assertFalse((rows[6] as TaskRow).hasChildren)
    }

    @Test
    fun `returns on a cycle in the parent links`() {
        val r = tree(todo("y", "work", "c", parent = "z"), todo("z", "work", "d", parent = "y"))
        assertEquals(
            listOf("l:inbox", "l:work", "t:a", "t:a2", "t:a2x", "t:a1", "t:b", "l:home", "t:h", "new-list"),
            keys(sidebarRows(r))
        )
    }

    @Test
    fun `Priority mode stays flat, top-level tasks only, without children`() {
        val rows = sidebarRows(tree(), SidebarOptions(groupBy = GroupBy.PRIORITY))
        assertEquals(listOf("g:p3", "g:p2", "g:p1", "g:p0", "t:a", "t:b", "t:h"), keys(rows))
        assertEquals(trow("a", "p0"), rows[4])
        val collapsed = sidebarRows(tree(), SidebarOptions(groupBy = GroupBy.PRIORITY, collapsed = setOf("a")))
        assertFalse((collapsed[4] as TaskRow).collapsed)
    }
}

class SidebarPriorityModeTest {
    private fun fixture() = reader(
        lists = listOf(
            INBOX,
            mkList("work", "b"),
            mkList("deep", parentId = "work"),
            mkList("gone", "c").trashedList()
        ),
        tasks = listOf(
            todo("t1", "inbox", "a", priority = 3),
            todo("t2", "work", "b", priority = 3),
            todo("t3", "work", "a", priority = 3),
            todo("t4", "deep", "a", priority = 3),
            todo("t5", "deep", "b", priority = 1),
            todo("t6", "gone", "a", priority = 3),
            todo("t7", "work", "c", parent = "t2", priority = 3),
            done("d1", "work", "d", 1, priority = 3),
            todo("t8", "work", "e", priority = 0)
        )
    )

    private fun todopia.sync.v1.List.trashedList() = copy(deleted_at = ts(1))

    @Test
    fun `shows four groups High to None, even empty, with tasks across lists in tree order`() {
        val rows = sidebarRows(fixture(), SidebarOptions(groupBy = GroupBy.PRIORITY))
        assertEquals(
            listOf("g:p3", "t:t1", "t:t3", "t:t2", "t:t4", "g:p2", "g:p1", "t:t5", "g:p0", "t:t8"),
            keys(rows)
        )
        assertEquals(GroupRow("g:p3", Group.ByPriority(3), false, 4), rows[0])
        assertEquals(GroupRow("g:p2", Group.ByPriority(2), false, 0), rows[5])
        assertEquals(trow("t1", "p3"), rows[1])
    }

    @Test
    fun `hides the tasks of a collapsed group, keeps its count, and ignores list collapse and draft`() {
        val rows = sidebarRows(
            fixture(),
            SidebarOptions(
                groupBy = GroupBy.PRIORITY,
                collapsed = setOf("p3", "work"),
                draft = Draft.NewList(null)
            )
        )
        assertEquals(listOf("g:p3", "g:p2", "g:p1", "t:t5", "g:p0", "t:t8"), keys(rows))
        assertEquals(GroupRow("g:p3", Group.ByPriority(3), true, 4), rows[0])
    }

    @Test
    fun `keeps a lingering task in its group, out of the group's open count`() {
        val r = reader(
            lists = listOf(INBOX),
            tasks = listOf(
                todo("a", "inbox", "a", priority = 2),
                done("b", "inbox", "b", 5000, priority = 2),
                todo("c", "inbox", "c", priority = 2),
                done("d", "inbox", "d", 1000, priority = 2)
            )
        )
        val rows = sidebarRows(r, SidebarOptions(groupBy = GroupBy.PRIORITY, lingering = setOf("b")))
        assertEquals(listOf("g:p3", "g:p2", "t:a", "t:b", "t:c", "g:p1", "g:p0"), keys(rows))
        assertEquals(2, (rows[1] as GroupRow).openCount)
        assertEquals(trow("b", "p2", done = true, lingering = true), rows[3])
    }

    @Test
    fun `is fine on an empty store`() {
        assertEquals(
            listOf("g:p3", "g:p2", "g:p1", "g:p0"),
            keys(sidebarRows(reader(), SidebarOptions(groupBy = GroupBy.PRIORITY)))
        )
    }

    @Test
    fun `survives a list cycle`() {
        val r = reader(
            lists = listOf(INBOX, mkList("x", parentId = "y"), mkList("y", parentId = "x")),
            tasks = listOf(todo("t1", "inbox", "a", priority = 2))
        )
        assertEquals(
            listOf("g:p3", "g:p2", "t:t1", "g:p1", "g:p0"),
            keys(sidebarRows(r, SidebarOptions(groupBy = GroupBy.PRIORITY)))
        )
    }

    @Test
    fun `priorityKey and tagGroupKey`() {
        assertEquals("p3", priorityKey(3))
        assertEquals("p0", priorityKey(0))
        assertEquals("t:g1", tagGroupKey("g1"))
        assertEquals("t:none", tagGroupKey(null))
    }
}

class SidebarTagModeTest {
    // Tags: "work" (g1), "Home" (g2), "alpha" (g4, unused), "zzz" (g3, trashed). Alphabetical: alpha, Home, work;
    // then "No tags".
    private fun fixture() = reader(
        lists = listOf(INBOX, mkList("work", "b")),
        tags = listOf(
            mkTag("g1", "work"),
            mkTag("g2", "Home"),
            mkTag("g3", "zzz").copy(deleted_at = ts(1)),
            mkTag("g4", "alpha")
        ),
        tasks = listOf(
            todo("t1", "inbox", "a"),
            todo("t2", "work", "a"),
            todo("t3", "inbox", "c"),
            todo("t4", "inbox", "b"),
            todo("t5", "inbox", "d").trashed(),
            todo("t6", "inbox", "a", parent = "t1"),
            done("d1", "inbox", "e", 1),
            done("d2", "work", "b", 2)
        ),
        links = listOf(
            mkLink("t1", "g1"),
            mkLink("t1", "g2"),
            mkLink("t2", "g1"),
            mkLink("t4", "g3"),
            mkLink("t5", "g1"),
            mkLink("t6", "g1"),
            mkLink("d1", "g1"),
            mkLink("d2", "g2"),
            mkLink("t3", "gone")
        )
    )

    private val byTag = SidebarOptions(groupBy = GroupBy.TAG)

    @Test
    fun `one group per live tag, alphabetical, then No tags, open top-level tasks in tree order`() {
        val rows = sidebarRows(fixture(), byTag)
        assertEquals(
            listOf("g:t:g4", "g:t:g2", "t:g2:t1", "g:t:g1", "t:g1:t1", "t:g1:t2", "g:t:none", "t:none:t4", "t:none:t3"),
            keys(rows)
        )
        assertEquals(GroupRow("g:t:g4", Group.ByTag("g4"), false, 0), rows[0])
        assertEquals(GroupRow("g:t:g1", Group.ByTag("g1"), false, 2), rows[3])
        assertEquals(GroupRow("g:t:none", Group.ByTag(null), false, 2), rows[6])
        assertEquals(trow("t1", "t:g1", key = "t:g1:t1"), rows[4])
        assertEquals("t:none", (rows[7] as TaskRow).parent)
    }

    @Test
    fun `a task with two tags shows twice, and every row key is unique`() {
        val rows = sidebarRows(fixture(), byTag)
        assertEquals(2, rows.count { it is TaskRow && it.id == "t1" })
        assertEquals(rows.size, keys(rows).toSet().size)
    }

    @Test
    fun `hides trashed tags, trashed tasks and subtasks`() {
        val rows = sidebarRows(fixture(), byTag)
        assertFalse(keys(rows).any { "g3" in it })
        assertFalse(rows.any { it is TaskRow && (it.id == "t5" || it.id == "t6") })
    }

    @Test
    fun `collapses a group by t id or t none, keeping its count, list and task ids are ignored`() {
        val rows =
            sidebarRows(
                fixture(),
                SidebarOptions(groupBy = GroupBy.TAG, collapsed = setOf("t:g1", "t:none", "work", "t1"))
            )
        assertEquals(listOf("g:t:g4", "g:t:g2", "t:g2:t1", "g:t:g1", "g:t:none"), keys(rows))
        assertEquals(GroupRow("g:t:g1", Group.ByTag("g1"), true, 2), rows[3])
        assertEquals(GroupRow("g:t:none", Group.ByTag(null), true, 2), rows[4])
    }

    @Test
    fun `keeps a lingering task in each of its groups, out of the open counts`() {
        val rows = sidebarRows(fixture(), SidebarOptions(groupBy = GroupBy.TAG, lingering = setOf("d1")))
        assertEquals(
            listOf(
                "g:t:g4",
                "g:t:g2",
                "t:g2:t1",
                "g:t:g1",
                "t:g1:t1",
                "t:g1:d1",
                "t:g1:t2",
                "g:t:none",
                "t:none:t4",
                "t:none:t3"
            ),
            keys(rows)
        )
        assertEquals(2, (rows[3] as GroupRow).openCount)
        assertEquals(trow("d1", "t:g1", key = "t:g1:d1", done = true, lingering = true), rows[5])
    }

    @Test
    fun `has only No tags without tags, and ignores the draft`() {
        val r = reader(lists = listOf(INBOX), tasks = listOf(todo("t1", "inbox", "a")))
        val rows = sidebarRows(r, SidebarOptions(groupBy = GroupBy.TAG, draft = Draft.NewList(null)))
        assertEquals(listOf("g:t:none", "t:none:t1"), keys(rows))
    }

    @Test
    fun `a trashed tag's task is in No tags when nothing else is left`() {
        val rows = sidebarRows(fixture(), byTag)
        assertTrue("t:none:t4" in keys(rows))
    }
}
