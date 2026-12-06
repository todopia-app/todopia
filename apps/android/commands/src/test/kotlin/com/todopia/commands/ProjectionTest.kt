// Port of web/src/lib/model/projection.test.ts
package com.todopia.appmands

import com.todopia.model.store.MapPlannerReader
import com.todopia.model.task.NewTask
import com.todopia.model.task.createTask
import com.todopia.model.task.endSortKey
import com.todopia.model.task.moveTask
import com.todopia.model.task.setPriority
import com.todopia.model.task.trashTask
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNotNull
import kotlin.test.assertNotSame
import kotlin.test.assertNull
import kotlin.test.assertSame
import kotlin.test.assertTrue
import todopia.sync.v1.Task

class ProjectionTest {
    private val base = MapPlannerReader(
        lists = listOf(list("l1"), list("l2") { it.copy(sort_key = "b") }).associateBy { it.id },
        tasks = listOf(
            task("a") { it.copy(list_id = "l1", sort_key = "a") },
            task("b") { it.copy(list_id = "l1", sort_key = "b") },
            task("c") { it.copy(list_id = "l2", sort_key = "a") },
            task("s") { it.copy(list_id = "l1", parent_task_id = "a", sort_key = "a") }
        ).associateBy { it.id }
    )

    private fun new(id: String, list: String, key: String, parent: String = "") =
        createTask(NewTask(id = id, listId = list, title = id, sortKey = key, parentTaskId = parent)) { id }

    private fun t(id: String): Task = base.tasks.getValue(id)

    private fun Projection.ids(list: String) = tasksIn(list).map { it.id }

    @Test
    fun showsTheBaseThroughUntilAStepIsAddedAndNeverChangesTheBase() {
        val p = Projection(base)
        assertSame(t("a"), p.tasks["a"])
        assertEquals(listOf("a", "s", "b"), p.ids("l1"))
        p.add(listOf(setPriority(t("a"), 3), new("n", "l1", "c")))
        assertEquals(0, t("a").priority)
        assertEquals(3, base.tasksIn("l1").size)
    }

    @Test
    fun showsAnUpdateMaskedFieldsOnly() {
        val p = Projection(base)
        p.add(listOf(setPriority(t("a"), 3)))
        val a = assertNotNull(p.tasks["a"])
        assertEquals(3 to "a", a.priority to a.title)
        assertNotSame(t("a"), a)
        assertTrue(p.tasks.containsKey("a"))
        assertNull(p.tasks["zzz"])
    }

    @Test
    fun showsACreateInTasksInAndChildrenOfInSortOrder() {
        val p = Projection(base)
        p.add(listOf(new("n1", "l1", "aV"), new("n2", "l1", "b", parent = "a")))
        assertEquals(listOf("a", "s", "n1", "b", "n2"), p.ids("l1"))
        assertEquals(listOf("s", "n2"), p.childrenOf("a").map { it.id })
        assertEquals("a", p.tasks["n2"]?.parent_task_id)
    }

    @Test
    fun leavesDeletedAtSetAfterADelete() {
        val p = Projection(base)
        p.add(listOf(trashTask(t("b"))))
        assertNotNull(p.tasks["b"]?.deleted_at)
        assertNotNull(p.tasksIn("l1").first { it.id == "b" }.deleted_at)
        assertNull(t("b").deleted_at)
    }

    @Test
    fun givesTheSecondCopyAKeyAfterTheFirst() {
        val p = Projection(base)
        val k1 = endSortKey(p.tasksIn("l2").map { it.sort_key })
        p.add(listOf(new("n1", "l2", k1)))
        val k2 = endSortKey(p.tasksIn("l2").map { it.sort_key })
        assertTrue(k2 > k1 && k1 > "a")
    }

    @Test
    fun anUpdateMovingATaskShowsItInItsNewListAndParentAndDropsItFromTheOld() {
        val p = Projection(base)
        p.add(listOf(moveTask(t("b"), "l2", null, "b")))
        assertEquals(listOf("c", "b"), p.ids("l2"))
        assertEquals(listOf("a", "s"), p.ids("l1"))
        val q = Projection(base)
        q.add(listOf(moveTask(t("s"), "l1", "b", "a")))
        assertEquals(listOf("s"), q.childrenOf("b").map { it.id })
        assertTrue(q.childrenOf("a").isEmpty())
    }

    @Test
    fun keepsReadsRightWhenOneRowChangesAgainBetweenReads() {
        val p = Projection(base)
        assertEquals(listOf("c"), p.ids("l2"))
        p.add(listOf(moveTask(t("a"), "l2", null, "b")))
        assertEquals(listOf("c", "a"), p.ids("l2"))
        p.add(listOf(moveTask(p.tasks.getValue("a"), "l2", null, "0V")))
        assertEquals(listOf("a", "c"), p.ids("l2"))
        p.add(listOf(moveTask(p.tasks.getValue("a"), "l1", null, "a")))
        assertEquals(listOf("c"), p.ids("l2"))
        assertEquals(listOf("a", "s", "b"), p.ids("l1"))
        p.add(listOf(trashTask(p.tasks.getValue("a"))))
        assertNotNull(p.tasksIn("l1")[0].deleted_at)
    }

    @Test
    fun iteratesBaseAndCreatedRowsAndKeepsEveryMutationInOrder() {
        val p = Projection(base)
        val m1 = setPriority(t("a"), 2)
        val m2 = new("n1", "l1", "z")
        p.add(listOf(m1))
        p.add(listOf(m2))
        assertEquals(listOf(m1, m2), p.mutations)
        assertEquals(setOf("a", "b", "c", "n1", "s"), p.tasks.keys)
        assertEquals(5, p.tasks.size)
        assertEquals(2, p.tasks.values.first { it.id == "a" }.priority)
        assertSame(base.lists, p.lists)
    }
}
