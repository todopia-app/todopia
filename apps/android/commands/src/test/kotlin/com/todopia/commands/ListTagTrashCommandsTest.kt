// Port of the "list commands", "tag commands" and "trash commands (A21-A23, ADR 0016)" cases of
// web/src/lib/commands/defs/defs.test.ts.
package com.todopia.appmands

import com.todopia.model.list.Hue
import com.todopia.model.mutation.paths
import com.todopia.model.tasktag.linkId
import com.todopia.model.trash.TrashKind
import com.todopia.model.trash.TrashRoot
import java.time.Instant
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue
import todopia.sync.v1.EntityKind
import todopia.sync.v1.ListKind
import todopia.sync.v1.Op
import todopia.sync.v1.TaskTag

private fun ts(ms: Long) = Instant.ofEpochMilli(ms)

/** A custom list under [parent] ("" = top level) with an explicit key. */
private fun cl(id: String, key: String, parent: String = "", color: String = "blue") =
    list(id) { it.copy(sort_key = key, parent_id = parent, color = color, created_at = ts(1)) }

private fun liveIds(h: Harness, parent: String = "") = h.store.reader().listsIn(parent).filter {
    it.deleted_at == null && it.kind != ListKind.LIST_KIND_INBOX
}.map { it.id }

class ListCommandsTest {
    @Test
    fun createAppendsAfterTheParentsWholeIndexAndTakesTheNextHue() {
        val h =
            harness(
                lists = listOf(
                    cl("a", "b", color = "green"),
                    cl("gone", "c").copy(deleted_at = ts(2), created_at = ts(0))
                )
            )
        val sent = h.roundTrip(ListCommands.create, ListCreate("  Work "))
        val l = h.store.lists.getValue(sent.single().id)
        assertEquals("Work", l.name)
        assertTrue(l.sort_key > "c", "after the trashed last row too")
        assertEquals(Hue.RED.id, l.color, "the hue after the newest list's (green)")
        assertEquals(listOf("name", "parent_id", "color", "emoji", "sort_key", "kind"), sent.single().paths)
    }

    @Test
    fun createUnderAParentAppendsToThatParentsLists() {
        val h = harness(lists = listOf(cl("p", "a"), cl("c", "a", "p")))
        h.run(ListCommands.create, ListCreate("New", "p"))
        assertEquals(listOf("c", h.store.calls.last()[0].id), liveIds(h, "p"))
    }

    @Test
    fun createIsUnavailableForAnEmptyOrOverLongNameAndADepth10OrInboxParent() {
        val chain = (1..10).map { cl("d$it", "a", if (it == 1) "" else "d${it - 1}") }
        val h = harness(lists = chain)
        assertFalse(h.available(ListCommands.create, ListCreate(" ")))
        assertFalse(h.available(ListCommands.create, ListCreate("x".repeat(201))))
        assertTrue(h.available(ListCommands.create, ListCreate("x".repeat(200))))
        assertFalse(h.available(ListCommands.create, ListCreate("x", "d10")))
        assertTrue(h.available(ListCommands.create, ListCreate("x", "d9")))
        assertFalse(h.available(ListCommands.create, ListCreate("x", INBOX)))
    }

    @Test
    fun renameWritesTheCleanedNameBlankSameOverLongAndInboxAreUnavailable() {
        val h = harness(lists = listOf(cl("w", "a").copy(name = "Work")))
        for (name in listOf(
            " ",
            "Work",
            " Work ",
            "x".repeat(201)
        )) {
            assertFalse(h.available(ListCommands.rename, ListRename("w", name)), name)
        }
        assertFalse(h.available(ListCommands.rename, ListRename(INBOX, "Mail")))
        val sent = h.roundTrip(ListCommands.rename, ListRename("w", " Job "))
        assertEquals(listOf("name"), sent.single().paths)
        assertEquals("Job", h.store.lists.getValue("w").name)
    }

    @Test
    fun setColorIsAllowedOnTheInboxAndTheCurrentHueIsAvailableButDoesNothing() {
        val h = harness(lists = listOf(cl("w", "a")))
        assertTrue(h.available(ListCommands.setColor, ListColor("w", Hue.BLUE)))
        assertEquals(RunOutcome.Unavailable, h.run(ListCommands.setColor, ListColor("w", Hue.BLUE)))
        h.roundTrip(ListCommands.setColor, ListColor(INBOX, Hue.PINK))
        assertEquals("pink", h.store.lists.getValue(INBOX).color)
    }

    @Test
    fun moveReordersAtTheTopLevelAndReparentsAnIndexPastTheEndAppends() {
        val h = harness(lists = listOf(cl("a", "a"), cl("b", "b"), cl("c", "c")))
        val sent = h.roundTrip(ListCommands.move, ListMove("c", null, 0))
        assertEquals(listOf("sort_key"), sent.single().paths)
        assertEquals(listOf("c", "a", "b"), liveIds(h))
        assertEquals(RunOutcome.Unavailable, h.run(ListCommands.move, ListMove("c", null, 0)), "already there")
        val under = h.roundTrip(ListCommands.move, ListMove("b", "a", Int.MAX_VALUE))
        assertEquals(listOf("parent_id", "sort_key"), under.single().paths)
        assertEquals(listOf("b"), liveIds(h, "a"))
    }

    @Test
    fun moveIsUnavailableForTheInboxACycleADepthOverflowANegativeIndexOrATrashedList() {
        val chain = (1..10).map { cl("d$it", "a", if (it == 1) "" else "d${it - 1}") }
        val h = harness(lists = chain + listOf(cl("x", "b"), cl("gone", "c").copy(deleted_at = ts(2))))
        assertFalse(h.available(ListCommands.move, ListMove(INBOX, null, 0)))
        assertFalse(h.available(ListCommands.move, ListMove("d1", "d5", 0)))
        assertFalse(h.available(ListCommands.move, ListMove("x", "d10", 0)))
        assertFalse(h.available(ListCommands.move, ListMove("x", null, -1)))
        assertFalse(h.available(ListCommands.move, ListMove("gone", null, 0)))
        assertTrue(h.available(ListCommands.move, ListMove("x", "d9", 0)))
    }

    @Test
    fun aMoveThatRebalancesWritesTheItemAndTheChangedSiblingsInOneStep() {
        val h = harness(lists = listOf(cl("a", "a"), cl("b", "a"), cl("m", "c")))
        val sent = h.roundTrip(ListCommands.move, ListMove("m", null, 1))
        assertTrue(sent.size > 1)
        assertEquals(listOf("a", "m", "b"), liveIds(h))
    }

    @Test
    fun deleteOfAListWithContentAsksWithTheCountsThenListTrashIsOneDeleteUndoneByOneRestore() {
        val h =
            harness(
                lists = listOf(cl("w", "a"), cl("s", "a", "w")),
                tasks = listOf(top("t", "a", "w"), top("u", "a", "s"))
            )
        assertEquals(RunOutcome.Effect(ConfirmListDelete("w", 1, 2)), h.run(ListCommands.delete, ListRef("w")))
        assertTrue(h.store.calls.isEmpty())
        assertEquals(RunOutcome.Ran(ListDeleted), h.run(ListCommands.trash, ListRef("w")))
        val m = h.store.calls.single().single()
        assertEquals(Op.OP_DELETE to EntityKind.ENTITY_KIND_LIST, m.op to m.entity)
        h.runner.undo()
        val back = h.store.calls.last().single()
        assertEquals(Op.OP_RESTORE to m.trash_batch_id, back.op to back.trash_batch_id)
        assertNull(h.store.lists.getValue("w").deleted_at)
    }

    @Test
    fun deleteOfAnEmptyListDeletesAtOnceAndTheInboxCannotBeDeleted() {
        val h = harness(lists = listOf(cl("w", "a")))
        assertEquals(RunOutcome.Ran(ListDeleted), h.run(ListCommands.delete, ListRef("w")))
        assertNotNull(h.store.lists.getValue("w").deleted_at)
        assertFalse(h.available(ListCommands.delete, ListRef(INBOX)))
        assertFalse(h.available(ListCommands.trash, ListRef(INBOX)))
        assertFalse(h.available(ListCommands.delete, ListRef("w")), "already trashed")
    }
}

class TagCommandsTest {
    private val t1 = uid(1)
    private val g1 = uid(11)
    private val g2 = uid(12)

    private fun link(task: String, tag: String) =
        TaskTag(id = linkId(task, tag, com.todopia.core.Ids::uuidv5), task_id = task, tag_id = tag)

    private fun tagIds(h: Harness, task: String = t1) = h.store.links.values.filter {
        it.task_id == task
    }.map { it.tag_id }.sorted()

    @Test
    fun addTagByNameReusesALiveTagCaseInsensitively() {
        val h = harness(tasks = listOf(top(t1, "a")), tags = listOf(tag(g1, "Work")))
        val sent = h.roundTrip(TagCommands.addTag, TaskAddTag.ByName(t1, "work"))
        assertEquals(listOf(EntityKind.ENTITY_KIND_TASK_TAG), sent.map { it.entity })
        assertEquals(listOf(g1), tagIds(h))
        assertEquals(1, h.store.tags.size)
    }

    @Test
    fun addTagWithANewNameCreatesTheTagAndTheLinkInOneStep() {
        val h =
            harness(
                tasks = listOf(top(t1, "a")),
                tags = listOf(
                    tag(g1, "work") {
                        it.copy(color = "green", created_at = ts(1))
                    }
                )
            )
        val sent = h.roundTrip(TagCommands.addTag, TaskAddTag.ByName(t1, "home"))
        assertEquals(
            listOf(Op.OP_CREATE to EntityKind.ENTITY_KIND_TAG, Op.OP_CREATE to EntityKind.ENTITY_KIND_TASK_TAG),
            sent.map {
                it.op to
                    it.entity
            }
        )
        val created = h.store.tags.getValue(sent[0].id)
        assertEquals("home" to "red", created.name to created.color)
        h.runner.undo()
        assertNull(h.store.tags[sent[0].id])
        assertTrue(tagIds(h).isEmpty())
    }

    @Test
    fun addTagByIdLinksItUnavailableWhenAlreadyTaggedTrashedUnknownOrAnInvalidName() {
        val h =
            harness(
                tasks = listOf(top(t1, "a")),
                tags = listOf(
                    tag(g1),
                    tag(g2) {
                        it.copy(deleted_at = ts(1))
                    }
                ),
                links = listOf(link(t1, g1))
            )
        assertFalse(h.available(TagCommands.addTag, TaskAddTag.ById(t1, g1)))
        assertFalse(h.available(TagCommands.addTag, TaskAddTag.ById(t1, g2)))
        assertFalse(h.available(TagCommands.addTag, TaskAddTag.ById(t1, uid(99))))
        assertFalse(h.available(TagCommands.addTag, TaskAddTag.ByName(t1, "two words")))
        assertFalse(h.available(TagCommands.addTag, TaskAddTag.ByName(t1, " ")))
        val g = harness(tasks = listOf(top(t1, "a")), tags = listOf(tag(g1)))
        g.roundTrip(TagCommands.addTag, TaskAddTag.ById(t1, g1))
        assertEquals(listOf(g1), tagIds(g))
    }

    @Test
    fun removeTagPurgesTheLinkAndUndoRestoresIt() {
        val h = harness(tasks = listOf(top(t1, "a")), tags = listOf(tag(g1)), links = listOf(link(t1, g1)))
        val sent = h.roundTrip(TagCommands.removeTag, TaskTagRef(t1, g1))
        assertEquals(Op.OP_PURGE, sent.single().op)
        assertTrue(tagIds(h).isEmpty())
        h.runner.undo()
        assertEquals(listOf(g1), tagIds(h))
        assertFalse(h.available(TagCommands.removeTag, TaskTagRef(t1, g2)))
    }

    @Test
    fun retagSwapsOneTagForAnotherFromNoTagsOnlyAddsToNullClears() {
        val h = harness(tasks = listOf(top(t1, "a")), tags = listOf(tag(g1), tag(g2)), links = listOf(link(t1, g1)))
        val sent = h.roundTrip(TagCommands.retag, TaskRetag(t1, g1, g2))
        assertEquals(listOf(Op.OP_PURGE, Op.OP_CREATE), sent.map { it.op })
        assertEquals(listOf(g2), tagIds(h))
        assertEquals(RunOutcome.Unavailable, h.run(TagCommands.retag, TaskRetag(t1, g1, g2)), "nothing to change")
        h.roundTrip(TagCommands.retag, TaskRetag(t1, null, g1))
        assertEquals(listOf(g1, g2).sorted(), tagIds(h))
        h.roundTrip(TagCommands.retag, TaskRetag(t1, g1, null))
        assertTrue(tagIds(h).isEmpty())
        assertFalse(h.available(TagCommands.retag, TaskRetag(t1, null, uid(99))))
    }

    @Test
    fun renameIsUnavailableForAnInvalidUnchangedOrAnotherLiveTagsName() {
        val h = harness(tags = listOf(tag(g1, "work"), tag(g2, "Home")))
        for (name in listOf(
            "work",
            "home",
            "HOME",
            "two words",
            ""
        )) {
            assertFalse(h.available(TagCommands.rename, TagRename(g1, name)), name)
        }
        val sent = h.roundTrip(TagCommands.rename, TagRename(g1, "job"))
        assertEquals(listOf("name"), sent.single().paths)
    }

    @Test
    fun setColorWritesTheColourTheCurrentHueIsAvailableButDoesNothing() {
        val h = harness(tags = listOf(tag(g1) { it.copy(color = "blue") }))
        assertTrue(h.available(TagCommands.setColor, TagColor(g1, Hue.BLUE)))
        assertEquals(RunOutcome.Unavailable, h.run(TagCommands.setColor, TagColor(g1, Hue.BLUE)))
        h.roundTrip(TagCommands.setColor, TagColor(g1, Hue.GREEN))
        assertEquals("green", h.store.tags.getValue(g1).color)
    }

    @Test
    fun deleteOfATagOnLiveTasksAsksWithTheCountThenTrashesItAnUnusedTagGoesAtOnce() {
        val t2 = uid(2)
        val h = harness(
            tasks = listOf(top(t1, "a"), top(t2, "b").copy(deleted_at = ts(1))),
            tags = listOf(tag(g1), tag(g2)),
            links = listOf(link(t1, g1), link(t2, g1))
        )
        assertEquals(RunOutcome.Effect(ConfirmTagDelete(g1, 1)), h.run(TagCommands.delete, TagRef(g1)))
        assertTrue(h.store.calls.isEmpty())
        h.roundTrip(TagCommands.trash, TagRef(g1))
        assertNotNull(h.store.tags.getValue(g1).deleted_at)
        assertEquals(RunOutcome.Ran(TagDeleted), h.run(TagCommands.delete, TagRef(g2)))
        assertFalse(h.available(TagCommands.delete, TagRef(g2)), "trashed")
        assertFalse(h.available(TagCommands.delete, TagRef(uid(99))))
    }
}

class TrashCommandsTest {
    private fun trash() = harness(
        lists = listOf(
            cl("work", "b").copy(name = "Work", deleted_at = ts(50), trash_batch_id = "bl"),
            cl("sub", "a", "work").copy(name = "Sub", deleted_at = ts(50), trash_batch_id = "bl")
        ),
        tasks = listOf(
            top("w1", "a", "work").copy(deleted_at = ts(50), trash_batch_id = "bl"),
            top("w2", "a", "sub").copy(deleted_at = ts(50), trash_batch_id = "bl"),
            top("old", "b", "sub").copy(deleted_at = ts(40), trash_batch_id = "bt"),
            top("p", "a", status = DONE),
            sub("s1", "p", "a").copy(deleted_at = ts(60), trash_batch_id = "bs"),
            sub("s1a", "s1", "a").copy(deleted_at = ts(60), trash_batch_id = "bs"),
            top("orphan", "a", "vanished").copy(deleted_at = ts(30), trash_batch_id = "bx")
        ),
        tags = listOf(tag("urgent") { it.copy(deleted_at = ts(70), trash_batch_id = "bg") })
    )

    private val work = TrashRoot(TrashKind.LIST, "work", "bl")
    private val old = TrashRoot(TrashKind.TASK, "old", "bt")
    private val milk = TrashRoot(TrashKind.TASK, "s1", "bs")
    private val urgent = TrashRoot(TrashKind.TAG, "urgent", "bg")

    @Test
    fun restoreIsAvailableForARootWhoseContainerIsLive() {
        val h = trash()
        assertTrue(h.available(TrashCommands.restore, work))
        assertTrue(h.available(TrashCommands.restore, urgent))
        assertFalse(h.available(TrashCommands.restore, old), "nested")
        assertFalse(h.available(TrashCommands.restore, TrashRoot(TrashKind.LIST, "sub", "bl")), "not the root")
        assertFalse(
            h.available(TrashCommands.restore, TrashRoot(TrashKind.TASK, "orphan", "bx")),
            "a missing container"
        )
    }

    @Test
    fun restoreIsOneRestoreWithTheBatchUndoneByOneUndo() {
        val h = trash()
        assertEquals(RunOutcome.Ran(Restored(TrashKind.LIST)), h.run(TrashCommands.restore, work))
        val m = h.store.calls.single().single()
        assertEquals(
            listOf(Op.OP_RESTORE, EntityKind.ENTITY_KIND_LIST, "work", "bl"),
            listOf(m.op, m.entity, m.id, m.trash_batch_id)
        )
        assertNull(h.store.lists.getValue("work").deleted_at)
        assertNull(h.task("w1")!!.deleted_at, "the whole batch")
        h.runner.undo()
        assertEquals(Op.OP_DELETE, h.store.calls[1].single().op)
        assertNotNull(h.store.lists.getValue("work").deleted_at)
    }

    @Test
    fun restoreOfAnOpenTaskUnderADoneParentReopensTheParentInTheSameStep() {
        val h = trash()
        h.run(TrashCommands.restore, milk)
        assertEquals(listOf(Op.OP_RESTORE to "s1", Op.OP_UPDATE to "p"), h.store.calls.single().map { it.op to it.id })
        assertEquals(TODO, h.task("p")!!.status)
        h.runner.undo()
        assertEquals(DONE, h.task("p")!!.status)
        assertNotNull(h.task("s1")!!.deleted_at)
    }

    @Test
    fun undoOfARestoreIntoTheBacklogBringsTheRestoredSubtreesStatusesAndDatesBack() {
        val h =
            harness(
                tasks = listOf(
                    top("p", "a"),
                    sub("s", "p", "a"),
                    allDay(sub("c1", "s", "a"), "2026-11-16"),
                    allDay(sub("c2", "s", "b"), "2026-11-16")
                )
            )
        h.run(TaskCloseCommands.delete, Subject("s"))
        // The server cascades the delete to the live subtree, in the same batch.
        val batch = h.task("s")!!.trash_batch_id
        for (id in listOf("c1", "c2")) h.store.tasks[id] = h.task(id)!!.copy(deleted_at = ts(9), trash_batch_id = batch)
        h.run(TaskCloseCommands.toggleBacklog, TaskRef("p"))
        assertTrue(h.runner.run(TrashCommands.restore, TrashRoot(TrashKind.TASK, "s", batch)))
        assertEquals(listOf(BACKLOG, BACKLOG, BACKLOG), listOf("s", "c1", "c2").map { h.task(it)!!.status })
        h.runner.undo()
        assertEquals(
            listOf(Op.OP_UPDATE to "c2", Op.OP_UPDATE to "c1", Op.OP_UPDATE to "s", Op.OP_DELETE to "s"),
            h.store.calls.last().map { it.op to it.id }
        )
        assertEquals(listOf(TODO, TODO, TODO), listOf("s", "c1", "c2").map { h.task(it)!!.status })
        for (id in listOf("c1", "c2")) assertEquals("2026-11-16", h.task(id)!!.start_date)
    }

    @Test
    fun purgeAsksFirstThenPurgeNowIsOneBatchPurgeWithNoUndoEntryAndAnEarlierRedoKept() {
        val h = trash()
        assertEquals(RunOutcome.Effect(ConfirmPurge(work, true)), h.run(TrashCommands.purge, work))
        assertEquals(RunOutcome.Effect(ConfirmPurge(urgent, false)), h.run(TrashCommands.purge, urgent))
        assertEquals(
            RunOutcome.Effect(ConfirmPurge(old, false)),
            h.run(TrashCommands.purge, old),
            "a nested entry may go"
        )
        assertFalse(h.available(TrashCommands.purge, TrashRoot(TrashKind.LIST, "sub", "bl")))
        assertTrue(h.store.calls.isEmpty())
        h.run(TaskEditCommands.rename, TaskRename("p", "Parent"))
        h.runner.undo()
        assertTrue(h.runner.run(TrashCommands.purgeNow, work))
        val m = h.store.calls.last().single()
        assertEquals(listOf(Op.OP_PURGE, "work", "bl"), listOf(m.op, m.id, m.trash_batch_id))
        assertFalse(h.runner.canUndo.value)
        assertTrue(h.runner.canRedo.value)
        assertNull(h.store.lists["work"])
    }

    @Test
    fun emptyAsksThenEmptyNowPurgesEachTopRootNestedOnesSkippedNoUndoEntry() {
        val h = trash()
        assertEquals(RunOutcome.Effect(ConfirmEmpty(3)), h.run(TrashCommands.empty, Unit))
        assertTrue(h.runner.run(TrashCommands.emptyNow, Unit))
        assertEquals(listOf("urgent", "s1", "work"), h.store.calls.single().map { it.id }, "newest deletion first")
        assertTrue(h.store.calls.single().all { it.op == Op.OP_PURGE && it.trash_batch_id.isNotEmpty() })
        assertFalse(h.runner.canUndo.value)
        assertFalse(harness().available(TrashCommands.empty, Unit))
    }
}
