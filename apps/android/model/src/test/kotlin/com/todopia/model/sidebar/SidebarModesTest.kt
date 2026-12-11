package com.todopia.model.sidebar

import com.todopia.model.view.mkLink
import com.todopia.model.view.mkList
import com.todopia.model.view.mkTag
import com.todopia.model.view.reader
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue
import todopia.sync.v1.TaskStatus

// Ports web/src/lib/model/sidebar.test.ts: backlog mode, hide scheduled, notes, hide notes, won't do.

private val BACKLOG = SidebarOptions(mode = SidebarMode.BACKLOG)

class SidebarBacklogModeTest {
    // work: b1 (backlog) > b1a (backlog) > b1d (backlog); b1 > b1b (todo: the tolerated state); b1 > b1c (done);
    // t1 (todo) > s1 (backlog, moved alone); d1 (done, top level). deep (under work): b2. home: only to-do tasks.
    // inbox: b3.
    private fun fixture() = reader(
        lists = listOf(
            INBOX,
            mkList("work", "b"),
            mkList("deep", "a", parentId = "work"),
            mkList("home", "c"),
            mkList("outer", "d"),
            mkList("inner", "a", parentId = "outer")
        ),
        tasks = listOf(
            backlog("b3", "inbox", "a", priority = 2),
            todo("i1", "inbox", "b"),
            backlog("b1", "work", "a", priority = 3),
            backlog("b1a", "work", "a", parent = "b1"),
            backlog("b1d", "work", "a", parent = "b1a"),
            todo("b1b", "work", "b", parent = "b1"),
            todo("t1", "work", "b"),
            backlog("s1", "work", "c", parent = "t1", priority = 1),
            done("b1c", "work", "c", 1, parent = "b1"),
            done("d1", "work", "d", 1),
            backlog("gone", "work", "e").trashed(),
            backlog("b2", "deep", "a"),
            todo("h1", "home", "a"),
            backlog("x1", "inner", "a")
        ),
        tags = listOf(mkTag("g1", "alpha"), mkTag("g2", "beta")),
        links = listOf(mkLink("b1", "g1"), mkLink("i1", "g2"), mkLink("s1", "g1"))
    )

    @Test
    fun `listFacts backlog tasks and to-do tasks under them are open, a parent out of view makes a root`() {
        val facts = listFacts(fixture(), "work", SidebarMode.BACKLOG)
        assertEquals(
            listOf(
                Triple("b1", null, TaskStatus.TASK_STATUS_TODO),
                Triple("b1a", "b1", TaskStatus.TASK_STATUS_TODO),
                Triple("b1d", "b1a", TaskStatus.TASK_STATUS_TODO),
                Triple("b1b", "b1", TaskStatus.TASK_STATUS_TODO),
                Triple("b1c", "b1", TaskStatus.TASK_STATUS_DONE),
                Triple("s1", null, TaskStatus.TASK_STATUS_TODO),
                Triple("d1", null, TaskStatus.TASK_STATUS_DONE)
            ),
            facts.map { Triple(it.id, it.parent, it.status) }
        )
        // The lists mode is unchanged: backlog tasks are no facts.
        assertEquals(listOf("b1b", "t1", "b1c", "d1"), listFacts(fixture(), "work").map { it.id })
        assertEquals(listOf("b1b", "t1", "b1c", "d1"), listFacts(fixture(), "work", SidebarMode.LISTS).map { it.id })
    }

    @Test
    fun `List mode only lists with backlog rows and their ancestors, the tree under each backlog task`() {
        val rows = withAdd(fixture(), BACKLOG)
        assertEquals(
            listOf(
                "l:inbox", "t:b3", "a:inbox",
                "l:work", "t:b1", "t:b1a", "t:b1d", "t:b1b", "t:s1", "a:work",
                "l:deep", "t:b2", "a:deep",
                "l:outer", // an ancestor kept for the tree: no add row of its own
                "l:inner", "t:x1", "a:inner"
            ),
            keys(rows)
        )
        val work = rows.first { it.key == "l:work" } as ListRow
        assertEquals(2, work.openCount)
        assertEquals(1, work.depth)
        assertEquals(trow("b1", "work", hasChildren = true), rows.first { it.key == "t:b1" })
        assertEquals(trow("b1d", "work", depth = 3), rows.first { it.key == "t:b1d" })
        assertEquals(trow("s1", "work"), rows.first { it.key == "t:s1" })
        assertEquals(add("a:work", "work", empty = false), rows.first { it.key == "a:work" })
    }

    private fun add(key: String, listId: String, empty: Boolean) = AddTaskRow(key, AddTarget.ByList(listId), 1, empty)

    @Test
    fun `List mode the done-open set, a list draft and lists without backlog rows change nothing`() {
        val rows = sidebarRows(fixture(), BACKLOG.copy(doneOpen = setOf("work"), draft = Draft.NewList(null)))
        assertFalse(rows.any { it is DoneToggleRow || it is ListDraftRow || it is NewListRow })
        assertFalse(rows.any { it is ListRow && it.id == "home" })
    }

    @Test
    fun `List mode a task draft shows its group and the group's ancestors`() {
        val rows = withAdd(fixture(), BACKLOG.copy(draft = Draft.NewTask(AddTarget.ByList("home"))))
        assertEquals(listOf("l:home", "n:home", "l:outer", "l:inner", "t:x1", "a:inner"), keys(rows).takeLast(6))
        val fresh = reader(lists = listOf(INBOX, mkList("p", "b"), mkList("c", parentId = "p")))
        assertEquals(
            listOf("l:p", "l:c", "n:c"),
            keys(withAdd(fresh, BACKLOG.copy(draft = Draft.NewTask(AddTarget.ByList("c")))))
        )
    }

    @Test
    fun `List mode collapse state is the lists' own, lists and tasks`() {
        assertEquals(
            listOf("l:inbox", "t:b3", "l:work", "l:outer"),
            keys(sidebarRows(fixture(), BACKLOG.copy(collapsed = setOf("work", "outer"))))
        )
        assertEquals(
            listOf("l:work", "t:b1", "t:s1", "l:deep"),
            keys(sidebarRows(fixture(), BACKLOG.copy(collapsed = setOf("b1")))).subList(2, 6)
        )
    }

    @Test
    fun `a done backlog task shows only while it lingers, in place with its lingering subtree`() {
        val r = reader(
            lists = listOf(INBOX),
            tasks = listOf(
                done("r", "inbox", "a", 1),
                done("c", "inbox", "a", 1, parent = "r"),
                backlog("o", "inbox", "b")
            )
        )
        assertEquals(listOf("l:inbox", "t:o"), keys(sidebarRows(r, BACKLOG)))
        val rows = sidebarRows(r, BACKLOG.copy(lingering = setOf("r", "c")))
        assertEquals(listOf("l:inbox", "t:r", "t:c", "t:o"), keys(rows))
        assertEquals(trow("r", "inbox", done = true, lingering = true, hasChildren = true), rows[1])
        assertEquals(2, (rows[2] as TaskRow).depth)
        assertEquals(1, (rows[0] as ListRow).openCount)
    }

    @Test
    fun `is empty without backlog tasks`() {
        val r =
            reader(lists = listOf(INBOX, mkList("w", "b")), tasks = listOf(todo("a", "w", "a"), done("b", "w", "b", 1)))
        for (groupBy in GroupBy.entries) {
            assertEquals(
                emptyList(),
                withAdd(r, BACKLOG.copy(groupBy = groupBy)),
                groupBy.name
            )
        }
    }

    @Test
    fun `Priority mode only groups with rows, backlog roots, plus the draft's group`() {
        assertEquals(
            listOf(
                "g:p3", "t:b1", "a:p3",
                "g:p2", "t:b3", "a:p2",
                "g:p1", "t:s1", "a:p1",
                "g:p0", "t:b2", "t:x1", "a:p0"
            ),
            keys(withAdd(fixture(), BACKLOG.copy(groupBy = GroupBy.PRIORITY)))
        )
        val only = reader(lists = listOf(INBOX), tasks = listOf(backlog("a", "inbox", "a", priority = 3)))
        assertEquals(
            listOf("g:p3", "t:a", "a:p3", "g:p1", "n:p1"),
            keys(
                withAdd(only, BACKLOG.copy(groupBy = GroupBy.PRIORITY, draft = Draft.NewTask(AddTarget.ByPriority(1))))
            )
        )
        assertEquals(
            listOf("g:p3"),
            keys(withAdd(only, BACKLOG.copy(groupBy = GroupBy.PRIORITY, collapsed = setOf("p3"))))
        )
    }

    @Test
    fun `Tag mode only tag groups and No tags with rows plus the draft's group`() {
        assertEquals(
            listOf(
                "g:t:g1", "t:g1:b1", "t:g1:s1", "a:t:g1",
                "g:t:none", "t:none:b3", "t:none:b2", "t:none:x1", "a:t:none"
            ),
            keys(withAdd(fixture(), BACKLOG.copy(groupBy = GroupBy.TAG)))
        )
        val rows =
            keys(withAdd(fixture(), BACKLOG.copy(groupBy = GroupBy.TAG, draft = Draft.NewTask(AddTarget.ByTag("g2")))))
        assertEquals(listOf("g:t:g2", "n:t:g2"), rows.subList(4, 6))
    }

    @Test
    fun `the lists mode hides every backlog task and its whole subtree`() {
        assertEquals(
            listOf(
                "l:inbox", "t:i1", "l:work", "t:t1", "d:work", "l:deep", "l:home", "t:h1",
                "l:outer", "l:inner", "new-list"
            ),
            keys(sidebarRows(fixture()))
        )
    }
}

class SidebarHideScheduledTest {
    private val hide = SidebarOptions(hideScheduled = true)

    @Test
    fun `is off unless asked, every open task shows`() {
        val r = reader(
            lists = listOf(INBOX),
            tasks = listOf(todo("a", "inbox", "a"), todo("b", "inbox", "b").allDay(), todo("c", "inbox", "c").timed())
        )
        assertEquals(listOf("t:a", "t:b", "t:c"), taskKeys(sidebarRows(r)))
        assertEquals(listOf("t:a", "t:b", "t:c"), taskKeys(sidebarRows(r, SidebarOptions(hideScheduled = false))))
    }

    @Test
    fun `hides open tasks with an all-day or a timed schedule, and counts what is listed`() {
        val r = reader(
            lists = listOf(INBOX),
            tasks = listOf(
                todo("a", "inbox", "a"),
                todo("b", "inbox", "b").allDay(),
                todo("c", "inbox", "c").timed(),
                todo("d", "inbox", "d")
            )
        )
        val rows = sidebarRows(r, hide)
        assertEquals(listOf("t:a", "t:d"), taskKeys(rows))
        assertEquals(2, (rows[0] as ListRow).openCount)
    }

    @Test
    fun `a list whose tasks are all scheduled stays with count 0 and an empty add row`() {
        val r = reader(lists = listOf(INBOX), tasks = listOf(todo("b", "inbox", "b").allDay()))
        val rows = withAdd(r, hide)
        assertEquals(0, (rows[0] as ListRow).openCount)
        assertTrue((rows[1] as AddTaskRow).empty)
    }

    @Test
    fun `a repeating task has a schedule, hidden`() {
        val r = reader(
            lists = listOf(INBOX),
            tasks = listOf(todo("r", "inbox", "a").allDay().copy(rrule = "FREQ=DAILY"), todo("a", "inbox", "b"))
        )
        assertEquals(listOf("t:a"), taskKeys(sidebarRows(r, hide)))
    }

    @Test
    fun `a scheduled task with an open unscheduled descendant stays, a fully scheduled subtree goes`() {
        val r = reader(
            lists = listOf(INBOX),
            tasks = listOf(
                // p (scheduled) > s1 (scheduled) > s2 (unscheduled): p and s1 are kept for s2
                todo("p", "inbox", "a").allDay(),
                todo("s1", "inbox", "a", parent = "p").allDay(),
                todo("s2", "inbox", "a", parent = "s1"),
                // q (scheduled) > q1 (scheduled): all hidden
                todo("q", "inbox", "b").allDay(),
                todo("q1", "inbox", "a", parent = "q").timed(),
                // u (unscheduled) > u1 (scheduled): u shows, u1 hidden, u has no children shown
                todo("u", "inbox", "c"),
                todo("u1", "inbox", "a", parent = "u").allDay()
            )
        )
        val rows = sidebarRows(r, hide)
        assertEquals(listOf("t:p", "t:s1", "t:s2", "t:u"), taskKeys(rows))
        assertEquals(trow("p", "inbox", hasChildren = true), taskRowOf(rows, "p"))
        assertEquals(3, taskRowOf(rows, "s2")?.depth)
        assertFalse(taskRowOf(rows, "u")!!.hasChildren)
        assertEquals(2, (rows[0] as ListRow).openCount) // p and u
    }

    @Test
    fun `a done descendant does not keep its scheduled parent, a done subtask is not shown anyway`() {
        val r = reader(
            lists = listOf(INBOX),
            tasks = listOf(todo("p", "inbox", "a").allDay(), done("d", "inbox", "a", 1000, parent = "p"))
        )
        assertEquals(emptyList(), taskKeys(sidebarRows(r, hide)))
        // for the length of its linger
        assertEquals(listOf("t:p", "t:d"), taskKeys(sidebarRows(r, hide.copy(lingering = setOf("d")))))
    }

    @Test
    fun `an open child under a done non-lingering parent does not keep a scheduled grandparent`() {
        val r = reader(
            lists = listOf(INBOX),
            tasks = listOf(
                todo("g", "inbox", "a").allDay(),
                done("p", "inbox", "a", 1000, parent = "g"),
                todo("c", "inbox", "a", parent = "p")
            )
        )
        assertEquals(emptyList(), taskKeys(sidebarRows(r, hide)))
    }

    @Test
    fun `leaves Completed unfiltered, a done scheduled task is in the toggle's count and rows`() {
        val r = reader(
            lists = listOf(INBOX),
            tasks = listOf(done("d", "inbox", "a", 1000).allDay(), done("e", "inbox", "b", 2000))
        )
        val rows = sidebarRows(r, hide.copy(doneOpen = setOf("inbox")))
        assertEquals(2, rows.filterIsInstance<DoneToggleRow>().first().count)
        assertEquals(listOf("t:e", "t:d"), taskKeys(rows))
    }

    // Only a row shown before its completion lingers (the screen's linger), so a dated lingering task is one the
    // completion moved to today (owner 2026-12-11): it keeps its place for the linger, as an undated one does.
    @Test
    fun `Priority and Tag modes a lingering dated task keeps its place too`() {
        val r = reader(
            lists = listOf(INBOX),
            tasks = listOf(done("a", "inbox", "a", 1000).allDay(), todo("b", "inbox", "b"))
        )
        for (groupBy in listOf(GroupBy.PRIORITY, GroupBy.TAG)) {
            val shown = taskKeys(sidebarRows(r, hide.copy(groupBy = groupBy, lingering = setOf("a"))))
            assertTrue(shown.any { it.endsWith(":a") }, "$groupBy")
            assertFalse(taskKeys(sidebarRows(r, hide.copy(groupBy = groupBy))).any { it.endsWith(":a") }, "$groupBy")
        }
    }

    @Test
    fun `a lingering task keeps its place, dated (moved to today by its completion) or not`() {
        val r = reader(
            lists = listOf(INBOX),
            tasks = listOf(done("a", "inbox", "a", 1000).allDay(), done("b", "inbox", "b", 1000))
        )
        assertEquals(listOf("t:a", "t:b"), taskKeys(sidebarRows(r, hide.copy(lingering = setOf("a", "b")))))
    }

    @Test
    fun `a lingering completed task keeps its place though dated, once it stops lingering it is in Completed`() {
        val r = reader(
            lists = listOf(INBOX),
            tasks = listOf(done("a", "inbox", "a", 5).allDay(), todo("b", "inbox", "b"))
        )
        assertEquals(listOf("t:a", "t:b"), taskKeys(sidebarRows(r, hide.copy(lingering = setOf("a")))))
        assertEquals(listOf("t:b", "t:a"), taskKeys(sidebarRows(r, hide.copy(doneOpen = setOf("inbox")))))
    }

    @Test
    fun `Priority mode scheduled tasks leave their groups and the counts, a kept parent stays`() {
        val r = reader(
            lists = listOf(INBOX),
            tasks = listOf(
                todo("a", "inbox", "a", priority = 3),
                todo("b", "inbox", "b", priority = 3).allDay(),
                todo("p", "inbox", "c", priority = 2).timed(),
                todo("s", "inbox", "a", parent = "p"),
                todo("c", "inbox", "d", priority = 2).timed()
            )
        )
        val rows = sidebarRows(r, hide.copy(groupBy = GroupBy.PRIORITY))
        assertEquals(listOf("g:p3", "t:a", "g:p2", "t:p", "g:p1", "g:p0"), keys(rows))
        assertEquals(1, (rows[0] as GroupRow).openCount)
        assertEquals(1, (rows[2] as GroupRow).openCount)
    }

    @Test
    fun `Tag mode scheduled tasks leave every tag group they are in and No tags`() {
        val r = reader(
            lists = listOf(INBOX),
            tags = listOf(mkTag("g1", "work")),
            tasks = listOf(
                todo("a", "inbox", "a"),
                todo("b", "inbox", "b").allDay(),
                todo("c", "inbox", "c").allDay(),
                todo("d", "inbox", "d")
            ),
            links = listOf(mkLink("a", "g1"), mkLink("b", "g1"))
        )
        val rows = sidebarRows(r, hide.copy(groupBy = GroupBy.TAG))
        assertEquals(listOf("g:t:g1", "t:g1:a", "g:t:none", "t:none:d"), keys(rows))
        assertEquals(1, (rows[0] as GroupRow).openCount)
        assertEquals(1, (rows[2] as GroupRow).openCount)
    }

    @Test
    fun `the backlog is not filtered`() {
        val r = reader(lists = listOf(INBOX), tasks = listOf(backlog("a", "inbox", "a").allDay()))
        assertEquals(listOf("t:a"), taskKeys(sidebarRows(r, hide.copy(mode = SidebarMode.BACKLOG))))
    }

    @Test
    fun `scheduledIds lists the scheduled tasks of one list, all-day and timed, not a task without a schedule`() {
        val r = reader(
            lists = listOf(INBOX, mkList("w", "b")),
            tasks = listOf(
                todo("a", "inbox", "a").allDay(),
                todo("b", "inbox", "b"),
                todo("c", "inbox", "c").timed(),
                todo("d", "w", "a").allDay()
            )
        )
        assertEquals(listOf("a", "c"), scheduledIds(r, "inbox").sorted())
        assertEquals(0, scheduledIds(r, "nowhere").size)
    }

    @Test
    fun `hiddenInSidebar is the one-task form, scheduled with no open unscheduled descendant`() {
        val r = reader(
            lists = listOf(INBOX),
            tasks = listOf(
                todo("p", "inbox", "a").allDay(),
                todo("s", "inbox", "a", parent = "p").allDay(),
                todo("q", "inbox", "b").allDay(),
                todo("q1", "inbox", "a", parent = "q"),
                todo("u", "inbox", "c"),
                // a parent cycle in the optimistic view must end
                todo("x", "inbox", "d", parent = "y").allDay(),
                todo("y", "inbox", "e", parent = "x").allDay()
            )
        )

        fun t(id: String) = r.tasks.getValue(id)
        assertTrue(hiddenInSidebar(r, t("p")))
        assertTrue(hiddenInSidebar(r, t("s")))
        assertFalse(hiddenInSidebar(r, t("q")))
        assertFalse(hiddenInSidebar(r, t("u")))
        assertFalse(hiddenInSidebar(r, t("x"))) // the cap ends the walk, an unknown tree is shown
    }
}

class SidebarNotesTest {
    private fun taskOf(rows: List<Row>, id: String) = taskRowOf(rows, id)
    private val hide = SidebarOptions(hideScheduled = true)

    @Test
    fun `listFacts in lists mode includes a note, as a note`() {
        val r = reader(
            lists = listOf(INBOX),
            tasks = listOf(todo("a", "inbox", "a"), note("n", "inbox", "b"), done("d", "inbox", "c", 1000))
        )
        assertEquals(
            listOf(
                "a" to TaskStatus.TASK_STATUS_TODO,
                "n" to TaskStatus.TASK_STATUS_NOTE,
                "d" to TaskStatus.TASK_STATUS_DONE
            ),
            listFacts(r, "inbox").map { it.id to it.status }
        )
    }

    @Test
    fun `List mode a top-level note is a row, not done and marked, never in Completed, and not counted`() {
        val r = reader(
            lists = listOf(INBOX),
            tasks = listOf(
                todo("a", "inbox", "a"),
                note("n", "inbox", "b"),
                todo("b", "inbox", "c"),
                done("d", "inbox", "d", 1000)
            )
        )
        val rows = sidebarRows(r, SidebarOptions(doneOpen = setOf("inbox")))
        assertEquals(listOf("l:inbox", "t:a", "t:n", "t:b", "d:inbox", "t:d", "new-list"), keys(rows))
        assertEquals(trow("n", "inbox", note = true), taskOf(rows, "n"))
        assertFalse(taskOf(rows, "a")!!.note)
        assertEquals(ListRow("l:inbox", "inbox", 1, true, false, 2, 3, Hue.GREEN), rows[0])
        assertEquals(1, rows.filterIsInstance<DoneToggleRow>().first().count)
    }

    @Test
    fun `List mode a note subtask shows under its parent, a note's subtasks show under it`() {
        val r = reader(
            lists = listOf(INBOX),
            tasks = listOf(
                todo("p", "inbox", "a"),
                note("n", "inbox", "a", parent = "p"),
                todo("c", "inbox", "a", parent = "n")
            )
        )
        val rows = sidebarRows(r)
        assertEquals(listOf("t:p", "t:n", "t:c"), taskKeys(rows))
        assertTrue(taskOf(rows, "p")!!.hasChildren)
        assertEquals(trow("n", "inbox", depth = 2, hasChildren = true, note = true), taskOf(rows, "n"))
    }

    @Test
    fun `Priority mode a note sits in No priority and its count leaves it out`() {
        val r = reader(
            lists = listOf(INBOX),
            tasks = listOf(
                todo("a", "inbox", "a"),
                note("n", "inbox", "b", priority = 3),
                todo("b", "inbox", "c", priority = 3)
            )
        )
        val rows = sidebarRows(r, SidebarOptions(groupBy = GroupBy.PRIORITY))
        assertEquals(listOf("g:p3", "t:b", "g:p2", "g:p1", "g:p0", "t:a", "t:n"), keys(rows))
        assertEquals(1, (rows[4] as GroupRow).openCount)
        assertEquals(trow("n", "p0", note = true), taskOf(rows, "n"))
    }

    @Test
    fun `Tag mode a note has its rows and the group counts leave it out`() {
        val r = reader(
            lists = listOf(INBOX),
            tags = listOf(mkTag("g1", "work")),
            tasks = listOf(todo("a", "inbox", "a"), note("n", "inbox", "b"), note("m", "inbox", "c")),
            links = listOf(mkLink("a", "g1"), mkLink("n", "g1"))
        )
        val rows = sidebarRows(r, SidebarOptions(groupBy = GroupBy.TAG))
        assertEquals(listOf("g:t:g1", "t:g1:a", "t:g1:n", "g:t:none", "t:none:m"), keys(rows))
        assertEquals(1, (rows[0] as GroupRow).openCount)
        assertEquals(0, (rows[3] as GroupRow).openCount)
    }

    @Test
    fun `hide scheduled a parent whose only child is a note is hidden, hiddenIds and hiddenInSidebar agree`() {
        val r = reader(
            lists = listOf(INBOX),
            tasks = listOf(todo("p", "inbox", "a").allDay(), note("n", "inbox", "a", parent = "p"))
        )
        assertEquals(emptyList(), taskKeys(sidebarRows(r, hide)))
        assertTrue(hiddenInSidebar(r, r.tasks.getValue("p")))
    }

    @Test
    fun `hide scheduled a scheduled parent with a note child that has an open to-do child is kept, through the note`() {
        val r = reader(
            lists = listOf(INBOX),
            tasks = listOf(
                todo("p", "inbox", "a").allDay(),
                note("n", "inbox", "a", parent = "p"),
                todo("c", "inbox", "a", parent = "n")
            )
        )
        assertEquals(listOf("t:p", "t:n", "t:c"), taskKeys(sidebarRows(r, hide)))
        assertFalse(hiddenInSidebar(r, r.tasks.getValue("p")))
        // Its to-do child scheduled too: nothing keeps the tree.
        val s = reader(
            lists = listOf(INBOX),
            tasks = listOf(
                todo("p", "inbox", "a").allDay(),
                note("n", "inbox", "a", parent = "p"),
                todo("c", "inbox", "a", parent = "n").allDay()
            )
        )
        assertEquals(emptyList(), taskKeys(sidebarRows(s, hide)))
        assertTrue(hiddenInSidebar(s, s.tasks.getValue("p")))
    }

    @Test
    fun `hide scheduled a note under a kept parent is shown, a top-level note is never hidden nor counted`() {
        val r = reader(
            lists = listOf(INBOX),
            tasks = listOf(
                todo("p", "inbox", "a").allDay(),
                note("n", "inbox", "a", parent = "p"),
                todo("u", "inbox", "b", parent = "p"),
                todo("q", "inbox", "b"),
                note("n2", "inbox", "a", parent = "q"),
                note("top", "inbox", "c"),
                note("top2", "inbox", "d"),
                todo("s", "inbox", "a", parent = "top2").allDay()
            )
        )
        val rows = sidebarRows(r, hide)
        assertEquals(listOf("t:p", "t:n", "t:u", "t:q", "t:n2", "t:top", "t:top2"), taskKeys(rows))
        val list = rows[0] as ListRow
        assertEquals(2, list.openCount) // p and q; the notes have rows only
        assertEquals(4, list.topCount)
        assertFalse(taskOf(rows, "top2")!!.hasChildren) // its scheduled child is hidden
        assertFalse(hiddenInSidebar(r, r.tasks.getValue("top")))
        assertFalse(hiddenInSidebar(r, r.tasks.getValue("top2")))
    }

    @Test
    fun `hide scheduled in Priority and Tag mode hides and keeps alike`() {
        val r = reader(
            lists = listOf(INBOX),
            tasks = listOf(
                todo("p", "inbox", "a").allDay(),
                note("n", "inbox", "a", parent = "p"),
                note("top", "inbox", "b")
            )
        )
        assertEquals(listOf("t:top"), taskKeys(sidebarRows(r, hide.copy(groupBy = GroupBy.PRIORITY))))
        assertEquals(listOf("t:none:top"), taskKeys(sidebarRows(r, hide.copy(groupBy = GroupBy.TAG))))
    }

    @Test
    fun `backlog a note under a backlog task is an in-view fact, a note whose parent is not in view is none`() {
        val r = reader(
            lists = listOf(INBOX),
            tasks = listOf(
                backlog("b", "inbox", "a"),
                note("n", "inbox", "a", parent = "b"),
                todo("c", "inbox", "a", parent = "n"),
                todo("t", "inbox", "b"),
                note("m", "inbox", "a", parent = "t"),
                note("top", "inbox", "c")
            )
        )
        assertEquals(
            listOf(
                Triple("b", null, TaskStatus.TASK_STATUS_TODO),
                Triple("c", "n", TaskStatus.TASK_STATUS_TODO),
                Triple("n", "b", TaskStatus.TASK_STATUS_NOTE)
            ),
            listFacts(r, "inbox", SidebarMode.BACKLOG).map { Triple(it.id, it.parent, it.status) }
        ) // store order (sort key, then id)
        val rows = sidebarRows(r, SidebarOptions(mode = SidebarMode.BACKLOG))
        assertEquals(listOf("t:b", "t:n", "t:c"), taskKeys(rows))
        assertEquals(trow("n", "inbox", depth = 2, hasChildren = true, note = true), taskOf(rows, "n"))
        assertEquals(1, (rows[0] as ListRow).openCount)
    }
}

class SidebarHideNotesTest {
    // work: a; n (a note) with c (a task) under it and d (done) under c; b; p (a task) with m (a note subtask) under it.
    private fun tree() = reader(
        lists = listOf(INBOX, mkList("work", "b")),
        tasks = listOf(
            todo("a", "work", "a"),
            note("n", "work", "b"),
            todo("c", "work", "a", parent = "n"),
            done("d", "work", "a", 1000, parent = "c"),
            todo("b", "work", "c"),
            todo("p", "work", "d"),
            note("m", "work", "a", parent = "p")
        )
    )

    @Test
    fun `hides every note with its whole subtree, in each grouping, the list's count follows what is listed`() {
        val r = tree()
        assertEquals(listOf("t:a", "t:n", "t:c", "t:b", "t:p", "t:m"), taskKeys(sidebarRows(r)))
        val rows = sidebarRows(r, SidebarOptions(hideNotes = true, doneOpen = setOf("work")))
        assertEquals(listOf("t:a", "t:b", "t:p"), taskKeys(rows))
        assertEquals(3, (rows.first { it.key == "l:work" } as ListRow).openCount)
        assertFalse(taskRowOf(rows, "p")!!.hasChildren)
        for (groupBy in listOf(GroupBy.PRIORITY, GroupBy.TAG)) {
            val ids = taskKeys(sidebarRows(r, SidebarOptions(groupBy = groupBy, hideNotes = true)))
            assertFalse("t:n" in ids, groupBy.name)
            assertFalse("t:c" in ids, groupBy.name)
            assertFalse("t:m" in ids, groupBy.name)
        }
    }

    @Test
    fun `underNote is a note or anything under one, shownOpen counts no hidden note with hideNotes`() {
        val r = tree()

        fun t(id: String) = r.tasks.getValue(id)
        assertEquals(listOf(true, true, true, true), listOf("n", "c", "d", "m").map { underNote(r, t(it)) })
        assertEquals(listOf(false, false, false), listOf("a", "b", "p").map { underNote(r, t(it)) })
        val top = listOf("a", "n", "b", "p").map(::t)
        assertEquals(listOf("a", "n", "b", "p"), top.filter(shownOpen(r, false)).map { it.id })
        assertEquals(listOf("a", "b", "p"), top.filter(shownOpen(r, false, null, true)).map { it.id })
        // the task acted on stays in
        assertEquals(listOf("a", "n", "b", "p"), top.filter(shownOpen(r, false, "n", true)).map { it.id })
    }
}

class SidebarWontDoTest {
    private fun row(rows: List<Row>, id: String) = taskRowOf(rows, id)

    @Test
    fun `listFacts in lists mode includes a won't-do task, as won't do`() {
        val r = reader(lists = listOf(INBOX), tasks = listOf(todo("a", "inbox", "a"), wontDo("w", "inbox", "b", 1000)))
        assertEquals(
            listOf("a" to TaskStatus.TASK_STATUS_TODO, "w" to TaskStatus.TASK_STATUS_WONT_DO),
            listFacts(r, "inbox").map { it.id to it.status }
        )
    }

    @Test
    fun `List mode a won't-do task sits in Completed, counted there and not open, its row is done and won't do`() {
        val r = reader(
            lists = listOf(INBOX),
            tasks = listOf(
                todo("a", "inbox", "a"),
                wontDo("w", "inbox", "b", 2000),
                done("d", "inbox", "c", 1000),
                wontDo("ws", "inbox", "a", 3000, parent = "a")
            )
        )
        val closed = sidebarRows(r)
        assertEquals(listOf("l:inbox", "t:a", "d:inbox", "new-list"), keys(closed))
        val list = closed[0] as ListRow
        assertEquals(1, list.openCount)
        assertEquals(1, list.topCount)
        assertFalse((closed[1] as TaskRow).hasChildren) // a won't-do subtask has no row, as a done one
        assertEquals(2, closed.filterIsInstance<DoneToggleRow>().first().count)
        val rows = sidebarRows(r, SidebarOptions(doneOpen = setOf("inbox")))
        assertEquals(listOf("l:inbox", "t:a", "d:inbox", "t:w", "t:d", "new-list"), keys(rows))
        assertEquals(trow("w", "inbox", done = true, wontDo = true), row(rows, "w"))
        assertFalse(row(rows, "d")!!.wontDo)
        assertFalse(row(rows, "a")!!.wontDo)
    }

    @Test
    fun `hideCompleted leaves a won't-do task out`() {
        val r = reader(lists = listOf(INBOX), tasks = listOf(todo("a", "inbox", "a"), wontDo("w", "inbox", "b", 1000)))
        assertEquals(
            listOf("l:inbox", "t:a", "new-list"),
            keys(sidebarRows(r, SidebarOptions(doneOpen = setOf("inbox"), hideCompleted = true)))
        )
    }

    @Test
    fun `a freshly closed won't-do task lingers in place like a done one, in every grouping`() {
        val r = reader(
            lists = listOf(INBOX),
            tags = listOf(mkTag("g1", "work")),
            tasks = listOf(todo("a", "inbox", "a"), wontDo("w", "inbox", "b", 1000), todo("b", "inbox", "c")),
            links = listOf(mkLink("w", "g1"))
        )
        val lingering = setOf("w")
        val rows = sidebarRows(r, SidebarOptions(lingering = lingering))
        assertEquals(listOf("l:inbox", "t:a", "t:w", "t:b", "new-list"), keys(rows))
        val w = row(rows, "w")!!
        assertTrue(w.done && w.lingering && w.wontDo)
        assertEquals(2, (rows[0] as ListRow).openCount)
        assertNull(rows.filterIsInstance<DoneToggleRow>().firstOrNull())
        val prio = sidebarRows(r, SidebarOptions(groupBy = GroupBy.PRIORITY, lingering = lingering))
        val pw = row(prio, "w")!!
        assertTrue(pw.done && pw.lingering && pw.wontDo)
        assertEquals(2, prio.filterIsInstance<GroupRow>().first { it.key == "g:p0" }.openCount)
        assertFalse(sidebarRows(r, SidebarOptions(groupBy = GroupBy.PRIORITY)).any { it is TaskRow && it.id == "w" })
        val tags = sidebarRows(r, SidebarOptions(groupBy = GroupBy.TAG, lingering = lingering))
        val tw = row(tags, "w")!!
        assertTrue(tw.done && tw.lingering && tw.wontDo)
        assertEquals(0, tags.filterIsInstance<GroupRow>().first { it.key == "g:t:g1" }.openCount)
    }

    @Test
    fun `backlog mode a won't-do task is a closed fact that lingers like a done one`() {
        val r = reader(
            lists = listOf(INBOX),
            tasks = listOf(
                backlog("b", "inbox", "a"),
                wontDo("w", "inbox", "b", 1000),
                wontDo("wc", "inbox", "a", 1000, parent = "b")
            )
        )
        assertEquals(
            listOf(
                Triple("b", null, TaskStatus.TASK_STATUS_TODO),
                Triple("wc", "b", TaskStatus.TASK_STATUS_WONT_DO),
                Triple("w", null, TaskStatus.TASK_STATUS_WONT_DO)
            ),
            listFacts(r, "inbox", SidebarMode.BACKLOG).map { Triple(it.id, it.parent, it.status) }
        )
        val rows = sidebarRows(r, SidebarOptions(mode = SidebarMode.BACKLOG, lingering = setOf("w")))
        val w = row(rows, "w")!!
        assertTrue(w.done && w.lingering && w.wontDo)
        assertNull(row(rows, "wc"))
    }
}
