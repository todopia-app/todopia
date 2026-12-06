// Port of web/src/lib/sync/rebase.test.ts.
package com.todopia.sync

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertSame
import okio.ByteString.Companion.toByteString
import todopia.sync.v1.EntityKind
import todopia.sync.v1.List as PbList
import todopia.sync.v1.Op
import todopia.sync.v1.Tag
import todopia.sync.v1.Task
import todopia.sync.v1.TaskStatus
import todopia.sync.v1.TaskTag
import todopia.sync.v1.UserSettings

class RebaseTest {
    // A UUIDv7 of 1 700 000 000 000 ms, written out: the process-wide generator may already be past that time.
    private val v7 = "018bcfe5-6800-7000-8000-000000000001"

    private fun rebase(c: Row?, vararg ms: todopia.sync.v1.Mutation): Row? = Rebase.rebase(c, ms.toList())

    @Test
    fun returnsConfirmedWhenNothingIsPending() {
        val c = task("t1")
        assertEquals(c, rebase(c))
    }

    @Test
    fun returnsNullForNothingConfirmedAndNothingPending() {
        assertNull(rebase(null))
    }

    @Test
    fun createUsesThePatchAsTheBase() {
        val out = rebase(null, mut("m1", Op.OP_CREATE, "t1", Task(id = "t1", title = "new", priority = 2))) as Task
        assertEquals("new", out.title)
        assertEquals(2, out.priority)
    }

    @Test
    fun updateCopiesOnlyTheMaskedPaths() {
        val c = task("t1", "old").copy(description_md = "keep", priority = 1)
        val m =
            mut(
                "m1",
                Op.OP_UPDATE,
                "t1",
                Task(title = "new", description_md = "ignored", priority = 9),
                listOf("title", "priority")
            )
        val out = rebase(c, m) as Task
        assertEquals("new", out.title)
        assertEquals(9, out.priority)
        assertEquals("keep", out.description_md)
        assertEquals("old", c.title) // input untouched
    }

    @Test
    fun updateMapsMultiWordSnakeCasePaths() {
        val c = task("t1", listId = "l1").copy(sort_key = "a")
        val m =
            mut(
                "m1",
                Op.OP_UPDATE,
                "t1",
                Task(list_id = "l2", sort_key = "b", parent_task_id = "p"),
                listOf("list_id", "sort_key", "parent_task_id")
            )
        val out = rebase(c, m) as Task
        assertEquals(listOf("l2", "b", "p"), listOf(out.list_id, out.sort_key, out.parent_task_id))
    }

    @Test
    fun updateWithAnUnsetValueInTheMaskClearsTheField() {
        val c = task("t1").copy(start_at = ts(1000), status = TaskStatus.TASK_STATUS_TODO)
        val out = rebase(c, mut("m1", Op.OP_UPDATE, "t1", Task(), listOf("start_at", "status"))) as Task
        assertNull(out.start_at)
        assertEquals(TaskStatus.TASK_STATUS_UNSPECIFIED, out.status)
    }

    @Test
    fun updateCopiesATimestamp() {
        val out = rebase(
            task("t1"),
            mut("m1", Op.OP_UPDATE, "t1", Task(start_at = ts(5000)), listOf("start_at"))
        ) as Task
        assertEquals(5L, out.start_at?.epochSecond)
    }

    @Test
    fun updateIgnoresUnknownAndNestedPaths() {
        val c = task("t1", "old")
        assertEquals(
            c,
            rebase(c, mut("m1", Op.OP_UPDATE, "t1", Task(title = "new"), listOf("nope", "start_at.seconds")))
        )
    }

    @Test
    fun updateOfAMissingEntityIsANoOp() {
        assertNull(rebase(null, mut("m1", Op.OP_UPDATE, "t1", Task(title = "x"), listOf("title"))))
    }

    @Test
    fun updateAppliesToListsToo() {
        val out = rebase(
            list("l1").copy(color = "blue"),
            mut("m1", Op.OP_UPDATE, "l1", PbList(name = "renamed", color = "red"), listOf("name"))
        ) as PbList
        assertEquals("renamed", out.name)
        assertEquals("blue", out.color)
    }

    @Test
    fun deleteSetsDeletedAtAndTheBatch() {
        val out = rebase(task("t1"), mut(v7, Op.OP_DELETE, "t1", batch = "b1")) as Task
        assertEquals("b1", out.trash_batch_id)
        assertEquals(1_700_000_000L, out.deleted_at?.epochSecond)
    }

    @Test
    fun deleteTimeIsDeterministicAcrossRecomputes() {
        val m = mut(v7, Op.OP_DELETE, "t1", batch = "b1")
        assertEquals((rebase(task("t1"), m) as Task).deleted_at, (rebase(task("t1"), m) as Task).deleted_at)
    }

    @Test
    fun updateOfATrashedEntityIsSkipped() {
        val c = task("t1", "old").copy(deleted_at = ts(1), trash_batch_id = "b")
        assertEquals(
            "old",
            (rebase(c, mut("m1", Op.OP_UPDATE, "t1", Task(title = "new"), listOf("title"))) as Task).title
        )
    }

    @Test
    fun deleteOfATrashedEntityKeepsItsOriginalBatch() {
        val c = task("t1").copy(deleted_at = ts(1), trash_batch_id = "old")
        assertEquals("old", (rebase(c, mut("m1", Op.OP_DELETE, "t1", batch = "b2")) as Task).trash_batch_id)
    }

    @Test
    fun restoreWithAMatchingBatchClearsTheTrashFields() {
        val c = task("t1").copy(deleted_at = ts(1), trash_batch_id = "b1")
        val out = rebase(c, mut("m1", Op.OP_RESTORE, "t1", batch = "b1")) as Task
        assertNull(out.deleted_at)
        assertEquals("", out.trash_batch_id)
    }

    @Test
    fun restoreWithADifferentBatchLeavesTheEntityTrashed() {
        val c = task("t1").copy(deleted_at = ts(1), trash_batch_id = "b1")
        val out = rebase(c, mut("m1", Op.OP_RESTORE, "t1", batch = "other")) as Task
        assertEquals("b1", out.trash_batch_id)
        assertNotNull(out.deleted_at)
    }

    @Test
    fun purgeYieldsNull() {
        assertNull(rebase(task("t1"), mut("m1", Op.OP_PURGE, "t1")))
    }

    @Test
    fun appliesMutationsInOrder() {
        val out =
            rebase(
                null,
                mut("m1", Op.OP_CREATE, "t1", Task(id = "t1", title = "a")),
                mut("m2", Op.OP_UPDATE, "t1", Task(title = "b"), listOf("title")),
                mut("m3", Op.OP_DELETE, "t1", batch = "b"),
                mut("m4", Op.OP_RESTORE, "t1", batch = "b"),
                mut("m5", Op.OP_UPDATE, "t1", Task(title = "c"), listOf("title"))
            ) as Task
        assertEquals("c", out.title)
        assertNull(out.deleted_at)
    }

    @Test
    fun aPurgeEndsTheHistory() {
        val out =
            rebase(
                task("t1", "a"),
                mut("m1", Op.OP_UPDATE, "t1", Task(title = "b"), listOf("title")),
                mut("m2", Op.OP_PURGE, "t1"),
                mut("m3", Op.OP_UPDATE, "t1", Task(title = "c"), listOf("title"))
            )
        assertNull(out)
    }

    @Test
    fun aCreateAfterAPurgeIsTheBaseWhateverCameBefore() {
        val out =
            rebase(
                task("t1", "a"),
                mut("m1", Op.OP_DELETE, "t1", batch = "b"),
                mut("m2", Op.OP_PURGE, "t1", batch = "b"),
                mut("m3", Op.OP_CREATE, "t1", Task(id = "t1", title = "again")),
                mut("m4", Op.OP_UPDATE, "t1", Task(title = "edited"), listOf("title"))
            ) as Task
        assertEquals("edited", out.title)
        assertNull(out.deleted_at)
    }

    @Test
    fun neverChangesTheConfirmedRowOrAPatch() {
        // Wire messages are immutable: the property is structural. The confirmed row comes back as it is when
        // nothing applies, so a recompute without pending mutations allocates nothing.
        val c = task("t1", "a")
        assertSame(c, rebase(c))
        val create = mut("m1", Op.OP_CREATE, "t1", Task(id = "t1", title = "p"))
        val before = create.task
        rebase(c, create, mut("m2", Op.OP_UPDATE, "t1", Task(title = "q"), listOf("title")))
        assertSame(before, create.task)
        assertEquals("p", create.task?.title)
    }

    @Test
    fun aTagIsRebasedLikeTheOtherKinds() {
        val created = rebase(null, mut("m1", Op.OP_CREATE, "g1", Tag(id = "g1", name = "work", color = "red"))) as Tag
        assertEquals(listOf("work", "red"), listOf(created.name, created.color))
        val renamed = rebase(
            created,
            mut("m2", Op.OP_UPDATE, "g1", Tag(name = "home", color = "blue"), listOf("name"))
        ) as Tag
        assertEquals(listOf("home", "red"), listOf(renamed.name, renamed.color))
        val trashed = rebase(renamed, mut(v7, Op.OP_DELETE, "g1", Tag(), batch = "b1")) as Tag
        assertEquals(ts(1_700_000_000_000), trashed.deleted_at)
        assertEquals("b1", trashed.trash_batch_id)
        val restored = rebase(trashed, mut("m4", Op.OP_RESTORE, "g1", Tag(), batch = "b1")) as Tag
        assertNull(restored.deleted_at)
    }

    @Test
    fun aLinkCreateUsesThePatchAsTheBaseAndPurgeRemovesIt() {
        val out = rebase(
            null,
            mut("m1", Op.OP_CREATE, "t1:g1", TaskTag(id = "t1:g1", task_id = "t1", tag_id = "g1"))
        ) as TaskTag
        assertEquals(listOf("t1:g1", "t1", "g1"), listOf(out.id, out.task_id, out.tag_id))
        assertNull(rebase(out, mut("m2", Op.OP_PURGE, "t1:g1", entity = EntityKind.ENTITY_KIND_TASK_TAG)))
    }

    @Test
    fun deleteAndRestoreOfALinkAreNoOps() {
        val c = taskTag("t1", "g1")
        val out =
            rebase(
                c,
                mut(v7, Op.OP_DELETE, c.id, batch = "b1", entity = EntityKind.ENTITY_KIND_TASK_TAG),
                mut("m2", Op.OP_RESTORE, c.id, batch = "b1", entity = EntityKind.ENTITY_KIND_TASK_TAG)
            )
        assertEquals(c, out)
    }

    @Test
    fun aMaskedUpdateOfALinkIsANoOp() {
        val c = taskTag("t1", "g1")
        assertEquals(
            c,
            rebase(
                c,
                mut("m1", Op.OP_UPDATE, c.id, TaskTag(task_id = "t2", tag_id = "g2"), listOf("task_id", "tag_id"))
            )
        )
    }

    @Test
    fun anUpdateOfATagWithATaskPatchIsIgnored() {
        val c = tag("g1", "work")
        assertEquals(
            "work",
            (rebase(c, mut("m1", Op.OP_UPDATE, "g1", Task(title = "x"), listOf("name", "title"))) as Tag).name
        )
    }

    @Test
    fun settingsUpdateCopiesOnlyTheMaskedPaths() {
        val c = settings("s1").copy(week_start = 0, default_duration_min = 60)
        val out =
            rebase(
                c,
                mut(
                    "m1",
                    Op.OP_UPDATE,
                    "s1",
                    UserSettings(week_start = 1, default_duration_min = 90),
                    listOf("week_start")
                )
            ) as UserSettings
        assertEquals(1, out.week_start)
        assertEquals(60, out.default_duration_min)
        assertEquals(0, c.week_start)
    }

    @Test
    fun settingsDeleteAndRestoreAreNoOps() {
        val c = settings("s1")
        val e = EntityKind.ENTITY_KIND_USER_SETTINGS
        assertEquals(
            c,
            rebase(
                c,
                mut("m1", Op.OP_DELETE, "s1", batch = "b", entity = e),
                mut("m2", Op.OP_RESTORE, "s1", batch = "b", entity = e)
            )
        )
    }

    @Test
    fun anAttachmentCreateUsesThePatchAsTheBase() {
        val p = todopia.sync.v1.Attachment(
            id = "a1",
            task_id = "t1",
            size_bytes = 5,
            waveform = byteArrayOf(1, 2).toByteString()
        )
        val out = rebase(null, mut("m1", Op.OP_CREATE, "a1", p)) as todopia.sync.v1.Attachment
        assertEquals(listOf("a1", "t1"), listOf(out.id, out.task_id))
        assertEquals(5L, out.size_bytes)
        assertEquals(listOf<Byte>(1, 2), out.waveform.toByteArray().toList())
    }

    @Test
    fun aClientUpdateDeleteAndRestoreOfAnAttachmentChangeNothing() {
        val c = attachment("a1")
        val e = EntityKind.ENTITY_KIND_ATTACHMENT
        val out =
            rebase(
                c,
                mut("m1", Op.OP_UPDATE, "a1", todopia.sync.v1.Attachment(name = "x"), listOf("name", "referenced")),
                mut(v7, Op.OP_DELETE, "a1", batch = "b", entity = e),
                mut("m3", Op.OP_RESTORE, "a1", batch = "b", entity = e)
            )
        assertEquals(c, out)
    }

    @Test
    fun anAttachmentPurgeYieldsNull() {
        assertNull(rebase(attachment("a1"), mut("m1", Op.OP_PURGE, "a1", entity = EntityKind.ENTITY_KIND_ATTACHMENT)))
    }

    @Test
    fun theLinkTheAttachmentAndTheEntitlementKindsAreFlaggedImmutableNoOther() {
        assertEquals(
            listOf(Kind.TASK_TAG, Kind.ATTACHMENT, Kind.ENTITLEMENT),
            Kind.entries.filter { it.immutable }
        )
    }
}
