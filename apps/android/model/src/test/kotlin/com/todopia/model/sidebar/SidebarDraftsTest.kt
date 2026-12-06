package com.todopia.model.sidebar

import com.todopia.model.view.mkLink
import com.todopia.model.view.mkList
import com.todopia.model.view.mkTag
import com.todopia.model.view.reader
import java.time.Instant
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue
import todopia.sync.v1.Task

// Ports web/src/lib/model/sidebar.test.ts: add-task rows, task drafts, a list's top draft, subtask drafts, the
// Completed window.

private fun add(key: String, group: AddTarget, depth: Int, empty: Boolean) = AddTaskRow(key, group, depth, empty)

class SidebarAddTaskRowsTest {
    @Test
    fun `List mode one after every expanded list's open tasks, subtree included, before Completed`() {
        val r = reader(
            lists = listOf(INBOX, mkList("work", "b"), mkList("deep", parentId = "work")),
            tasks = listOf(
                todo("t1", "work", "a"),
                todo("t2", "work", "a", parent = "t1"),
                done("d1", "work", "b", 1000)
            )
        )
        val rows = withAdd(r)
        assertEquals(
            listOf("l:inbox", "a:inbox", "l:work", "t:t1", "t:t2", "a:work", "d:work", "l:deep", "a:deep", "new-list"),
            keys(rows)
        )
        assertEquals(add("a:inbox", AddTarget.ByList("inbox"), 1, true), rows[1])
        assertEquals(add("a:work", AddTarget.ByList("work"), 1, false), rows[5])
        assertEquals(add("a:deep", AddTarget.ByList("deep"), 2, true), rows[8])
    }

    @Test
    fun `List mode none in a collapsed list, one after a collapsed task's row, a lingering task leaves it empty`() {
        val r = reader(
            lists = listOf(INBOX, mkList("work", "b")),
            tasks = listOf(
                todo("t1", "work", "a"),
                todo("t2", "work", "a", parent = "t1"),
                done("d1", "inbox", "a", 5000)
            )
        )
        assertEquals(
            listOf("l:inbox", "a:inbox", "d:inbox", "l:work", "new-list"),
            keys(withAdd(r, SidebarOptions(collapsed = setOf("work"))))
        )
        assertEquals(
            listOf("l:inbox", "a:inbox", "d:inbox", "l:work", "t:t1", "a:work", "new-list"),
            keys(withAdd(r, SidebarOptions(collapsed = setOf("t1"))))
        )
        val lingering = withAdd(r, SidebarOptions(lingering = setOf("d1")))
        assertEquals(
            listOf("l:inbox", "t:d1", "a:inbox", "l:work", "t:t1", "t:t2", "a:work", "new-list"),
            keys(lingering)
        )
        assertTrue((lingering[2] as AddTaskRow).empty)
    }

    @Test
    fun `Priority mode one at the end of every expanded group, empty groups included`() {
        val r =
            reader(
                lists = listOf(INBOX),
                tasks = listOf(todo("t1", "inbox", "a", priority = 2), todo("t2", "inbox", "b"))
            )
        val rows = withAdd(r, SidebarOptions(groupBy = GroupBy.PRIORITY))
        assertEquals(listOf("g:p3", "a:p3", "g:p2", "t:t1", "a:p2", "g:p1", "a:p1", "g:p0", "t:t2", "a:p0"), keys(rows))
        assertEquals(add("a:p3", AddTarget.ByPriority(3), 1, true), rows[1])
        assertEquals(add("a:p2", AddTarget.ByPriority(2), 1, false), rows[4])
        val collapsed = withAdd(r, SidebarOptions(groupBy = GroupBy.PRIORITY, collapsed = setOf("p2")))
        assertEquals(listOf("g:p3", "a:p3", "g:p2", "g:p1", "a:p1", "g:p0", "t:t2", "a:p0"), keys(collapsed))
    }

    @Test
    fun `Tag mode one at the end of every expanded tag group and of No tags`() {
        val r = reader(
            lists = listOf(INBOX),
            tags = listOf(mkTag("g1", "work"), mkTag("g2", "alpha")),
            tasks = listOf(todo("t1", "inbox", "a"), todo("t2", "inbox", "b")),
            links = listOf(mkLink("t1", "g1"))
        )
        val rows = withAdd(r, SidebarOptions(groupBy = GroupBy.TAG))
        assertEquals(
            listOf("g:t:g2", "a:t:g2", "g:t:g1", "t:g1:t1", "a:t:g1", "g:t:none", "t:none:t2", "a:t:none"),
            keys(rows)
        )
        assertEquals(add("a:t:g2", AddTarget.ByTag("g2"), 1, true), rows[1])
        assertEquals(add("a:t:g1", AddTarget.ByTag("g1"), 1, false), rows[4])
        assertEquals(add("a:t:none", AddTarget.ByTag(null), 1, false), rows[7])
        val collapsed = withAdd(r, SidebarOptions(groupBy = GroupBy.TAG, collapsed = setOf("t:g1", "t:none")))
        assertEquals(listOf("g:t:g2", "a:t:g2", "g:t:g1", "g:t:none"), keys(collapsed))
    }

    @Test
    fun `every row key stays unique with add rows, drafts and done toggles`() {
        val r = reader(
            lists = listOf(INBOX, mkList("work", "b")),
            tasks = listOf(todo("t1", "work", "a"), done("d1", "work", "b", 1000)),
            tags = listOf(mkTag("g1", "work")),
            links = listOf(mkLink("t1", "g1"))
        )
        val draft = Draft.NewTask(AddTarget.ByList("work"))
        for (groupBy in GroupBy.entries) {
            val rows = withAdd(r, SidebarOptions(groupBy = groupBy, doneOpen = setOf("work"), draft = draft))
            assertEquals(rows.size, keys(rows).toSet().size, groupBy.name)
        }
    }
}

class SidebarTaskDraftsTest {
    private fun fixture() = reader(
        lists = listOf(INBOX, mkList("work", "b")),
        tags = listOf(mkTag("g1", "work")),
        tasks = listOf(todo("t1", "work", "a", priority = 3), done("d1", "work", "b", 1000)),
        links = listOf(mkLink("t1", "g1"))
    )

    @Test
    fun `a draft replaces its group's add row, with the group's depth`() {
        val rows =
            withAdd(
                fixture(),
                SidebarOptions(doneOpen = setOf("work"), draft = Draft.NewTask(AddTarget.ByList("work")))
            )
        assertEquals(listOf("l:inbox", "a:inbox", "l:work", "t:t1", "n:work", "d:work", "t:d1", "new-list"), keys(rows))
        assertEquals(TaskDraftRow("n:work", AddTarget.ByList("work"), 1), rows[4])
    }

    @Test
    fun `works in Priority and Tag mode, for No tags too`() {
        val p =
            withAdd(
                fixture(),
                SidebarOptions(groupBy = GroupBy.PRIORITY, draft = Draft.NewTask(AddTarget.ByPriority(3)))
            )
        assertEquals(listOf("g:p3", "t:t1", "n:p3", "g:p2", "a:p2", "g:p1", "a:p1", "g:p0", "a:p0"), keys(p))
        val t = withAdd(fixture(), SidebarOptions(groupBy = GroupBy.TAG, draft = Draft.NewTask(AddTarget.ByTag(null))))
        assertEquals(listOf("g:t:g1", "t:g1:t1", "a:t:g1", "g:t:none", "n:t:none"), keys(t))
        assertEquals(TaskDraftRow("n:t:none", AddTarget.ByTag(null), 1), t.last())
    }

    @Test
    fun `shows nothing for a collapsed group or a group of another mode, and the add rows stay`() {
        val collapsed = withAdd(
            fixture(),
            SidebarOptions(collapsed = setOf("work"), draft = Draft.NewTask(AddTarget.ByList("work")))
        )
        assertEquals(listOf("l:inbox", "a:inbox", "l:work", "new-list"), keys(collapsed))
        val other = withAdd(fixture(), SidebarOptions(draft = Draft.NewTask(AddTarget.ByPriority(3))))
        assertEquals(listOf("l:inbox", "a:inbox", "l:work", "t:t1", "a:work", "d:work", "new-list"), keys(other))
    }

    @Test
    fun `a list draft and a task draft are one option, the list draft leaves every add row`() {
        val rows = withAdd(fixture(), SidebarOptions(draft = Draft.NewList(null)))
        assertEquals(
            listOf("l:inbox", "a:inbox", "l:work", "t:t1", "a:work", "d:work", "draft", "new-list"),
            keys(rows)
        )
    }
}

class SidebarTopDraftTest {
    private fun fixture() = reader(
        lists = listOf(INBOX, mkList("work", "b"), mkList("deep", parentId = "work")),
        tasks = listOf(todo("t1", "work", "a"), done("d1", "work", "b", 1000), todo("x1", "deep", "a"))
    )

    private fun top(listId: String) = Draft.NewTask(AddTarget.ByList(listId), top = true)

    @Test
    fun `comes right after the list row, keyed o listId, at the list's depth, the list's add row stays`() {
        val rows = withAdd(fixture(), SidebarOptions(draft = top("work")))
        assertEquals(
            listOf(
                "l:inbox", "a:inbox", "l:work", "o:work", "t:t1", "a:work", "d:work",
                "l:deep", "t:x1", "a:deep", "new-list"
            ),
            keys(rows)
        )
        assertEquals(TaskDraftRow("o:work", AddTarget.ByList("work"), 1), rows[3])
        val deep = withAdd(fixture(), SidebarOptions(draft = top("deep")))
        assertEquals(listOf("l:deep", "o:deep", "t:x1"), keys(deep).subList(6, 9))
        assertEquals(2, (deep[7] as TaskDraftRow).depth)
        assertEquals(rows.size, keys(rows).toSet().size)
    }

    @Test
    fun `an empty list gets it before its add row`() {
        val empty = reader(lists = listOf(INBOX))
        assertEquals(
            listOf("l:inbox", "o:inbox", "a:inbox", "new-list"),
            keys(withAdd(empty, SidebarOptions(draft = top("inbox"))))
        )
    }

    @Test
    fun `is absent for a collapsed list, a list of a collapsed parent, and in Priority and Tag mode`() {
        assertEquals(
            listOf("l:inbox", "a:inbox", "l:work", "new-list"),
            keys(withAdd(fixture(), SidebarOptions(draft = top("work"), collapsed = setOf("work"))))
        )
        assertFalse(
            withAdd(fixture(), SidebarOptions(draft = top("deep"), collapsed = setOf("work"))).any {
                it.key ==
                    "o:deep"
            }
        )
        for (groupBy in listOf(GroupBy.PRIORITY, GroupBy.TAG)) {
            assertFalse(
                withAdd(fixture(), SidebarOptions(groupBy = groupBy, draft = top("work"))).any {
                    it is TaskDraftRow
                },
                groupBy.name
            )
        }
    }

    @Test
    fun `the backlog shows the draft's list and its add row though it has no backlog task`() {
        val b = reader(
            lists = listOf(INBOX, mkList("work", "b")),
            tasks = listOf(backlog("b1", "inbox", "a"), todo("w1", "work", "a"))
        )
        val mode = SidebarOptions(mode = SidebarMode.BACKLOG)
        assertEquals(listOf("l:inbox", "t:b1", "a:inbox"), keys(withAdd(b, mode)))
        assertEquals(
            listOf("l:inbox", "t:b1", "a:inbox", "l:work", "o:work", "a:work"),
            keys(withAdd(b, mode.copy(draft = top("work"))))
        )
    }
}

class SidebarSubtaskDraftsTest {
    // work: a (a2 (a2x), a1), b, in sort-key order; done: d (with c, done); home: h
    private fun fixture(vararg more: Task) = reader(
        lists = listOf(INBOX, mkList("work", "b"), mkList("home", "c")),
        tasks = listOf(
            todo("a", "work", "a"),
            todo("b", "work", "b"),
            todo("a1", "work", "b", parent = "a"),
            todo("a2", "work", "a", parent = "a"),
            todo("a2x", "work", "a", parent = "a2"),
            done("d", "work", "c", 1000),
            todo("h", "home", "a")
        ) + more
    )

    private fun sub(parentId: String, depth: Int) = SubtaskDraftRow("s:$parentId", parentId, depth)

    private fun draftOf(rows: List<Row>) = rows.filterIsInstance<SubtaskDraftRow>()

    private fun draft(id: String) = Draft.NewSubtask(id)

    @Test
    fun `lands after the parent's last shown descendant, nested ones included, one level deeper than the parent`() {
        val top = withAdd(fixture(), SidebarOptions(draft = draft("a")))
        assertEquals(listOf("l:work", "t:a", "t:a2", "t:a2x", "t:a1", "s:a", "t:b"), keys(top).subList(2, 9))
        assertEquals(sub("a", 2), top.first { it.key == "s:a" })
        val inner = withAdd(fixture(), SidebarOptions(draft = draft("a2")))
        assertEquals(listOf("t:a", "t:a2", "t:a2x", "s:a2", "t:a1"), keys(inner).subList(3, 8))
        assertEquals(sub("a2", 3), inner.first { it.key == "s:a2" })
    }

    @Test
    fun `comes right after a childless parent, also the list's last task, before the add row, the add rows stay`() {
        val leaf = withAdd(fixture(), SidebarOptions(draft = draft("a2x")))
        assertEquals(listOf("t:a2x", "s:a2x", "t:a1"), keys(leaf).subList(5, 8))
        assertEquals(sub("a2x", 4), leaf.first { it.key == "s:a2x" })
        val last = withAdd(fixture(), SidebarOptions(draft = draft("b")))
        assertEquals(listOf("t:b", "s:b", "a:work"), keys(last).subList(7, 10))
        assertEquals(sub("b", 2), last.first { it.key == "s:b" })
        assertEquals(listOf("a:inbox", "a:work", "a:home"), last.filterIsInstance<AddTaskRow>().map { it.key })
        assertEquals(last.size, keys(last).toSet().size)
    }

    @Test
    fun `nests under the list's depth`() {
        val deep = reader(
            lists = listOf(INBOX, mkList("work", "b"), mkList("deep", parentId = "work")),
            tasks = listOf(todo("p", "deep", "a"), todo("c", "deep", "a", parent = "p"))
        )
        assertEquals(listOf(sub("p", 3)), draftOf(withAdd(deep, SidebarOptions(draft = draft("p")))))
    }

    @Test
    fun `is absent when the parent has no row, collapsed, hidden as scheduled or missing`() {
        assertEquals(
            emptyList(),
            draftOf(withAdd(fixture(), SidebarOptions(draft = draft("a"), collapsed = setOf("work"))))
        )
        assertEquals(
            emptyList(),
            draftOf(withAdd(fixture(), SidebarOptions(draft = draft("a2x"), collapsed = setOf("a"))))
        )
        val scheduled = fixture(todo("s", "home", "b").allDay())
        assertEquals(listOf(sub("s", 2)), draftOf(withAdd(scheduled, SidebarOptions(draft = draft("s")))))
        assertEquals(emptyList(), draftOf(withAdd(scheduled, SidebarOptions(draft = draft("s"), hideScheduled = true))))
        assertEquals(emptyList(), draftOf(withAdd(fixture(), SidebarOptions(draft = draft("nope")))))
    }

    @Test
    fun `is absent for a done parent, lingering in place or in the Completed block`() {
        assertEquals(
            emptyList(),
            draftOf(withAdd(fixture(), SidebarOptions(draft = draft("d"), doneOpen = setOf("work"))))
        )
        val rows = withAdd(fixture(), SidebarOptions(draft = draft("d"), lingering = setOf("d")))
        assertTrue(rows.any { it.key == "t:d" })
        assertEquals(emptyList(), draftOf(rows))
    }

    @Test
    fun `is absent in Priority and Tag mode, their subtasks are flat`() {
        for (groupBy in listOf(GroupBy.PRIORITY, GroupBy.TAG)) {
            val rows = withAdd(fixture(), SidebarOptions(groupBy = groupBy, draft = draft("a")))
            assertEquals(emptyList(), draftOf(rows), groupBy.name)
            assertFalse(rows.any { it is TaskDraftRow }, groupBy.name)
        }
    }

    @Test
    fun `works in the backlog's List mode`() {
        val b =
            reader(
                lists = listOf(INBOX),
                tasks = listOf(backlog("p", "inbox", "a"), backlog("c", "inbox", "a", parent = "p"))
            )
        val rows = withAdd(b, SidebarOptions(mode = SidebarMode.BACKLOG, draft = draft("p")))
        assertEquals(listOf("l:inbox", "t:p", "t:c", "s:p", "a:inbox"), keys(rows))
    }

    @Test
    fun `one draft at a time, a task draft or a list draft shows no subtask draft`() {
        val byTask = withAdd(fixture(), SidebarOptions(draft = Draft.NewTask(AddTarget.ByList("work"))))
        assertEquals(emptyList(), draftOf(byTask))
        assertEquals(listOf("n:work"), byTask.filterIsInstance<TaskDraftRow>().map { it.key })
        assertEquals(emptyList(), draftOf(withAdd(fixture(), SidebarOptions(draft = Draft.NewList(null)))))
        val bySubtask = withAdd(fixture(), SidebarOptions(draft = draft("a")))
        assertFalse(bySubtask.any { it is TaskDraftRow || it is ListDraftRow })
    }
}

class SidebarCompletedWindowTest {
    private val day = 86_400_000L
    private val now = 1_800_000_000_000L

    private fun fixture() = reader(
        lists = listOf(INBOX, mkList("work", "b")),
        tasks = listOf(
            todo("t1", "work", "a"),
            done("old", "work", "b", now - 91 * day),
            done("edge", "work", "c", now - 90 * day),
            done("recent", "work", "d", now - 89 * day),
            done("fresh", "work", "e", now - 1000),
            mkTaskDone("nodate", "work", "f"),
            done("ancient", "inbox", "a", now - 500 * day)
        )
    )

    private fun mkTaskDone(id: String, listId: String, sortKey: String) =
        todo(id, listId, sortKey).copy(status = todopia.sync.v1.TaskStatus.TASK_STATUS_DONE)

    private fun rows(o: SidebarOptions, at: Long = now) =
        com.todopia.model.sidebar.sidebarRows(fixture(), o, Instant.ofEpochMilli(at))

    @Test
    fun `keeps the tasks completed within 90 days, a task without a completion time, and counts only them`() {
        val rows = rows(SidebarOptions(doneOpen = setOf("work")))
        val ids = rows.filterIsInstance<TaskRow>().filter { it.done }.map { it.id }
        assertEquals(listOf("nodate", "fresh", "recent", "edge"), ids)
        val toggle = rows.filterIsInstance<DoneToggleRow>().first()
        assertEquals("work", toggle.listId)
        assertEquals(4, toggle.count)
    }

    @Test
    fun `drops the toggle of a list whose done tasks are all older`() {
        val rows = rows(SidebarOptions(doneOpen = setOf("inbox")))
        assertFalse(rows.any { it is DoneToggleRow && it.listId == "inbox" })
    }

    @Test
    fun `reads the clock when the rows are built`() {
        val later = rows(SidebarOptions(), now + 2 * day)
        // "edge" and "recent" are 92 and 91 days old by then
        assertEquals(2, later.filterIsInstance<DoneToggleRow>().first().count)
    }
}
