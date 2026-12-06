package com.todopia.feature.tasks

import com.todopia.feature.tasks.Rows.gone
import com.todopia.model.store.MapPlannerReader
import com.todopia.model.trash.TrashKind
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue
import todopia.sync.v1.Tag
import todopia.sync.v1.TaskStatus

// Port of web/src/lib/features/trash/entries.test.ts (M5a spec §7.1, A19, A20, A35): the entries are a pure function of
// the store and a clock.
class TrashEntriesTest {
    private val now = SCREEN_NOW.toEpochMilli()
    private val inbox = Rows.list("inbox", "Inbox")

    private fun reader(
        lists: List<todopia.sync.v1.List> = emptyList(),
        tasks: List<todopia.sync.v1.Task> = emptyList(),
        tags: List<Tag> = emptyList()
    ) = MapPlannerReader(
        lists = (listOf(inbox) + lists).associateBy { it.id },
        tasks = tasks.associateBy { it.id },
        tags = tags.associateBy { it.id }
    )

    private fun entries(r: MapPlannerReader) = trashEntries(r, now).associateBy { it.root.batch }

    // daysLeft.

    private fun left(days: Int, extra: Long = 0) = daysLeft(now - days * DAY_MS - extra, now)

    @Test
    fun daysLeftCountsWholeDaysUpToTheBoundary() {
        assertEquals(30, TRASH_DAYS)
        assertEquals(30, left(0))
        assertEquals(30, left(0, 1000))
        assertEquals(29, left(1))
        assertEquals(29, left(1, 1000))
        assertEquals(1, left(29))
        assertEquals(1, left(29, DAY_MS / 2))
    }

    @Test
    fun daysLeftIsZeroFromTheThirtiethDayOnAndNeverNegative() {
        assertEquals(0, left(30))
        assertEquals(0, left(31))
        assertEquals(0, left(400))
    }

    @Test
    fun daysLeftNeverExceedsThirtyWhenTheClockIsBehindTheDeletion() {
        assertEquals(30, daysLeft(now + 5 * DAY_MS, now))
    }

    // Titles and counts (A19): what the screen names, as data.

    @Test
    fun aListNamesItsSublistsAndTasks() {
        val e = entries(
            reader(
                lists = listOf(
                    Rows.list("a", "Alone").gone("ba", 1),
                    Rows.list("b", "Busy").gone("bb", 2),
                    Rows.list("c", "Parent").gone("bc", 3),
                    Rows.list("c1", "Child", parent = "c").gone("bc", 3),
                    Rows.list("d", "Both").gone("bd", 4),
                    Rows.list("d1", "D1", parent = "d").gone("bd", 4),
                    Rows.list("d2", "D2", parent = "d").gone("bd", 4)
                ),
                tasks = listOf(
                    Rows.task("b1", "x", "b").gone("bb", 2),
                    Rows.task("b2", "x", "b").gone("bb", 2),
                    Rows.task("d-t1", "x", "d").gone("bd", 4),
                    Rows.task("d-t2", "x", "d1").gone("bd", 4),
                    Rows.task("d-t3", "x", "d2").gone("bd", 4)
                )
            )
        )
        fun counts(b: String) = e.getValue(b).let { it.name to (it.subLists to it.subTasks) }
        assertEquals("Alone" to (0 to 0), counts("ba"))
        assertEquals("Busy" to (0 to 2), counts("bb"))
        assertEquals("Parent" to (1 to 0), counts("bc"))
        assertEquals("Both" to (2 to 3), counts("bd"))
        assertTrue(e.values.all { it.root.kind == TrashKind.LIST })
    }

    @Test
    fun aTaskCountsItsWholeSubtree() {
        val e = entries(
            reader(
                tasks = listOf(
                    Rows.task("m", "Buy milk").gone("bm", 1),
                    Rows.task("p", "Plan").gone("bp", 2),
                    Rows.task("p1", "x", parent = "p").gone("bp", 2),
                    Rows.task("p2", "x", parent = "p").gone("bp", 2),
                    Rows.task("p2a", "x", parent = "p2").gone("bp", 2),
                    Rows.task("q", "Solo").gone("bq", 3),
                    Rows.task("q1", "x", parent = "q").gone("bq", 3)
                )
            )
        )
        assertEquals(0, e.getValue("bm").subTasks)
        assertEquals(3, e.getValue("bp").subTasks)
        assertEquals(1, e.getValue("bq").subTasks)
        assertEquals("Plan", e.getValue("bp").name)
    }

    @Test
    fun aTagHasItsNameAndNothingWithIt() {
        val e = entries(reader(tags = listOf(Tag(id = "u", name = "urgent").gone("bu", 1))))
        val entry = e.getValue("bu")
        assertEquals(TrashKind.TAG, entry.root.kind)
        assertEquals("u", entry.root.id)
        assertEquals("urgent", entry.name)
        assertEquals(0, entry.subTasks + entry.subLists)
    }

    @Test
    fun anEmptyNameIsEmptyForTheScreenToCallUntitled() {
        val e = entries(
            reader(
                lists = listOf(Rows.list("l", "").gone("bl", 1)),
                tasks = listOf(Rows.task("t", "").gone("bt", 2), Rows.task("t1", "", parent = "t").gone("bt", 2)),
                tags = listOf(Tag(id = "g", name = "").gone("bg", 3))
            )
        )
        assertEquals("", e.getValue("bl").name)
        assertEquals("", e.getValue("bt").name)
        assertEquals(1, e.getValue("bt").subTasks)
        assertEquals("", e.getValue("bg").name)
    }

    @Test
    fun aPendingDeleteHoldsOnlyItsRootSoNoCountIsClaimed() {
        val e = entries(
            reader(
                lists = listOf(Rows.list("w", "Work").gone("bw", 0)),
                tasks = listOf(Rows.task("w1", "x", "w")) // not in the batch yet
            )
        )
        assertEquals(0, e.getValue("bw").subTasks)
    }

    @Test
    fun aNoteRootAndAWontDoRootAreMarkedAndNothingElseIs() {
        val e = entries(
            reader(
                lists = listOf(Rows.list("l", "Work").gone("bl", 4)),
                tasks = listOf(
                    Rows.task("n", "A thought", status = TaskStatus.TASK_STATUS_NOTE).gone("bn", 1),
                    Rows.task("m", "Buy milk").gone("bm", 2),
                    Rows.task("w", "Skipped", status = TaskStatus.TASK_STATUS_WONT_DO).gone("bw", 3),
                    Rows.task("d", "Done", status = TaskStatus.TASK_STATUS_DONE).gone("bd", 5)
                ),
                tags = listOf(Tag(id = "u", name = "urgent").gone("bu", 3))
            )
        )
        assertEquals(setOf("bn"), e.values.filter { it.note }.map { it.root.batch }.toSet())
        assertEquals(setOf("bw"), e.values.filter { it.wontDo }.map { it.root.batch }.toSet())
    }

    // Days (A19, A35).

    private fun tagEntry(days: Int, extra: Long = 0) =
        entries(reader(tags = listOf(Tag(id = "g", name = "x").gone("b", days, extra)))).getValue("b")

    @Test
    fun daysAgoAndDaysLeftAreWholeDays() {
        tagEntry(0, 3_600_000).let { assertEquals(0 to 30, it.daysAgo to it.daysLeft) }
        tagEntry(1, 3_600_000).let { assertEquals(1 to 29, it.daysAgo to it.daysLeft) }
        tagEntry(3).let { assertEquals(3 to 27, it.daysAgo to it.daysLeft) }
        tagEntry(29, 3_600_000).let { assertEquals(29 to 1, it.daysAgo to it.daysLeft) }
    }

    @Test
    fun anOldEntryHasNoDaysLeft() {
        tagEntry(30).let { assertEquals(30 to 0, it.daysAgo to it.daysLeft) }
        tagEntry(33).let { assertEquals(33 to 0, it.daysAgo to it.daysLeft) }
    }

    // Nested, hidden, skipped, order.

    private val tree = reader(
        lists = listOf(
            Rows.list("work", "Work").gone("bl", 5),
            Rows.list("sub", "Sub", parent = "work").gone("bl", 5),
            Rows.list("nameless", "").gone("bn", 6),
            Rows.list("live", "Live")
        ),
        tasks = listOf(
            Rows.task("w1", "x", "work").gone("bl", 5),
            // Deleted before its list: nested in "bl".
            Rows.task("old", "Old", "sub").gone("bt", 9),
            Rows.task("old2", "Older", "nameless").gone("bt2", 12),
            // A task whose list is gone from the store (being purged).
            Rows.task("orphan", "Orphan", "vanished").gone("bx", 1),
            // Two roots in one batch.
            Rows.task("r1", "x", "live").gone("b2", 2),
            Rows.task("r2", "x", "live").gone("b2", 2),
            Rows.task("fresh", "Fresh", "live").gone("bf", 0, 1000)
        )
    )

    @Test
    fun aNestedEntryIsListedAndBlockedByItsContainer() {
        val e = entries(tree)
        assertEquals(BlockedBy(isList = true, name = "Sub"), e.getValue("bt").blockedBy)
        assertEquals(BlockedBy(isList = true, name = ""), e.getValue("bt2").blockedBy)
        assertNull(e.getValue("bl").blockedBy)
    }

    @Test
    fun aTaskInATrashedParentTaskNamesTheTask() {
        val r = reader(
            lists = listOf(Rows.list("l", "L")),
            tasks = listOf(
                Rows.task("parent", "Plan", "l").gone("bp", 2),
                Rows.task("child", "Step", "l", parent = "parent").gone("bc", 6)
            )
        )
        assertEquals(BlockedBy(isList = false, name = "Plan"), entries(r).getValue("bc").blockedBy)
    }

    @Test
    fun anEntryWhoseContainerIsMissingAndABatchWithTwoRootsAreSkipped() {
        val e = entries(tree)
        assertFalse("bx" in e)
        assertFalse("b2" in e)
    }

    @Test
    fun newestDeletionFirstWithItsTime() {
        val list = trashEntries(tree, now)
        assertEquals(listOf("bf", "bl", "bn", "bt", "bt2"), list.map { it.root.batch })
        assertEquals(now - 1000, list[0].deletedAt)
    }

    @Test
    fun entriesOfEqualTimeSortByBatchNewestFirst() {
        val r = reader(
            tags = listOf(
                Tag(id = "g1", name = "a").gone("b-1", 2),
                Tag(id = "g2", name = "b").gone("b-2", 2)
            )
        )
        assertEquals(listOf("b-2", "b-1"), trashEntries(r, now).map { it.root.batch })
    }
}
