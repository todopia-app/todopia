package com.todopia.model.trash

import com.todopia.model.SCHEDULE_MASK
import com.todopia.model.lst
import com.todopia.model.mutation.paths
import com.todopia.model.reader
import com.todopia.model.schedule.Schedule
import com.todopia.model.tg
import com.todopia.model.tk
import java.time.Instant
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import todopia.sync.v1.EntityKind
import todopia.sync.v1.List as PbList
import todopia.sync.v1.Op
import todopia.sync.v1.ScheduleKind
import todopia.sync.v1.Tag
import todopia.sync.v1.Task
import todopia.sync.v1.TaskStatus

// Port of web/src/lib/model/trash.test.ts (M5a spec §4.3, A19-A23): the trash's batches as the commands see them.
private val T = TaskStatus.TASK_STATUS_TODO
private val DONE = TaskStatus.TASK_STATUS_DONE

private fun Task.gone(at: Long, batch: String) = copy(deleted_at = Instant.ofEpochMilli(at), trash_batch_id = batch)

private fun PbList.gone(at: Long, batch: String) = copy(deleted_at = Instant.ofEpochMilli(at), trash_batch_id = batch)

private fun Tag.gone(at: Long, batch: String) = copy(deleted_at = Instant.ofEpochMilli(at), trash_batch_id = batch)

private fun root(kind: TrashKind, id: String, batch: String) = TrashRoot(kind, id, batch)

/**
 * - batch "bl": list Work (top level) with sublist Sub, tasks w1 (Work), w2 (Sub), w1a (subtask of w1);
 * - batch "bt": the task "old" in Sub, deleted before Work (nested in "bl");
 * - batch "bs": subtask s1 (with its subtask s1a) of the live task p;
 * - batch "bg": tag urgent;
 * - batch "bx": a task whose list is gone from the store (being purged);
 * - batch "b2": two roots (corrupt).
 */
private fun trashReader() = reader(
    tk("w1", T, list = "work").gone(50, "bl"),
    tk("w2", T, list = "sub").gone(50, "bl"),
    tk("w1a", DONE, list = "work", parent = "w1").gone(50, "bl"),
    tk("old", T, list = "sub").copy(title = "Old").gone(40, "bt"),
    tk("p", T, list = "live").copy(title = "Parent"),
    tk("s1", T, list = "live", parent = "p").gone(60, "bs"),
    tk("s1a", T, list = "live", parent = "s1").gone(60, "bs"),
    tk("orphan", T, list = "vanished").gone(30, "bx"),
    tk("r1", T, list = "live").gone(20, "b2"),
    tk("r2", T, list = "live").gone(20, "b2"),
    lists = listOf(
        lst("inbox"),
        lst("work").copy(name = "Work").gone(50, "bl"),
        lst("sub", parent = "work").copy(name = "Sub").gone(50, "bl"),
        lst("live").copy(name = "Live")
    ),
    tags = listOf(tg("urgent", "urgent").gone(70, "bg"))
)

class BatchInfoTest {
    private val e = trashReader()

    @Test
    fun aListBatchItsRootIsTheListWhoseParentIsNotInTheBatchATopLevelListsContainerIsLive() {
        val info = batchInfo(e, "bl")
        assertEquals(root(TrashKind.LIST, "work", "bl"), info.root)
        assertEquals(Container.LIVE, info.container)
        assertEquals(50, info.deletedAt)
        assertEquals(listOf("sub", "work"), info.rows.lists.map { it.id }.sorted())
        assertEquals(listOf("w1", "w1a", "w2"), info.rows.tasks.map { it.id }.sorted())
    }

    @Test
    fun aSubtaskRootsContainerIsItsParentTask() {
        val info = batchInfo(e, "bs")
        assertEquals(root(TrashKind.TASK, "s1", "bs"), info.root)
        assertEquals(Container.LIVE, info.container)
    }

    @Test
    fun aTagIsAlwaysARootItsContainerLive() {
        val info = batchInfo(e, "bg")
        assertEquals(root(TrashKind.TAG, "urgent", "bg"), info.root)
        assertEquals(Container.LIVE, info.container)
        assertEquals(70, info.deletedAt)
    }

    @Test
    fun nestedAContainerInTheTrashIsTrashedWithItsId() {
        val info = batchInfo(e, "bt")
        assertEquals(root(TrashKind.TASK, "old", "bt"), info.root)
        assertEquals(Container.TRASHED, info.container)
        assertEquals("sub", info.containerId)
    }

    @Test
    fun aContainerMissingFromTheStoreIsMissing() {
        val info = batchInfo(e, "bx")
        assertEquals(root(TrashKind.TASK, "orphan", "bx"), info.root)
        assertEquals(Container.MISSING, info.container)
    }

    @Test
    fun twoRootsOrAnUnknownBatchNoRoot() {
        assertNull(batchInfo(e, "b2").root)
        assertNull(batchInfo(e, "nope").root)
    }

    @Test
    fun aNestedSublistRootUnderALiveParentListAndUnderATrashedOne() {
        val g =
            reader(lists = listOf(lst("a"), lst("b", parent = "a").gone(5, "x"), lst("c", parent = "b").gone(4, "y")))
        assertEquals(
            root(TrashKind.LIST, "b", "x") to Container.LIVE,
            batchInfo(g, "x").let {
                it.root to it.container
            }
        )
        val y = batchInfo(g, "y")
        assertEquals(root(TrashKind.LIST, "c", "y"), y.root)
        assertEquals(Container.TRASHED, y.container)
        assertEquals("b", y.containerId)
    }
}

class TopRootsTest {
    private val e = trashReader()

    @Test
    fun topRootsTheRootOfEveryBatchWhoseContainerIsLiveNewestDeletionFirst() {
        assertEquals(
            listOf(
                root(TrashKind.TAG, "urgent", "bg"),
                root(TrashKind.TASK, "s1", "bs"),
                root(TrashKind.LIST, "work", "bl")
            ),
            topRoots(e)
        )
        assertEquals(emptyList(), topRoots(reader()))
    }

    @Test
    fun hasNestedWhetherAnotherBatchsContainerIsARowOfThisBatch() {
        assertEquals(true, hasNested(e, "bl"))
        assertEquals(false, hasNested(e, "bt"))
        assertEquals(false, hasNested(e, "bs"))
    }

    @Test
    fun rootNameIsTheRowsNameEmptyWhenEmpty() {
        assertEquals("Work", rootName(e, root(TrashKind.LIST, "work", "bl")))
        assertEquals("Old", rootName(e, root(TrashKind.TASK, "old", "bt")))
        assertEquals("", rootName(e, root(TrashKind.TASK, "s1", "bs")))
        assertEquals("urgent", rootName(e, root(TrashKind.TAG, "urgent", "bg")))
    }

    @Test
    fun isBatchRoot() {
        assertEquals(true, isBatchRoot(e, root(TrashKind.LIST, "work", "bl")))
        assertEquals(false, isBatchRoot(e, root(TrashKind.LIST, "sub", "bl")))
        assertEquals(false, isBatchRoot(e, root(TrashKind.TASK, "r1", "b2")))
    }
}

class RestoreStepTest {
    @Test
    fun oneBatchRestoreOfTheRoot() {
        val e = trashReader()
        for ((r, entity) in listOf(
            root(TrashKind.LIST, "work", "bl") to EntityKind.ENTITY_KIND_LIST,
            root(TrashKind.TASK, "s1", "bs") to EntityKind.ENTITY_KIND_TASK,
            root(TrashKind.TAG, "urgent", "bg") to EntityKind.ENTITY_KIND_TAG
        )) {
            val step = assertNotNull(restoreStep(e, r))
            assertEquals(1, step.size)
            val m = step[0]
            assertEquals(
                listOf(Op.OP_RESTORE, entity, r.id, r.batch, ""),
                listOf(m.op, m.entity, m.id, m.trash_batch_id, m.client_mut_id)
            )
        }
    }

    @Test
    fun nullForANonRootANestedRootAMissingContainerAWrongBatchOrKind() {
        val e = trashReader()
        assertNull(restoreStep(e, root(TrashKind.LIST, "sub", "bl")))
        assertNull(restoreStep(e, root(TrashKind.TASK, "old", "bt")))
        assertNull(restoreStep(e, root(TrashKind.TASK, "orphan", "bx")))
        assertNull(restoreStep(e, root(TrashKind.TASK, "s1", "bl")))
        assertNull(restoreStep(e, root(TrashKind.LIST, "s1", "bs")))
        assertNull(restoreStep(e, root(TrashKind.TASK, "r1", "b2")))
    }

    @Test
    fun anOpenTaskUnderADoneParentReopensTheParentChainInTheSameStep() {
        val e = reader(
            tk("gp", DONE),
            tk("p", DONE, parent = "gp"),
            tk("c", T, parent = "p").gone(5, "b"),
            tk("d", DONE, parent = "p").gone(6, "bd")
        )
        assertEquals(
            listOf(Op.OP_RESTORE to "c", Op.OP_UPDATE to "p", Op.OP_UPDATE to "gp"),
            restoreStep(e, root(TrashKind.TASK, "c", "b"))!!.map { it.op to it.id }
        )
        // A done task restored under a done parent is consistent: nothing reopens.
        assertEquals(listOf(Op.OP_RESTORE), restoreStep(e, root(TrashKind.TASK, "d", "bd"))!!.map { it.op })
    }

    @Test
    fun aWontDoTaskRestoredReopensNothingAboveItAnOpenOneUnderAWontDoParentReopensIt() {
        val w = TaskStatus.TASK_STATUS_WONT_DO
        val e = reader(
            tk("gp", DONE),
            tk("p", w, parent = "gp"),
            tk("w", w, parent = "p").gone(5, "bw"),
            tk("c", T, parent = "p").gone(6, "bc")
        )
        assertEquals(listOf(Op.OP_RESTORE), restoreStep(e, root(TrashKind.TASK, "w", "bw"))!!.map { it.op })
        assertEquals(
            listOf(Op.OP_RESTORE to "c", Op.OP_UPDATE to "p", Op.OP_UPDATE to "gp"),
            restoreStep(e, root(TrashKind.TASK, "c", "bc"))!!.map { it.op to it.id }
        )
    }

    @Test
    fun anOpenTaskRestoredUnderABacklogParentBecomesBacklogWithItsOpenBatchRowsSchedulesCleared() {
        val b = TaskStatus.TASK_STATUS_BACKLOG
        val e = reader(
            tk("bp", b),
            tk("c", T, parent = "bp", schedule = Schedule.AllDay("2026-11-16", "2026-11-16")).gone(5, "b"),
            tk("c1", T, parent = "c").gone(5, "b"),
            tk("c2", DONE, parent = "c").gone(5, "b"),
            tk("c3", b, parent = "c").gone(5, "b"),
            tk("dp", DONE, parent = "bp"),
            tk("e", T, parent = "dp").gone(7, "be")
        )
        val step = assertNotNull(restoreStep(e, root(TrashKind.TASK, "c", "b")))
        assertEquals(
            listOf(Op.OP_RESTORE to "c", Op.OP_UPDATE to "c", Op.OP_UPDATE to "c1"),
            step.map {
                it.op to it.id
            }
        )
        assertEquals(listOf("status") + SCHEDULE_MASK, step[1].paths)
        assertEquals(b, step[1].task?.status)
        assertEquals(ScheduleKind.SCHEDULE_KIND_NONE, step[1].task?.schedule_kind)
        assertEquals(listOf("status"), step[2].paths)
        // The done parent reopens as backlog (its parent is backlog), so its restored child is backlog.
        val under = assertNotNull(restoreStep(e, root(TrashKind.TASK, "e", "be")))
        assertEquals(
            listOf(Triple(Op.OP_RESTORE, "e", null), Triple(Op.OP_UPDATE, "dp", b), Triple(Op.OP_UPDATE, "e", b)),
            under.map { Triple(it.op, it.id, if (it.op == Op.OP_UPDATE) it.task!!.status else null) }
        )
    }

    @Test
    fun aNoteRestoredUnderADoneParentReopensNothingAToDoRestoredThereStillReopensTheChain() {
        val e = reader(
            tk("gp", DONE),
            tk("p", DONE, parent = "gp"),
            tk("n", TaskStatus.TASK_STATUS_NOTE, parent = "p").gone(5, "bn"),
            tk("n1", T, parent = "n").gone(5, "bn"),
            tk("c", T, parent = "p").gone(6, "bc")
        )
        assertEquals(
            listOf(Op.OP_RESTORE to "n"),
            restoreStep(e, root(TrashKind.TASK, "n", "bn"))!!.map {
                it.op to
                    it.id
            }
        )
        assertEquals(
            listOf(Op.OP_RESTORE to "c", Op.OP_UPDATE to "p", Op.OP_UPDATE to "gp"),
            restoreStep(e, root(TrashKind.TASK, "c", "bc"))!!.map { it.op to it.id }
        )
    }

    @Test
    fun theSweepIntoTheBacklogSkipsANoteTheRootAndABatchRowStayNotes() {
        val b = TaskStatus.TASK_STATUS_BACKLOG
        val note = TaskStatus.TASK_STATUS_NOTE
        val e = reader(
            tk("bp", b),
            tk("c", T, parent = "bp").gone(5, "b"),
            tk("cn", note, parent = "c").gone(5, "b"),
            tk("c1", T, parent = "c").gone(5, "b"),
            tk("n", note, parent = "bp").gone(6, "bn"),
            tk("n1", T, parent = "n").gone(6, "bn")
        )
        assertEquals(
            listOf(Op.OP_RESTORE to "c", Op.OP_UPDATE to "c", Op.OP_UPDATE to "c1"),
            restoreStep(e, root(TrashKind.TASK, "c", "b"))!!.map { it.op to it.id }
        )
        // A note root under a backlog parent: restored as a note; its open batch rows still join the backlog.
        assertEquals(
            listOf(Op.OP_RESTORE to "n", Op.OP_UPDATE to "n1"),
            restoreStep(e, root(TrashKind.TASK, "n", "bn"))!!.map { it.op to it.id }
        )
    }
}

class PurgeBatchTest {
    @Test
    fun onePurgeOfTheRootCarryingTheBatch() {
        val m = purgeBatch(root(TrashKind.LIST, "work", "bl"))
        assertEquals(
            listOf(Op.OP_PURGE, EntityKind.ENTITY_KIND_LIST, "work", "bl", ""),
            listOf(m.op, m.entity, m.id, m.trash_batch_id, m.client_mut_id)
        )
        assertEquals(EntityKind.ENTITY_KIND_TASK, purgeBatch(root(TrashKind.TASK, "t", "b")).entity)
        assertEquals(EntityKind.ENTITY_KIND_TAG, purgeBatch(root(TrashKind.TAG, "g", "b")).entity)
    }
}
