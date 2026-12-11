// Port of the task.move / moveUp / moveDown / indent / outdent / pickList cases of
// web/src/lib/commands/defs/defs.test.ts ("task commands for lists, priority and moves", "subtask commands",
// "the sidebar's hidden scheduled tasks and the order commands", "task.moveUp / task.moveDown (A15)").
package com.todopia.appmands

import com.todopia.model.mutation.paths
import java.time.Instant
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue
import todopia.sync.v1.Op

class TaskPlaceCommandsTest {
    private val move = TaskPlaceCommands.move

    private fun ids(h: Harness, listId: String) = h.store.reader().tasksIn(listId).filter {
        it.deleted_at == null
    }.map { it.id }

    private fun topIds(h: Harness, listId: String = INBOX) =
        h.store.reader().tasksIn(listId).filter { it.deleted_at == null && it.parent_task_id.isEmpty() }.map { it.id }

    private fun children(h: Harness, id: String) = h.store.reader().childrenOf(id).filter {
        it.deleted_at == null
    }.map { it.id }

    private fun dated(id: String, key: String) = allDay(top(id, key), "2026-11-16")

    @Test
    fun moveReordersByOpenIndexDoneRowsAreNeighboursButNotCounted() {
        val h = harness(tasks = listOf(top("t1", "a"), top("d1", "b", status = DONE), top("t2", "c"), top("m", "d")))
        assertTrue(h.runner.run(move, TaskMove("m", INBOX, null, 1)))
        assertEquals(listOf("sort_key"), h.store.calls.single().single().paths)
        assertEquals(listOf("t1", "d1", "m", "t2"), ids(h, INBOX))
        h.run(move, TaskMove("m", INBOX, null, 0))
        assertEquals(listOf("m", "t1", "d1", "t2"), ids(h, INBOX))
        h.run(move, TaskMove("m", INBOX, null, TaskMove.END))
        assertEquals(listOf("t1", "d1", "t2", "m"), ids(h, INBOX))
        h.runner.undo()
        assertEquals(listOf("m", "t1", "d1", "t2"), ids(h, INBOX))
    }

    @Test
    fun moveToWhereTheTaskAlreadyIsWritesNothing() {
        val h = harness(tasks = listOf(top("t1", "a"), top("d1", "b", status = DONE), top("m", "c"), top("t2", "d")))
        assertEquals(RunOutcome.Unavailable, h.run(move, TaskMove("m", INBOX, null, 1)))
        assertEquals(RunOutcome.Unavailable, h.run(move, TaskMove("t2", INBOX, null, TaskMove.END)))
        assertTrue(h.store.calls.isEmpty())
        assertFalse(h.runner.canUndo.value)
        assertTrue(h.runner.run(move, TaskMove("t1", INBOX, null, 1)))
    }

    @Test
    fun moveToAnotherListChangesListIdAndSortKey() {
        val h = harness(lists = listOf(list("w")), tasks = listOf(top("m", "a"), top("x", "a", "w")))
        val sent = h.roundTrip(move, TaskMove("m", "w", null, 1))
        assertEquals(listOf("list_id", "sort_key"), sent.single().paths)
        assertEquals(listOf("x", "m"), ids(h, "w"))
    }

    @Test
    fun aMoveThatRebalancesWritesTheTaskAndTheChangedLiveRowsInOneStep() {
        val h =
            harness(
                tasks = listOf(
                    top("x", "a"),
                    top("y", "a"),
                    top("trashed", "a").copy(deleted_at = Instant.EPOCH),
                    top("m", "b")
                )
            )
        val sent = h.roundTrip(move, TaskMove("m", INBOX, null, 1))
        assertTrue(sent.size > 1)
        assertFalse("trashed" in sent.map { it.id })
        assertEquals(listOf("x", "m", "y"), ids(h, INBOX))
    }

    @Test
    fun moveIsUnavailableForAMissingOrTrashedTaskATrashedTargetListOrANegativeIndex() {
        val h = harness(
            lists = listOf(list("gone") { it.copy(deleted_at = Instant.EPOCH) }),
            tasks = listOf(top("t", "a"), top("dead", "b").copy(deleted_at = Instant.EPOCH))
        )
        assertTrue(h.available(move, TaskMove("t", INBOX, null, 0)))
        assertFalse(h.available(move, TaskMove("nope", INBOX, null, 0)))
        assertFalse(h.available(move, TaskMove("dead", INBOX, null, 0)))
        assertFalse(h.available(move, TaskMove("t", "gone", null, 0)))
        assertFalse(h.available(move, TaskMove("t", "nope", null, 0)))
        assertFalse(h.available(move, TaskMove("t", INBOX, null, -1)))
    }

    @Test
    fun moveIntoAParentCountsItsOpenChildrenAndReopensADoneParent() {
        val h =
            harness(
                tasks = listOf(top("p", "a", status = DONE), sub("c1", "p", "a"), sub("c2", "p", "b"), top("m", "b"))
            )
        h.roundTrip(move, TaskMove("m", INBOX, "p", 1))
        assertEquals(listOf("c1", "m", "c2"), children(h, "p"))
        assertEquals(TODO, h.task("p")!!.status)
    }

    @Test
    fun moveIsUnavailableWhenCanNestFails() {
        val h =
            harness(lists = listOf(list("w")), tasks = listOf(top("p", "a"), sub("c", "p", "a"), top("o", "a", "w")))
        assertFalse(h.available(move, TaskMove("p", INBOX, "c", 0)), "its own subtree")
        assertFalse(h.available(move, TaskMove("p", INBOX, "o", 0)), "a parent in another list")
    }

    @Test
    fun movingAParentToAnotherListMovesEveryDescendantLocallyAndOneUndoRestoresAll() {
        val h = harness(
            lists = listOf(list("w")),
            tasks = listOf(
                top("p", "a"),
                sub("c", "p", "a"),
                sub("g", "c", "a"),
                sub("g2", "c", "b").copy(deleted_at = Instant.EPOCH)
            )
        )
        h.roundTrip(move, TaskMove("p", "w", null, 0))
        for (id in listOf("p", "c", "g")) assertEquals("w", h.task(id)!!.list_id)
        assertEquals(INBOX, h.task("g2")!!.list_id, "trashed rows are left alone")
    }

    @Test
    fun theIndexCountsTheSiblingsTheSidebarShows() {
        // a, H (scheduled, hidden), b, c in that order.
        val h =
            harness(tasks = listOf(top("a", "a"), dated("h", "b"), top("b", "c"), top("c", "d")), hideScheduled = true)
        h.run(move, TaskMove("c", INBOX, null, 1))
        assertEquals(listOf("a", "h", "c", "b"), ids(h, INBOX))
        h.run(move, TaskMove("b", INBOX, null, 0))
        assertEquals(listOf("b", "a", "h", "c"), ids(h, INBOX))
        // With the filter off the index counts every open sibling again.
        val g = harness(tasks = listOf(top("a", "a"), dated("h", "b"), top("b", "c"), top("c", "d")))
        g.run(move, TaskMove("c", INBOX, null, 1))
        assertEquals(listOf("a", "c", "h", "b"), ids(g, INBOX))
    }

    // ---- closed subtasks shown (owner 2026-11-24; web defs.test.ts "placing among closed subtasks") ------------
    // p > o1, d1 (done), o2: the Tasks screen shows all three, so a position under p counts the closed one.

    private fun tree(hide: Boolean = false, hideScheduled: Boolean = false, dated: Boolean = false) = harness(
        tasks = listOf(
            top("p", "a"),
            sub("o1", "p", "a"),
            sub("d1", "p", "b", status = DONE).let { if (dated) allDay(it, "2026-11-16") else it },
            sub("o2", "p", "c"),
            top("x", "b")
        ),
        settings = settings { it.copy(hide_completed_subtasks = hide) },
        hideScheduled = hideScheduled
    )

    @Test
    fun theIndexUnderAParentCountsTheClosedSubtasksShownBeforeOrAfterOne() {
        val h = tree()
        h.run(move, TaskMove("x", INBOX, "p", 1))
        assertEquals(listOf("o1", "x", "d1", "o2"), children(h, "p"))
        val g = tree()
        g.run(move, TaskMove("x", INBOX, "p", 2))
        assertEquals(listOf("o1", "d1", "x", "o2"), children(g, "p"))
        // Hidden ("hide completed subtasks"), the index counts the open children only.
        val k = tree(hide = true)
        k.run(move, TaskMove("x", INBOX, "p", 1))
        assertEquals(listOf("o1", "d1", "x", "o2"), children(k, "p"))
    }

    @Test
    fun aClosedSubtaskMovesAmongItsSiblingsByIndexAndStaysClosed() {
        val h = tree()
        h.run(move, TaskMove("d1", INBOX, "p", 0))
        assertEquals(listOf("d1", "o1", "o2"), children(h, "p"))
        assertEquals(DONE, h.task("d1")!!.status)
    }

    @Test
    fun moveUpAndDownStepOverAClosedSubtaskThatIsShownNotOverAHiddenOne() {
        val h = tree()
        h.run(TaskPlaceCommands.moveUp, TaskRef("o2"))
        assertEquals(listOf("o1", "o2", "d1"), children(h, "p"))
        val g = tree(hide = true)
        g.run(TaskPlaceCommands.moveUp, TaskRef("o2"))
        assertEquals(listOf("o2", "o1", "d1"), children(g, "p"))
        // A closed subtask has no Move up / down of its own (it drags).
        assertFalse(tree().available(TaskPlaceCommands.moveDown, TaskRef("d1")))
    }

    @Test
    fun aScheduledClosedSubtaskCountsUnderHideScheduledItsRowStaysThere() {
        // "Hide scheduled" never hides a closed task, so its row is among the siblings the user sees.
        val h = tree(hideScheduled = true, dated = true)
        h.run(move, TaskMove("x", INBOX, "p", 2))
        assertEquals(listOf("o1", "d1", "x", "o2"), children(h, "p"))
    }

    @Test
    fun theListsTopLevelStillCountsOpenTasksOnly() {
        val h = harness(
            tasks = listOf(top("a", "a"), top("d", "b", status = DONE), top("b", "c"), top("x", "d")),
            settings = settings()
        )
        h.run(move, TaskMove("x", INBOX, null, 1))
        assertEquals(listOf("a", "d", "x", "b"), topIds(h))
    }

    @Test
    fun moveUpAndDownMoveATaskOneOpenSiblingEarlierOrLater() {
        val h = harness(tasks = listOf(top("a", "a"), top("b", "b"), top("c", "c")))
        assertTrue(h.runner.run(TaskPlaceCommands.moveUp, TaskRef("b")))
        assertEquals(listOf("b", "a", "c"), ids(h, INBOX))
        assertTrue(h.runner.run(TaskPlaceCommands.moveDown, TaskRef("a")))
        assertEquals(listOf("b", "c", "a"), ids(h, INBOX))
    }

    @Test
    fun moveUpAndDownAreUnavailableAtEitherEndForADoneTrashedOrMissingTask() {
        val h =
            harness(
                tasks = listOf(
                    top("a", "a"),
                    top("b", "b"),
                    top("d", "c", status = DONE),
                    top("x", "d").copy(deleted_at = Instant.EPOCH)
                )
            )
        assertFalse(h.available(TaskPlaceCommands.moveUp, TaskRef("a")))
        assertTrue(h.available(TaskPlaceCommands.moveDown, TaskRef("a")))
        assertFalse(h.available(TaskPlaceCommands.moveDown, TaskRef("b")))
        assertFalse(h.available(TaskPlaceCommands.moveUp, TaskRef("d")))
        assertFalse(h.available(TaskPlaceCommands.moveUp, TaskRef("x")))
        assertFalse(h.available(TaskPlaceCommands.moveUp, TaskRef("nope")))
    }

    @Test
    fun aSubtaskMovesAmongItsParentsChildrenOnly() {
        val h = harness(tasks = listOf(top("p", "a"), top("q", "b"), sub("x", "p", "a"), sub("y", "p", "b")))
        assertFalse(h.available(TaskPlaceCommands.moveUp, TaskRef("x")))
        h.run(TaskPlaceCommands.moveDown, TaskRef("x"))
        assertEquals(listOf("y", "x"), children(h, "p"))
        assertEquals(listOf("p", "q"), topIds(h))
    }

    @Test
    fun threePressesAreOneUndoStepThatRestoresTheFirstOrder() {
        val h = harness(tasks = listOf(top("a", "a"), top("b", "b"), top("c", "c"), top("d", "d")))
        val r = h.result(TaskPlaceCommands.moveUp, TaskRef("d")) as CommandResult.Data
        assertEquals("order:d", r.coalesce)
        repeat(3) { assertTrue(h.runner.run(TaskPlaceCommands.moveUp, TaskRef("d"))) }
        assertEquals(listOf("d", "a", "b", "c"), ids(h, INBOX))
        assertFalse(h.runner.run(TaskPlaceCommands.moveUp, TaskRef("d")))
        h.runner.undo()
        assertEquals(listOf("a", "b", "c", "d"), ids(h, INBOX))
        assertFalse(h.runner.canUndo.value)
    }

    @Test
    fun aPressThatRebalancesIsItsOwnUndoEntry() {
        val h = harness(tasks = listOf(top("x", "a"), top("y", "a"), top("m", "c"), top("n", "d")))
        h.run(TaskPlaceCommands.moveUp, TaskRef("n"))
        assertEquals(listOf("x", "y", "n", "m"), ids(h, INBOX))
        h.run(TaskPlaceCommands.moveUp, TaskRef("n"))
        assertEquals(listOf("x", "n", "y", "m"), ids(h, INBOX))
        h.runner.undo()
        assertEquals(listOf("x", "y", "n", "m"), ids(h, INBOX))
        h.runner.undo()
        assertEquals(listOf("x", "y", "m", "n"), ids(h, INBOX))
    }

    @Test
    fun moveUpAndDownStepOverAHiddenSiblingToTheNeighbourTheUserSees() {
        fun withHidden() =
            harness(tasks = listOf(top("a", "a"), dated("h", "b"), top("b", "c"), top("c", "d")), hideScheduled = true)
        val h = withHidden()
        h.run(TaskPlaceCommands.moveUp, TaskRef("b"))
        assertEquals(listOf("b", "a", "h", "c"), ids(h, INBOX))
        val g = withHidden()
        g.run(TaskPlaceCommands.moveDown, TaskRef("a"))
        assertEquals(listOf("h", "b", "a", "c"), ids(g, INBOX))
        // The hidden task itself (acted on from the calendar) moves relative to the shown rows.
        val k = withHidden()
        k.run(TaskPlaceCommands.moveDown, TaskRef("h"))
        assertEquals(listOf("a", "b", "h", "c"), ids(k, INBOX))
    }

    @Test
    fun indentMovesATaskUnderThePreviousOpenSiblingAtTheEndOfItsChildren() {
        val h = harness(tasks = listOf(top("a", "a"), sub("a1", "a", "a"), top("d", "b", status = DONE), top("b", "c")))
        h.roundTrip(TaskPlaceCommands.indent, TaskIndent("b"))
        assertEquals("a", h.task("b")!!.parent_task_id)
        assertEquals(listOf("a1", "b"), children(h, "a"))
    }

    @Test
    fun indentReopensADoneChainAboveTheNewParentInTheSameStep() {
        val h = harness(tasks = listOf(top("a", "a", status = DONE), sub("a1", "a", "a"), sub("x", "a", "b")))
        h.roundTrip(TaskPlaceCommands.indent, TaskIndent("x"))
        assertEquals(TODO, h.task("a")!!.status)
    }

    @Test
    fun indentIsUnavailableForTheFirstSiblingAfterOnlyDoneSiblingsAMissingTaskAndDepth10() {
        val h = harness(tasks = listOf(top("d", "a", status = DONE), top("a", "b")))
        assertFalse(h.available(TaskPlaceCommands.indent, TaskIndent("a")))
        assertFalse(h.available(TaskPlaceCommands.indent, TaskIndent("d")))
        assertFalse(h.available(TaskPlaceCommands.indent, TaskIndent("nope")))
        fun chain(n: Int) = listOf(top("d1", "a")) + (2..n).map { sub("d$it", "d${it - 1}", "a") }
        val g = harness(tasks = chain(9) + listOf(sub("x", "d9", "a"), sub("y", "d9", "b")))
        assertFalse(g.available(TaskPlaceCommands.indent, TaskIndent("y")))
        val k = harness(tasks = chain(8) + listOf(sub("x", "d8", "a"), sub("y", "d8", "b")))
        assertTrue(k.available(TaskPlaceCommands.indent, TaskIndent("y")))
    }

    @Test
    fun indentInTheSidebarSkipsAHiddenSiblingElsewhereItNestsUnderAnyOpenOne() {
        val tasks = listOf(top("a", "a"), dated("h", "b"), top("b", "c"))
        val h = harness(tasks = tasks, hideScheduled = true)
        h.run(TaskPlaceCommands.indent, TaskIndent("b", inSidebar = true))
        assertEquals("a", h.task("b")!!.parent_task_id)
        val g = harness(tasks = tasks, hideScheduled = true)
        g.run(TaskPlaceCommands.indent, TaskIndent("b"))
        assertEquals("h", g.task("b")!!.parent_task_id)
    }

    @Test
    fun indentAndOutdentAreUnavailableForABacklogTaskARepeatingOneIndents() {
        val h =
            harness(
                tasks = listOf(
                    top("a", "a"),
                    top("b", "b", status = BACKLOG),
                    sub("c", "a", "a", status = BACKLOG),
                    allDaySeries("r", "FREQ=DAILY", "2026-11-16") {
                        it.copy(list_id = INBOX, sort_key = "c")
                    }
                )
            )
        assertFalse(h.available(TaskPlaceCommands.indent, TaskIndent("b")))
        assertFalse(h.available(TaskPlaceCommands.outdent, TaskRef("c")))
        // A repeating task nests as any task does (ADR 0068, superseding M5b A6).
        assertTrue(h.available(TaskPlaceCommands.indent, TaskIndent("r")))
    }

    @Test
    fun outdentInsertsRightAfterTheParentAmongTheParentsSiblings() {
        val h = harness(tasks = listOf(top("a", "a"), sub("b", "a", "a"), top("z", "b")))
        h.roundTrip(TaskPlaceCommands.outdent, TaskRef("b"))
        assertEquals("", h.task("b")!!.parent_task_id)
        assertEquals(listOf("a", "b", "z"), topIds(h))
    }

    @Test
    fun outdentFromDepth3LandsAmongTheGrandparentsChildren() {
        val h = harness(tasks = listOf(top("a", "a"), sub("b", "a", "a"), sub("c", "a", "b"), sub("g", "b", "a")))
        h.run(TaskPlaceCommands.outdent, TaskRef("g"))
        assertEquals("a", h.task("g")!!.parent_task_id)
        assertEquals(listOf("b", "g", "c"), children(h, "a"))
        assertFalse(h.available(TaskPlaceCommands.outdent, TaskRef("a")), "top level")
        assertFalse(h.available(TaskPlaceCommands.outdent, TaskRef("nope")))
    }

    @Test
    fun pickListAsksForAListThenTheMoveLandsTheTaskTopLevelThereWithItsSubtree() {
        val h =
            harness(
                lists = listOf(list("w")),
                tasks = listOf(top("p", "a"), sub("s", "p", "a"), sub("g", "s", "a"), top("x", "a", "w"))
            )
        assertEquals(RunOutcome.Effect(PickList("s")), h.run(TaskPlaceCommands.pickList, TaskRef("s")))
        assertEquals(RunOutcome.Unavailable, h.run(TaskPlaceCommands.pickList, TaskRef("nope")))
        assertTrue(h.store.calls.isEmpty())
        h.roundTrip(move, TaskMove("s", "w", null, TaskMove.END))
        assertEquals("w" to "", h.task("s")!!.list_id to h.task("s")!!.parent_task_id)
        assertEquals("w", h.task("g")!!.list_id)
        assertEquals(listOf("x", "s"), topIds(h, "w"))
        assertEquals(Op.OP_UPDATE, h.store.calls.first().first().op)
    }
}
