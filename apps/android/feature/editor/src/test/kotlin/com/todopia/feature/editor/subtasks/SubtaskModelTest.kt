package com.todopia.feature.editor.subtasks

import com.todopia.feature.editor.child
import com.todopia.feature.editor.task
import com.todopia.model.store.MapPlannerReader
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import todopia.sync.v1.TaskStatus

class SubtaskModelTest {
    private fun reader(vararg t: todopia.sync.v1.Task) = MapPlannerReader(tasks = t.associateBy { it.id })

    @Test
    fun openChildrenAreTheOpenOnesInOrderAndClosedChildrenFollow() {
        val r = reader(
            task("p"),
            child("a", "p", "a"),
            child("b", "p", "b") { it.copy(status = TaskStatus.TASK_STATUS_DONE) },
            child("c", "p", "c") { it.copy(status = TaskStatus.TASK_STATUS_WONT_DO) },
            child("d", "p", "d") { it.copy(status = TaskStatus.TASK_STATUS_NOTE) },
            child("e", "p", "e") { it.copy(deleted_at = java.time.Instant.EPOCH) }
        )
        assertEquals(listOf("a", "d"), openChildren(r, "p").map { it.id })
        assertEquals(listOf("b", "c"), doneChildren(r, "p").map { it.id })
    }

    @Test
    fun aBacklogParentListsItsNotClosedChildren() {
        val r = reader(
            task("p") { it.copy(status = TaskStatus.TASK_STATUS_BACKLOG) },
            child("a", "p", "a") { it.copy(status = TaskStatus.TASK_STATUS_BACKLOG) },
            child("b", "p", "b")
        )
        assertEquals(listOf("a", "b"), openChildren(r, "p").map { it.id })
    }

    @Test
    fun theHeadingCountsTasksOnly() {
        val r = reader(
            task("p"),
            child("a", "p", "a"),
            child("n", "p", "b") { it.copy(status = TaskStatus.TASK_STATUS_NOTE) },
            child("d", "p", "c") { it.copy(status = TaskStatus.TASK_STATUS_DONE) },
            child("w", "p", "d") { it.copy(status = TaskStatus.TASK_STATUS_WONT_DO) }
        )
        val p = subtaskProgress(openChildren(r, "p"), doneChildren(r, "p"))
        assertEquals(1, p.done)
        assertEquals(2, p.total)
    }

    private val ids = listOf("a", "b", "c", "d")

    @Test
    fun aDropOnItsOwnPlaceIsNothing() {
        // The centre of row b (index 1) stays in the row.
        assertNull(resolveSubtaskDrop(ids, "b", 1.5f * 44, 44f))
        assertNull(resolveSubtaskDrop(ids, "b", 1.7f * 44, 44f))
    }

    @Test
    fun aDropPastTheNextRowMovesItDownOne() {
        val d = assertNotNull(resolveSubtaskDrop(ids, "b", 2.6f * 44, 44f))
        assertEquals(2, d.index)
        assertEquals(3, d.slot)
    }

    @Test
    fun aDropBeforeThePreviousRowMovesItUpOne() {
        val d = assertNotNull(resolveSubtaskDrop(ids, "b", 0.4f * 44, 44f))
        assertEquals(0, d.index)
        assertEquals(0, d.slot)
    }

    @Test
    fun aDropBelowTheLastOpenRowGoesToTheEnd() {
        val d = assertNotNull(resolveSubtaskDrop(ids, "a", 9f * 44, 44f))
        assertEquals(3, d.index)
        assertEquals(4, d.slot)
    }

    @Test
    fun aClosedOrUnknownRowOrANegativePositionIsNoDrop() {
        assertNull(resolveSubtaskDrop(ids, "zz", 44f, 44f))
        assertNull(resolveSubtaskDrop(ids, "b", -5f, 44f))
        assertNull(resolveSubtaskDrop(ids, "b", Float.NaN, 44f))
    }
}
