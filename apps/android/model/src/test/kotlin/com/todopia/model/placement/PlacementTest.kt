package com.todopia.model.placement

import com.todopia.model.backlog
import com.todopia.model.done
import com.todopia.model.mutation.paths
import com.todopia.model.note
import com.todopia.model.reader
import com.todopia.model.tk
import com.todopia.model.todo
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import todopia.sync.v1.TaskStatus

// placeTask / indent / outdent (web/src/lib/commands/defs/task.ts); its cases are in defs.test.ts (task.move,
// task.indent, task.outdent), re-expressed here over the builders
class PlacementTest {
    @Test
    fun placesBetweenNeighboursWithOneKeyUpdate() {
        val e = reader(todo("a", key = "a"), todo("b", key = "c"), todo("m", key = "z"))
        val sibs = siblingsOf(e, "l1", null)
        val ms = placeTask(e, e.tasks.getValue("m"), "l1", null, sibs, 1)
        assertEquals(listOf("m"), ms.map { it.id })
        assertEquals(listOf("sort_key"), ms[0].paths)
        assertEquals(true, ms[0].task!!.sort_key in "a".."c")
    }

    @Test
    fun aRebalanceWritesTheChangedLiveSiblingsAndNeverATrashedRow() {
        // Two equal keys: concurrent appends. The moved task goes between them.
        val e =
            reader(
                todo("a", key = "V"),
                todo("b", key = "V"),
                todo("m", key = "W"),
                tk("dead", key = "V", deleted = true)
            )
        val sibs = siblingsOf(e, "l1", null)
        val ms = placeTask(e, e.tasks.getValue("m"), "l1", null, sibs, 1)
        assertEquals("m", ms[0].id)
        assertEquals(true, ms.drop(1).all { it.id in setOf("a", "b") && it.paths == listOf("sort_key") })
        assertEquals(true, ms.none { it.id == "dead" })
    }

    @Test
    fun aTaskChangingListTakesItsLiveSubtreeAlong() {
        val e = reader(todo("p"), todo("c", parent = "p"), todo("g", parent = "c"))
        val ms = placeTask(e, e.tasks.getValue("p"), "l2", null, emptyList(), 0)
        assertEquals(listOf("p", "c", "g"), ms.map { it.id })
        assertEquals(listOf("list_id", "sort_key"), ms[0].paths)
        assertEquals(listOf("list_id"), ms[1].paths)
    }

    @Test
    fun anOpenTaskPlacedUnderADoneParentReopensTheChain() {
        val e = reader(done("g"), done("p", parent = "g"), todo("t"))
        val ms = placeTask(e, e.tasks.getValue("t"), "l1", "p", emptyList(), 0)
        assertEquals(listOf("t", "p", "g"), ms.map { it.id })
        assertEquals(TaskStatus.TASK_STATUS_TODO, ms[1].task?.status)
    }

    @Test
    fun aClosedTaskUnderAClosedParentReopensNothingANoteNeither() {
        val e = reader(done("p"), done("t"), note("n"))
        assertEquals(listOf("t"), placeTask(e, e.tasks.getValue("t"), "l1", "p", emptyList(), 0).map { it.id })
        assertEquals(listOf("n"), placeTask(e, e.tasks.getValue("n"), "l1", "p", emptyList(), 0).map { it.id })
    }

    @Test
    fun anOpenTaskPlacedUnderABacklogParentGoesIntoTheBacklogWithItsSubtree() {
        val e = reader(backlog("bp"), todo("t"), todo("c", parent = "t"))
        val ms = placeTask(e, e.tasks.getValue("t"), "l1", "bp", emptyList(), 0)
        assertEquals(listOf("t", "t", "c"), ms.map { it.id })
        assertEquals(TaskStatus.TASK_STATUS_BACKLOG, ms[1].task?.status)
        assertEquals(TaskStatus.TASK_STATUS_BACKLOG, ms[2].task?.status)
    }

    @Test
    fun indentMakesTheTaskASubtaskOfThePreviousOpenSiblingAtTheEndOfItsChildren() {
        val e = reader(todo("a", key = "a"), todo("b", key = "k"), todo("a1", parent = "a", key = "a"))
        val ms = assertNotNull(indentMutations(e, "b"))
        assertEquals(listOf("list_id", "parent_task_id", "sort_key"), ms[0].paths)
        assertEquals("a", ms[0].task?.parent_task_id)
        assertEquals(true, ms[0].task!!.sort_key > "a")
    }

    @Test
    fun indentIsNullForTheFirstSiblingABacklogTaskOrWhenTheVisibleFilterHidesThePrevious() {
        val e = reader(todo("a", key = "a"), todo("b", key = "b"), backlog("bb", key = "c"))
        assertNull(indentMutations(e, "a"))
        assertNull(indentMutations(e, "bb"))
        assertNull(indentMutations(e, "b") { it.id != "a" })
        assertNotNull(indentMutations(e, "b"))
    }

    @Test
    fun indentSkipsAClosedPreviousSibling() {
        val e = reader(todo("a", key = "a"), done("d", key = "b"), todo("b", key = "c"))
        assertEquals("a", assertNotNull(indentMutations(e, "b"))[0].task?.parent_task_id)
    }

    @Test
    fun outdentPutsTheSubtaskRightAfterItsParent() {
        val e = reader(todo("p", key = "a"), todo("q", key = "z"), todo("c", parent = "p", key = "a"))
        val ms = assertNotNull(outdentMutations(e, "c"))
        assertEquals(listOf("list_id", "parent_task_id", "sort_key"), ms[0].paths)
        assertEquals("", ms[0].task?.parent_task_id)
        assertEquals(true, ms[0].task!!.sort_key in "a".."z")
    }

    @Test
    fun outdentIsNullForATopLevelTask() {
        assertNull(outdentMutations(reader(todo("a")), "a"))
    }
}
