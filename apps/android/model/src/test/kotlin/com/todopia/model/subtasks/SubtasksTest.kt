package com.todopia.model.subtasks

import com.todopia.model.SCHEDULE_MASK
import com.todopia.model.backlog
import com.todopia.model.done
import com.todopia.model.mutation.paths
import com.todopia.model.note
import com.todopia.model.reader
import com.todopia.model.schedule.Schedule
import com.todopia.model.summary
import com.todopia.model.tk
import com.todopia.model.todo
import com.todopia.model.wontDo
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNotNull
import kotlin.test.assertTrue
import todopia.sync.v1.EntityKind
import todopia.sync.v1.Mutation
import todopia.sync.v1.Op
import todopia.sync.v1.ScheduleKind
import todopia.sync.v1.TaskStatus

// Port of web/src/lib/model/subtasks.test.ts (treeOrder and the open / done children readers belong to the sidebar's
// package, not here)
private val TODO = TaskStatus.TASK_STATUS_TODO
private val DONE = TaskStatus.TASK_STATUS_DONE
private val WONT = TaskStatus.TASK_STATUS_WONT_DO
private val BACKLOG = TaskStatus.TASK_STATUS_BACKLOG
private val allDay = Schedule.AllDay("2026-11-16", "2026-11-16")

/** (id, status) of every UPDATE of status alone. */
private fun statuses(ms: List<Mutation>) = ms.map {
    assertEquals(Op.OP_UPDATE, it.op)
    assertEquals(EntityKind.ENTITY_KIND_TASK, it.entity)
    assertEquals(listOf("status"), it.paths)
    it.id to it.task!!.status
}

class CloseTreeTest {
    private val e = reader(
        todo("p"),
        todo("a", parent = "p", key = "a"),
        todo("a1", parent = "a", key = "a"),
        todo("a1x", parent = "a1", key = "a"),
        done("b", parent = "p", key = "b"),
        todo("b1", parent = "b", key = "a"),
        tk("c", parent = "p", key = "c", deleted = true),
        todo("c1", parent = "c", key = "a"),
        todo("other")
    )

    @Test
    fun completesTheTaskAndEveryOpenLiveDescendantAtAnyDepthOneMutationEach() {
        assertEquals(
            listOf("p" to DONE, "a" to DONE, "a1" to DONE, "a1x" to DONE, "b1" to DONE),
            statuses(closeTree(e, e.tasks.getValue("p"), DONE))
        )
    }

    @Test
    fun skipsDoneAndTrashedDescendantsAndWhatHangsUnderATrashedOne() {
        val ids = closeTree(e, e.tasks.getValue("p"), DONE).map { it.id }
        for (id in listOf("b", "c", "c1", "other")) assertFalse(id in ids)
    }

    @Test
    fun aLeafIsJustItsOwnMutation() {
        assertEquals(listOf("other" to DONE), statuses(closeTree(e, e.tasks.getValue("other"), DONE)))
    }

    @Test
    fun skipsANoteSubtaskItsOwnOpenSubtasksComplete() {
        val n = reader(todo("p"), note("note", parent = "p", key = "a"), todo("t", parent = "p", key = "b"))
        assertEquals(listOf("p" to DONE, "t" to DONE), statuses(closeTree(n, n.tasks.getValue("p"), DONE)))
        val deep = reader(todo("p"), note("note", parent = "p"), todo("u", parent = "note"))
        assertEquals(listOf("p" to DONE, "u" to DONE), statuses(closeTree(deep, deep.tasks.getValue("p"), DONE)))
    }

    private val wontTree = reader(
        todo("p"),
        todo("todo", parent = "p", key = "a"),
        backlog("back", parent = "p", key = "b"),
        done("done", parent = "p", key = "c"),
        todo("grand", parent = "done", key = "a"),
        wontDo("wont", parent = "p", key = "d"),
        note("note", parent = "p", key = "e")
    )

    @Test
    fun wontDoClosesTheOpenDescendantsDoneWontDoAndNoteOnesStay() {
        assertEquals(
            listOf("p" to WONT, "todo" to WONT, "back" to WONT, "grand" to WONT),
            statuses(closeTree(wontTree, wontTree.tasks.getValue("p"), WONT))
        )
    }

    @Test
    fun doneOnAParentWithAWontDoChildLeavesTheChildWontDo() {
        val ms = statuses(closeTree(wontTree, wontTree.tasks.getValue("p"), DONE))
        assertEquals(listOf("p" to DONE, "todo" to DONE, "back" to DONE, "grand" to DONE), ms)
        assertFalse("wont" in ms.map { it.first })
    }
}

class ReopenChainTest {
    @Test
    fun aWontDoChainReopensEachToOpenStatusUnderItsParent() {
        val e = reader(done("g"), wontDo("p", parent = "g"), todo("t", parent = "p"))
        assertEquals(listOf("t" to TODO, "p" to TODO, "g" to TODO), statuses(reopenChain(e, e.tasks.getValue("t"))))
        assertEquals(TODO, reopenUnder(e, "p").status)
        val b = reader(backlog("bg"), wontDo("p", parent = "bg"), todo("t", parent = "p"))
        assertEquals(listOf("t" to BACKLOG, "p" to BACKLOG), statuses(reopenChain(b, b.tasks.getValue("t"))))
    }

    private val e = reader(
        done("root"),
        done("mid", parent = "root"),
        done("leaf", parent = "mid"),
        todo("openParent"),
        done("child", parent = "openParent"),
        tk("gone", TaskStatus.TASK_STATUS_DONE, deleted = true),
        done("underGone", parent = "gone")
    )

    @Test
    fun reopensTheTaskAndItsDoneAncestorsNearestFirst() {
        assertEquals(
            listOf("leaf" to TODO, "mid" to TODO, "root" to TODO),
            statuses(reopenChain(e, e.tasks.getValue("leaf")))
        )
    }

    @Test
    fun leavesOpenAncestorsAloneAndNeverWritesATrashedAncestor() {
        assertEquals(listOf("child" to TODO), statuses(reopenChain(e, e.tasks.getValue("child"))))
        assertEquals(listOf("underGone"), reopenChain(e, e.tasks.getValue("underGone")).map { it.id })
    }

    @Test
    fun reopenUnderADoneParentAndItsDoneAncestorsBecomeTodo() {
        assertEquals(listOf("mid" to TODO, "root" to TODO), statuses(reopenUnder(e, "mid").mutations))
    }

    @Test
    fun reopenUnderAnOpenOrMissingParentOrNoneGivesNothing() {
        assertEquals(emptyList(), reopenUnder(e, "openParent").mutations)
        assertEquals(emptyList(), reopenUnder(e, "nope").mutations)
        assertEquals(emptyList(), reopenUnder(e, null).mutations)
    }

    private val b = reader(
        backlog("bp"),
        backlog("a", parent = "bp", key = "a"),
        todo("b", parent = "bp", key = "b"),
        done("c", parent = "bp", key = "c"),
        done("doneUnderBacklog", parent = "bp", key = "e"),
        done("deep", parent = "doneUnderBacklog"),
        done("leaf", parent = "deep"),
        todo("tp"),
        done("dmid", parent = "tp"),
        done("dleaf", parent = "dmid"),
        done("droot"),
        backlog("bUnderDone", parent = "droot"),
        done("x", parent = "bUnderDone")
    )

    @Test
    fun reopenChainUnderABacklogParentReopensTheTaskAsBacklog() {
        assertEquals(listOf("c" to BACKLOG), statuses(reopenChain(b, b.tasks.getValue("c"))))
        // The walk goes on past the open parent: the done root above it reopens (as to-do).
        assertEquals(listOf("x" to BACKLOG, "droot" to TODO), statuses(reopenChain(b, b.tasks.getValue("x"))))
    }

    @Test
    fun aDoneChainUnderABacklogAncestorReopensAsBacklogNearestFirst() {
        assertEquals(
            listOf("leaf" to BACKLOG, "deep" to BACKLOG, "doneUnderBacklog" to BACKLOG),
            statuses(reopenChain(b, b.tasks.getValue("leaf")))
        )
        assertEquals(
            listOf("deep" to BACKLOG, "doneUnderBacklog" to BACKLOG),
            statuses(reopenUnder(b, "deep").mutations)
        )
    }

    @Test
    fun aDoneChainUnderATodoAncestorOrWithNoOpenAncestorReopensAsTodo() {
        assertEquals(listOf("dleaf" to TODO, "dmid" to TODO), statuses(reopenChain(b, b.tasks.getValue("dleaf"))))
        assertEquals(listOf("droot" to TODO), statuses(reopenUnder(b, "droot").mutations))
    }

    @Test
    fun reopenUnderTheChainsReopenAndTheStatusAnOpenChildTakes() {
        assertEquals(BACKLOG, reopenUnder(b, "doneUnderBacklog").status)
        assertEquals(BACKLOG, reopenUnder(b, "bp").status)
        assertEquals(emptyList(), reopenUnder(b, "bp").mutations)
        assertEquals(TODO, reopenUnder(b, "dmid").status)
        assertEquals(TODO, reopenUnder(b, "tp").status)
        assertEquals(TODO, reopenUnder(b, null).status)
        assertEquals(TODO, reopenUnder(b, "nope").status)
    }

    @Test
    fun reopenChainWithBacklogTheTaskAndTheChainItReopensBecomeBacklog() {
        assertEquals(
            listOf("dleaf" to BACKLOG, "dmid" to BACKLOG),
            statuses(reopenChain(b, b.tasks.getValue("dleaf"), backlog = true))
        )
        assertEquals(listOf("droot" to BACKLOG), statuses(reopenChain(b, b.tasks.getValue("droot"), backlog = true)))
        assertEquals(
            listOf("x" to BACKLOG, "droot" to TODO),
            statuses(reopenChain(b, b.tasks.getValue("x"), backlog = true))
        )
    }

    @Test
    fun reopenUnderTaskANoteReopensNothingAndTakesTheParentsStatus() {
        val n = reader(done("p"), note("n", parent = "p"), backlog("bp"), note("m", parent = "bp"))
        val a = reopenUnderTask(n, n.tasks.getValue("n"), "p")
        assertEquals(emptyList(), a.mutations)
        assertEquals(TODO, a.status)
        assertEquals(BACKLOG, reopenUnderTask(n, n.tasks.getValue("m"), "bp").status)
        assertEquals(listOf("p" to TODO), statuses(reopenUnderTask(n, todo("z"), "p").mutations))
    }
}

class ReopenIntoBacklogTest {
    private val e = reader(
        backlog("bp"),
        done("dated", parent = "bp", schedule = allDay),
        done("datedLeaf", parent = "dated", schedule = allDay)
    )

    @Test
    fun aScheduledTaskReopenedAsBacklogMasksTheStatusAndTheSixScheduleFieldsCleared() {
        val (leaf, parent) = reopenChain(e, e.tasks.getValue("datedLeaf"))
        for (m in listOf(leaf, parent)) {
            assertEquals(listOf("status") + SCHEDULE_MASK, m.paths)
            assertEquals(BACKLOG, m.task?.status)
            assertEquals(ScheduleKind.SCHEDULE_KIND_NONE, m.task?.schedule_kind)
            assertEquals("", m.task?.start_date)
        }
        assertEquals(listOf("datedLeaf", "dated"), listOf(leaf.id, parent.id))
    }

    @Test
    fun aScheduledTaskReopenedAsTodoKeepsItsSchedule() {
        val g = reader(done("d", schedule = allDay))
        assertEquals(listOf("d" to TODO), statuses(reopenChain(g, g.tasks.getValue("d"))))
    }

    @Test
    fun theBacklogRunStopsAtTheFirstDatedAncestorWhichKeepsItsDay() {
        val g = reader(
            done("top"),
            done("datedMid", parent = "top", schedule = allDay),
            done("plain", parent = "datedMid"),
            done("s", parent = "plain")
        )
        val out = reopenChain(g, g.tasks.getValue("s"), backlog = true)
        assertEquals(
            listOf("s" to BACKLOG, "plain" to BACKLOG, "datedMid" to TODO, "top" to TODO),
            out.map { it.id to it.task!!.status }
        )
        assertEquals(listOf("status"), out[2].paths)
    }

    @Test
    fun anUndatedTaskUnderAnOpenTodoParentReopensAsTodo() {
        val g = reader(todo("p"), done("s", parent = "p"))
        assertEquals(listOf("s" to TODO), statuses(reopenChain(g, g.tasks.getValue("s"), backlog = true)))
    }

    @Test
    fun anUndatedTaskUnderADatedDoneParentTheParentReopensAsTodoWithItsDate() {
        val g = reader(done("p", schedule = allDay), done("s", parent = "p"))
        assertEquals(listOf("s" to TODO, "p" to TODO), statuses(reopenChain(g, g.tasks.getValue("s"), backlog = true)))
    }
}

class SubtreeListMovesTest {
    private val e = reader(
        todo("p", list = "l2"),
        todo("a", parent = "p", list = "l1", key = "a"),
        todo("a1", parent = "a", list = "l1", key = "a"),
        done("a2", parent = "a", list = "l1", key = "b"),
        todo("b", parent = "p", list = "l2", key = "b"),
        todo("b1", parent = "b", list = "l1", key = "a"),
        tk("c", parent = "p", list = "l1", key = "c", deleted = true),
        todo("c1", parent = "c", list = "l1", key = "a"),
        todo("leaf", list = "l1")
    )

    @Test
    fun emitsOneListIdOnlyUpdatePerLiveDescendantNotInTheListParentsFirstAtEveryLevel() {
        val ms = subtreeListMoves(e, "p", "l2")
        assertEquals(listOf("a", "a1", "a2", "b1"), ms.map { it.id })
        for (m in ms) {
            assertEquals(Op.OP_UPDATE, m.op)
            assertEquals(EntityKind.ENTITY_KIND_TASK, m.entity)
            assertEquals(listOf("list_id"), m.paths)
            assertEquals("l2", m.task?.list_id)
        }
    }

    @Test
    fun skipsTrashedDescendantsAndALeafHasNothingToMove() {
        val ids = subtreeListMoves(e, "p", "l2").map { it.id }
        for (id in listOf("b", "c", "c1")) assertFalse(id in ids)
        assertEquals(emptyList(), subtreeListMoves(e, "leaf", "l2"))
        assertEquals(listOf("b"), subtreeListMoves(e, "p", "l1").map { it.id })
    }
}

class TopmostTest {
    private val e = reader(
        todo("p", key = "a"),
        todo("c", parent = "p", key = "a"),
        todo("g", parent = "c", key = "a"),
        todo("q", key = "b"),
        todo("r", key = "c")
    )

    @Test
    fun dropsAChildAndAGrandchildOfASelectedTaskKeepsSiblingsAndTheInputOrder() {
        assertEquals(listOf("q", "p", "r"), topmost(e, listOf("g", "q", "p", "c", "r")))
    }

    @Test
    fun keepsAChildWhoseParentIsNotInTheSetAndAnIdOnce() {
        assertEquals(listOf("c"), topmost(e, listOf("g", "c", "g")))
        assertEquals(listOf("g", "q"), topmost(e, listOf("g", "q")))
    }

    @Test
    fun keepsAnIdThatIsNotInTheStore() {
        assertEquals(listOf("zz", "p"), topmost(e, listOf("zz", "p")))
    }

    @Test
    fun withCoversOnlyThoseIdsSubtreesAreLeftOut() {
        assertEquals(listOf("p", "c", "q"), topmost(e, listOf("p", "c", "g", "q"), setOf("c")))
        assertEquals(listOf("p", "g"), topmost(e, listOf("p", "g"), emptySet()))
    }

    @Test
    fun endsOnAParentCycle() {
        val cyc = reader(todo("x", parent = "y"), todo("y", parent = "x"))
        assertNotNull(topmost(cyc, listOf("x", "y")))
        assertTrue(true)
    }
}
