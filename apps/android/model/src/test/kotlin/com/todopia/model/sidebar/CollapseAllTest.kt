package com.todopia.model.sidebar

import com.todopia.model.view.mkList
import com.todopia.model.view.mkTag
import com.todopia.model.view.reader
import com.todopia.model.view.ts
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

/** "Collapse all" / "Expand all" on the Tasks screen (owner 2026-11-25): every group and every task with subtasks. */
class CollapseAllTest {
    private val r = reader(
        lists = listOf(
            INBOX,
            mkList("work", "b0"),
            mkList("sub", "a0", parentId = "work"),
            mkList("gone", "c0").copy(deleted_at = ts(1))
        ),
        tasks = listOf(
            todo("parent", "work", "a0"),
            todo("child", "work", "a0", parent = "parent"),
            done("closed-child", "work", "a1", 1, parent = "closed-parent"),
            done("closed-parent", "work", "a1", 1),
            todo("lonely", "work", "a2"),
            todo("trashed-child", "work", "a3", parent = "lonely").trashed(),
            todo("orphan", "work", "a4", parent = "trashed-parent"),
            todo("trashed-parent", "work", "a5").trashed()
        ),
        tags = listOf(mkTag("tag1", "home"), mkTag("tag0", "old").copy(deleted_at = ts(1)))
    )

    @Test
    fun everyTaskWithALiveSubtaskFoldsThenEveryLiveGroupOfTheGrouping() {
        val parents = listOf("closed-parent", "parent")
        assertEquals(parents + listOf("inbox", "sub", "work"), groupKeys(r, GroupBy.LIST))
        assertEquals(parents + listOf("p0", "p1", "p2", "p3"), groupKeys(r, GroupBy.PRIORITY))
        assertEquals(parents + listOf("t:tag1", "t:none"), groupKeys(r, GroupBy.TAG))
    }

    @Test
    fun foldingPutsEveryKeyLastInOrderAndKeepsTheOthers() {
        val keys = groupKeys(r, GroupBy.LIST)
        val folded = foldGroups(listOf("work", "stale", "parent"), keys, fold = true)
        assertEquals(listOf("stale") + keys, folded)
        assertTrue(allGroupsCollapsed(folded, keys))
    }

    @Test
    fun openingRemovesEveryKeyAndKeepsTheOthers() {
        val keys = groupKeys(r, GroupBy.LIST)
        val opened = foldGroups(listOf("inbox", "stale", "parent", "work", "p2"), keys, fold = false)
        assertEquals(listOf("stale", "p2"), opened)
        assertFalse(allGroupsCollapsed(opened, keys))
    }

    @Test
    fun oneOpenTaskMeansNotAllCollapsedAndNothingToFoldNeverIs() {
        assertFalse(allGroupsCollapsed(listOf("inbox", "sub", "work"), groupKeys(r, GroupBy.LIST)))
        assertFalse(allGroupsCollapsed(listOf("x"), emptyList()))
    }

    @Test
    fun theGroupsAreTheNewestKeysUnderTheCap() {
        val many = (1..MAX_COLLAPSED).map { "p$it-parent" }
        val keys = many + listOf("inbox", "work")
        val view = SidebarView(collapsed = foldGroups(emptyList(), keys, fold = true))
        val stored = view.toMap()["collapsed"] as List<*>
        assertEquals(MAX_COLLAPSED, stored.size)
        assertEquals(listOf("inbox", "work"), stored.takeLast(2))
    }
}
