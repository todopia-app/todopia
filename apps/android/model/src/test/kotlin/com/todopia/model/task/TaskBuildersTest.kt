package com.todopia.model.task

import com.todopia.core.SortKeys
import com.todopia.model.Ids
import com.todopia.model.SCHEDULE_MASK
import com.todopia.model.applying
import com.todopia.model.mutation.paths
import com.todopia.model.pbReminders
import com.todopia.model.reminder
import com.todopia.model.reminders.remindersOf
import com.todopia.model.schedule.Schedule
import com.todopia.model.tk
import com.todopia.model.todo
import java.time.Instant
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue
import todopia.sync.v1.EntityKind
import todopia.sync.v1.Op
import todopia.sync.v1.ScheduleKind
import todopia.sync.v1.TaskStatus

// Port of web/src/lib/model/task.test.ts (builders, keys, text rules)
class CreateTaskTest {
    private val ids = Ids()

    private fun new(o: NewTask) = createTask(o, ids.gen)

    private fun plain() = NewTask(listId = "l1", title = "x", sortKey = "a")

    @Test
    fun buildsACreateWithTheClientSettableDefaults() {
        val m = new(NewTask(listId = "l1", title = "Buy milk", sortKey = "a"))
        assertEquals(Op.OP_CREATE, m.op)
        assertEquals(EntityKind.ENTITY_KIND_TASK, m.entity)
        assertEquals("", m.client_mut_id)
        assertEquals("id1", m.id)
        val t = assertNotNull(m.task)
        assertEquals(m.id, t.id)
        assertEquals("l1", t.list_id)
        assertEquals("Buy milk", t.title)
        assertEquals("a", t.sort_key)
        assertEquals(TaskStatus.TASK_STATUS_TODO, t.status)
        assertEquals(0, t.priority)
        assertEquals(ScheduleKind.SCHEDULE_KIND_NONE, t.schedule_kind)
        assertEquals(listOf("list_id", "title", "status", "priority", "schedule_kind", "sort_key"), m.paths)
    }

    @Test
    fun usesAClientMadeIdWhenGivenOneAndEachTaskGetsItsOwn() {
        val id = "0193a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b"
        val m = new(plain().copy(id = id))
        assertEquals(id, m.id)
        assertEquals(id, m.task?.id)
        assertTrue(new(plain()).id != new(plain()).id)
    }

    @Test
    fun writesAStatusWhenAskedStatusIsAlwaysMasked() {
        val m = new(plain().copy(status = TaskStatus.TASK_STATUS_BACKLOG))
        assertEquals(TaskStatus.TASK_STATUS_BACKLOG, m.task?.status)
        assertEquals(new(plain()).paths, m.paths)
        assertEquals(
            TaskStatus.TASK_STATUS_WONT_DO,
            new(plain().copy(status = TaskStatus.TASK_STATUS_WONT_DO)).task?.status
        )
    }

    @Test
    fun aRepeatCopyHasADescriptionOnlyWhenNotEmptyAndNeverARule() {
        val m = new(plain().copy(status = TaskStatus.TASK_STATUS_DONE, descriptionMd = "# notes"))
        assertEquals("# notes", m.task?.description_md)
        assertTrue("description_md" in m.paths)
        assertEquals("", m.task?.rrule)
        assertFalse("rrule" in m.paths)
        assertEquals(new(plain()).paths, new(plain().copy(descriptionMd = "")).paths)
    }

    @Test
    fun aTimedScheduleWritesTheKindBothInstantsAndTheZone() {
        val a = Instant.parse("2026-11-16T09:00:00Z")
        val b = Instant.parse("2026-11-16T10:00:00Z")
        val m = new(plain().copy(schedule = Schedule.Timed(a, b, "Europe/Berlin")))
        val t = assertNotNull(m.task)
        assertEquals(ScheduleKind.SCHEDULE_KIND_TIMED, t.schedule_kind)
        assertEquals(a, t.start_at)
        assertEquals(b, t.end_at)
        assertEquals("Europe/Berlin", t.tz)
        assertEquals(listOf("list_id", "title", "status", "priority") + SCHEDULE_MASK + "sort_key", m.paths)
    }

    @Test
    fun anAllDayScheduleWritesTheDatesAndNoInstants() {
        val m = new(plain().copy(schedule = Schedule.AllDay("2026-11-16", "2026-11-18")))
        val t = assertNotNull(m.task)
        assertEquals(ScheduleKind.SCHEDULE_KIND_ALL_DAY, t.schedule_kind)
        assertEquals("2026-11-16", t.start_date)
        assertEquals("2026-11-18", t.end_date)
        assertEquals("", t.tz)
        assertNull(t.start_at)
        assertNull(t.end_at)
    }

    @Test
    fun noScheduleOrKindNoneIsAsWithoutOne() {
        assertEquals(new(plain()).paths, new(plain().copy(schedule = Schedule.None)).paths)
    }

    @Test
    fun aParentIsMaskedOnlyWhenGivenAndPriorityIsWritten() {
        val sub = new(plain().copy(parentTaskId = "p", priority = 2))
        assertEquals("p", sub.task?.parent_task_id)
        assertTrue("parent_task_id" in sub.paths)
        assertEquals(2, sub.task?.priority)
        assertFalse("parent_task_id" in new(plain()).paths)
    }

    @Test
    fun aCoverAndAHeaderKeyAreMaskedOnlyWhenGiven() {
        val c = todopia.sync.v1.TaskCover(photo_id = "p2")
        val m = new(plain().copy(cover = c, headerSortKey = "h"))
        assertTrue("cover" in m.paths)
        assertTrue("header_sort_key" in m.paths)
        assertEquals(c, m.task?.cover)
        assertEquals("h", m.task?.header_sort_key)
        assertFalse("cover" in new(plain()).paths)
        assertFalse("header_sort_key" in new(plain()).paths)
    }

    private val timed = Schedule.Timed(
        Instant.parse("2026-11-16T09:00:00Z"),
        Instant.parse("2026-11-16T10:00:00Z"),
        "Europe/Berlin"
    )

    @Test
    fun withAScheduleANonEmptyReminderListIsWrittenAndMaskedAnEmptyOneNot() {
        val m = new(plain().copy(schedule = timed, reminders = listOf(reminder("b15"))))
        assertTrue("reminders" in m.paths)
        assertEquals(listOf(reminder("b15")), remindersOf(m.task!!.reminders))
        val none = new(plain().copy(schedule = timed))
        assertFalse("reminders" in none.paths)
        assertEquals(emptyList(), none.task?.reminders)
    }

    @Test
    fun withoutAScheduleNoRemindersAreWritten() {
        val m = new(plain().copy(reminders = listOf(reminder("b15"))))
        assertFalse("reminders" in m.paths)
        assertEquals(emptyList(), m.task?.reminders)
    }

    @Test
    fun aListIsWrittenInCanonicalOrderAndAnInvalidOneOrOneOfTheOtherKindIsDropped() {
        val sorted = new(plain().copy(schedule = timed, reminders = listOf(reminder("b0"), reminder("b15"))))
        assertEquals(listOf(reminder("b15"), reminder("b0")), remindersOf(sorted.task!!.reminders))
        for (bad in listOf(listOf("b15", "b15"), listOf("b40321"), listOf("d0m540"))) {
            val m = new(plain().copy(schedule = timed, reminders = bad.map(::reminder)))
            assertFalse("reminders" in m.paths)
            assertEquals(emptyList(), m.task?.reminders)
        }
        val allDay =
            new(
                plain().copy(
                    schedule = Schedule.AllDay("2026-11-16", "2026-11-16"),
                    reminders = listOf(reminder("b15"))
                )
            )
        assertFalse("reminders" in allDay.paths)
    }
}

class UpdateBuildersTest {
    @Test
    fun renameMasksOnlyTitle() {
        val m = renameTask(tk("t1"), "New")
        assertEquals(Op.OP_UPDATE, m.op)
        assertEquals("t1", m.id)
        assertEquals("", m.client_mut_id)
        assertEquals(listOf("title"), m.paths)
        assertEquals("New", m.task?.title)
    }

    @Test
    fun setDoneSetsDoneOrTodoNeverCompletedAt() {
        val done = setDone(tk("t1"), true)
        assertEquals(listOf("status"), done.paths)
        assertEquals(TaskStatus.TASK_STATUS_DONE, done.task?.status)
        assertNull(done.task?.completed_at)
        val undone = setDone(tk("t1", TaskStatus.TASK_STATUS_DONE), false)
        assertEquals(listOf("status"), undone.paths)
        assertEquals(TaskStatus.TASK_STATUS_TODO, undone.task?.status)
    }

    @Test
    fun closeTaskWritesTheClosedStatusOnly() {
        val m = closeTask(tk("t1", TaskStatus.TASK_STATUS_DONE), TaskStatus.TASK_STATUS_WONT_DO)
        assertEquals(Op.OP_UPDATE, m.op)
        assertEquals("t1", m.id)
        assertEquals(listOf("status"), m.paths)
        assertEquals(TaskStatus.TASK_STATUS_WONT_DO, m.task?.status)
        assertEquals(TaskStatus.TASK_STATUS_DONE, closeTask(tk("t1"), TaskStatus.TASK_STATUS_DONE).task?.status)
        assertFailsWithIllegalArgument { closeTask(tk("t1"), TaskStatus.TASK_STATUS_TODO) }
    }

    private fun assertFailsWithIllegalArgument(f: () -> Unit) {
        assertTrue(runCatching(f).exceptionOrNull() is IllegalArgumentException)
    }

    @Test
    fun trashBuildsADeleteWithAnEmptyBatchId() {
        val m = trashTask(tk("t1"))
        assertEquals(Op.OP_DELETE, m.op)
        assertEquals(EntityKind.ENTITY_KIND_TASK, m.entity)
        assertEquals("t1", m.id)
        assertEquals("", m.trash_batch_id)
        assertEquals("", m.client_mut_id)
        assertNull(m.mask)
    }

    @Test
    fun moveToAnotherListMasksListAndSortKey() {
        val m = moveTask(tk("t1", list = "l1"), "l2", null, "b")
        assertEquals(Op.OP_UPDATE, m.op)
        assertEquals(listOf("list_id", "sort_key"), m.paths)
        assertEquals("l2", m.task?.list_id)
        assertEquals("b", m.task?.sort_key)
    }

    @Test
    fun moveWithinTheSameListAndParentMasksOnlySortKey() {
        assertEquals(listOf("sort_key"), moveTask(tk("t1"), "l1", null, "c").paths)
        assertEquals(listOf("sort_key"), moveTask(tk("t1", parent = "p"), "l1", "p", "c").paths)
    }

    @Test
    fun moveToAnotherListClearsTheParent() {
        val m = moveTask(tk("t1", parent = "p"), "l2", null, "b")
        assertEquals(listOf("list_id", "parent_task_id", "sort_key"), m.paths)
        assertEquals("", m.task?.parent_task_id)
    }

    @Test
    fun moveUsesTheParentExactlyAsPassedEvenWithAnotherList() {
        val m = moveTask(tk("t1", parent = "p"), "l2", "p", "b")
        assertEquals(listOf("list_id", "sort_key"), m.paths)
        assertEquals("p", m.task?.parent_task_id)
    }

    @Test
    fun aSubtaskWithAStaleListReorderedUnderTheSameParentPinsTheListKeepsTheParent() {
        val m = moveTask(tk("c", list = "l1", parent = "p", key = "a"), "l2", "p", "b")
        assertEquals(listOf("list_id", "sort_key"), m.paths)
        assertEquals("p", m.task?.parent_task_id)
        assertEquals("l2", m.task?.list_id)
    }

    @Test
    fun aStaleSubtaskUnNestedOntoItsOldListPinsThatList() {
        val m = moveTask(tk("c", list = "l2", parent = "p"), "l1", null, "b")
        assertEquals(listOf("list_id", "parent_task_id", "sort_key"), m.paths)
        assertEquals("l1" to "", m.task?.list_id to m.task?.parent_task_id)
        // Even when the local list happens to match, a parent change pins the list.
        assertEquals(
            listOf("list_id", "parent_task_id", "sort_key"),
            moveTask(tk("c", list = "l1", parent = "p"), "l1", null, "b").paths
        )
    }

    @Test
    fun moveMasksSortKeyOnlyWhenItChangesButNeverSendsAnEmptyMask() {
        val t = tk("t1", list = "l1", key = "a")
        assertEquals(listOf("list_id"), moveTask(t, "l2", null, "a").paths)
        assertEquals(listOf("sort_key"), moveTask(t, "l1", null, "a").paths)
    }

    @Test
    fun moveUnderANewParentMasksTheParentAndPinsTheList() {
        val same = moveTask(tk("t1", list = "l1"), "l1", "p", "b")
        assertEquals(listOf("list_id", "parent_task_id", "sort_key"), same.paths)
        assertEquals("p", same.task?.parent_task_id)
        assertEquals(
            listOf("list_id", "parent_task_id", "sort_key"),
            moveTask(tk("t1", list = "l1"), "l2", "p", "b").paths
        )
    }

    @Test
    fun setTaskListPriorityDescriptionMaskOneField() {
        assertEquals(listOf("list_id"), setTaskList(tk("t1"), "l2").paths)
        assertEquals("l2", setTaskList(tk("t1"), "l2").task?.list_id)
        assertEquals(listOf("priority"), setPriority(tk("t1"), 3).paths)
        assertEquals(3, setPriority(tk("t1"), 3).task?.priority)
        val d = setDescription(tk("t1"), "# hi")
        assertEquals(listOf("description_md"), d.paths)
        assertEquals("# hi", d.task?.description_md)
    }
}

class TaskRulesTest {
    @Test
    fun cleanTitleTrimsAndStripsNul() {
        assertEquals("ab", cleanTitle("  a\u0000b  "))
        assertEquals("", cleanTitle(" \u0000 "))
    }

    @Test
    fun fitsDescriptionCounts100KbOfUtf8NotCharacters() {
        val limit = 100 * 1024
        assertTrue(fitsDescription("a".repeat(limit)))
        assertFalse(fitsDescription("a".repeat(limit + 1)))
        assertTrue(fitsDescription("€".repeat(34_133)))
        assertFalse(fitsDescription("€".repeat(34_134)))
    }

    @Test
    fun startSortKeyIsValidForAnEmptyListAndLandsBeforeTheSmallestKey() {
        assertTrue(SortKeys.isValid(startSortKey(emptyList())))
        val key = startSortKey(listOf("W", "M", "V", "Y"))
        assertTrue(SortKeys.isValid(key))
        assertTrue(key < "M")
    }

    @Test
    fun startSortKeyYieldsStrictlyDecreasingValidKeysWhenFedBack() {
        val keys = arrayListOf("V")
        repeat(50) {
            val key = startSortKey(keys)
            assertTrue(SortKeys.isValid(key))
            assertTrue(keys.all { key < it })
            keys.add(key)
        }
    }

    @Test
    fun endSortKeyLandsAfterEveryRow() {
        val key = endSortKey(listOf("V", "W"))
        assertTrue(SortKeys.isValid(key))
        assertTrue(key > "W")
        assertTrue(SortKeys.isValid(endSortKey(emptyList())))
    }

    @Test
    fun endSortKeyYieldsStrictlyIncreasingValidKeysWhenFedBack() {
        val keys = ArrayList<String>()
        var prev = ""
        repeat(5) {
            val key = endSortKey(keys)
            assertTrue(SortKeys.isValid(key))
            assertTrue(key > prev)
            keys.add(key)
            prev = key
        }
    }

    @Test
    fun liveTopLevelKeepsLiveTasksWithoutAParentInOrder() {
        val index = listOf(tk("a"), tk("b", parent = "a"), tk("c", deleted = true), tk("d"))
        assertEquals(listOf("a", "d"), liveTopLevel(index).map { it.id })
    }

    @Test
    fun statusPredicates() {
        assertTrue(tk("a", TaskStatus.TASK_STATUS_TODO).isOpen)
        assertTrue(tk("a", TaskStatus.TASK_STATUS_NOTE).isOpen)
        assertFalse(tk("a", TaskStatus.TASK_STATUS_DONE).isOpen)
        assertFalse(tk("a", TaskStatus.TASK_STATUS_BACKLOG).isOpen)
        assertTrue(tk("a", TaskStatus.TASK_STATUS_WONT_DO).isClosed)
        assertTrue(tk("a", TaskStatus.TASK_STATUS_DONE).isClosed)
        assertFalse(tk("a", TaskStatus.TASK_STATUS_NOTE).isClosed)
        assertTrue(tk("a", TaskStatus.TASK_STATUS_WONT_DO).isWontDo)
        assertFalse(tk("a", TaskStatus.TASK_STATUS_DONE).isWontDo)
    }
}

class SetRemindersTest {
    private fun timedTask(vararg codes: String) = tk(
        "t",
        schedule = Schedule.Timed(
            Instant.ofEpochMilli(1_800_000_000_000),
            Instant.ofEpochMilli(1_800_003_600_000),
            "Europe/Berlin"
        )
    )
        .copy(reminders = pbReminders(*codes))

    @Test
    fun isOneUpdateMaskingOnlyRemindersInCanonicalOrder() {
        val m = assertNotNull(setReminders(timedTask(), listOf(reminder("b0"), reminder("b15"))))
        assertEquals(Op.OP_UPDATE, m.op)
        assertEquals(EntityKind.ENTITY_KIND_TASK, m.entity)
        assertEquals("", m.client_mut_id)
        assertEquals(listOf("reminders"), m.paths)
        assertEquals(listOf(reminder("b15"), reminder("b0")), remindersOf(m.task!!.reminders))
        assertEquals(listOf("reminders"), setReminders(timedTask("b15"), emptyList())?.paths)
    }

    @Test
    fun isNullForAnUnchangedListAndForAnInvalidOne() {
        val t = timedTask("b15", "b0")
        assertNull(setReminders(t, listOf(reminder("b0"), reminder("b15"))))
        assertNull(setReminders(timedTask(), emptyList()))
        assertNull(setReminders(timedTask(), listOf(reminder("b15"), reminder("b15"))))
        assertNull(setReminders(timedTask(), listOf("b0", "b5", "b10", "b15", "b30", "b60").map(::reminder)))
        assertNull(setReminders(timedTask(), listOf(reminder("b40321"))))
        // Another kind than the schedule's, or any reminder without a schedule, is refused by the server.
        assertNull(setReminders(timedTask(), listOf(reminder("d0m540"))))
        assertNull(setReminders(tk("u"), listOf(reminder("b15"))))
    }

    @Test
    fun appliedItRewritesTheTask() {
        val t = timedTask()
        val after = t.applying(setReminders(t, listOf(reminder("b5")))!!)
        assertEquals(listOf(reminder("b5")), remindersOf(after.reminders))
    }
}

class CanNestTest {
    /** A chain t1 > t2 > ... > tN in list l1 (t1 top level). */
    private fun chain(n: Int, vararg extra: todopia.sync.v1.Task) = com.todopia.model.reader(
        *(List(n) { i -> if (i == 0) todo("t1") else todo("t${i + 1}", parent = "t$i") } + extra).toTypedArray()
    )

    @Test
    fun depthAndHeight() {
        val e = chain(3)
        assertEquals(1, taskDepth(e, "t1"))
        assertEquals(3, taskDepth(e, "t3"))
        assertEquals(1, taskSubtreeHeight(e, "t3"))
        assertEquals(3, taskSubtreeHeight(e, "t1"))
    }

    @Test
    fun theHeightCountsLiveTasksOnly() {
        val e = chain(2, tk("x", parent = "t2", deleted = true))
        assertEquals(2, taskSubtreeHeight(e, "t1"))
    }

    @Test
    fun aCycleInTheOptimisticViewTerminates() {
        val e = com.todopia.model.reader(todo("a", parent = "b"), todo("b", parent = "a"))
        assertEquals(101, taskDepth(e, "a"))
        assertEquals(2, taskSubtreeHeight(e, "a"))
    }

    @Test
    fun nullParentIsTopLevelInALiveList() {
        val e = chain(3)
        assertTrue(canNest(e, "t3", null, "l1"))
        assertTrue(canNest(e, "t3", null, "l2"))
        assertFalse(canNest(e, "t3", null, "missing"))
    }

    @Test
    fun aNonNullParentMustBeInTheGivenList() {
        val e = chain(2, todo("s"), todo("o", list = "l2"))
        assertTrue(canNest(e, "s", "t2", "l1"))
        assertFalse(canNest(e, "s", "t2", "l2"))
        assertTrue(canNest(e, "s", "o", "l2"))
        assertFalse(canNest(e, "s", "o", "l1"))
    }

    @Test
    fun refusesItselfAndItsDescendants() {
        val e = chain(3)
        assertFalse(canNest(e, "t1", "t1", "l1"))
        assertFalse(canNest(e, "t1", "t3", "l1"))
        assertFalse(canNest(e, "t1", "t2", "l1"))
    }

    @Test
    fun allowsASiblingAnUnrelatedTaskAndTheCurrentParentsAncestors() {
        val e = chain(3, todo("s"), todo("s2", parent = "t1"))
        assertTrue(canNest(e, "s", "t3", "l1"))
        assertTrue(canNest(e, "s2", "t2", "l1"))
        assertTrue(canNest(e, "t3", "t1", "l1"))
    }

    @Test
    fun refusesAMissingTrashedOrUnknownTaskAndATrashedParent() {
        val e = chain(2, todo("s"), tk("dead", deleted = true))
        assertFalse(canNest(e, "nope", null, "l1"))
        assertFalse(canNest(e, "dead", null, "l1"))
        assertFalse(canNest(e, "s", "dead", "l1"))
        assertFalse(canNest(e, "s", "nope", "l1"))
    }

    @Test
    fun aRepeatingTaskNestsAsAnyTaskDoes() {
        // ADR 0068, superseding M5b A6.
        val e = chain(
            2,
            tk("r", rrule = "FREQ=DAILY"),
            tk("done", TaskStatus.TASK_STATUS_DONE, rrule = "FREQ=DAILY")
        )
        assertTrue(canNest(e, "r", "t2", "l1"))
        assertTrue(canNest(e, "r", null, "l1"))
        assertTrue(canNest(e, "done", "t1", "l1"))
        // A repeating task may be a parent, and the other rules still hold for it.
        assertTrue(canNest(e, "t2", "r", "l1"))
        assertFalse(canNest(e, "r", "r", "l1"))
    }

    @Test
    fun enforcesDepth10() {
        val e = chain(8, todo("a", key = "a"), todo("b", parent = "a"), todo("c", parent = "b"))
        assertEquals(3, taskSubtreeHeight(e, "a"))
        assertFalse(canNest(e, "a", "t8", "l1")) // 8 + 3 = 11
        assertTrue(canNest(e, "b", "t8", "l1")) // 8 + 2 = 10
        assertTrue(canNest(e, "c", "t8", "l1")) // 8 + 1 = 9
        assertTrue(canNest(e, "a", "t7", "l1")) // 7 + 3 = 10
    }
}
