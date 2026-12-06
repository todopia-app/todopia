package com.todopia.seed

import com.todopia.sync.Kind
import com.todopia.sync.StoreChange
import com.todopia.sync.StoreReader
import java.time.LocalDate
import java.time.ZoneId
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue
import todopia.sync.v1.Attachment
import todopia.sync.v1.List as PbList
import todopia.sync.v1.ListKind
import todopia.sync.v1.Mutation
import todopia.sync.v1.Op
import todopia.sync.v1.ScheduleKind
import todopia.sync.v1.Tag
import todopia.sync.v1.Task
import todopia.sync.v1.TaskStatus
import todopia.sync.v1.TaskTag
import todopia.sync.v1.UserSettings

class DatasetTest {
    private val dataset = Dataset(LocalDate.of(2026, 11, 23), ZoneId.of("Europe/Kyiv"))

    @Test
    fun anEmptyAccountGetsTheOwnersShape() {
        val store = FakeStore()
        val plan = dataset.plan(store)
        store.apply(plan)
        val tasks = store.tasks.values.filter { it.deleted_at == null }
        assertEquals(Dataset.TASKS + Dataset.FIXTURES.size, tasks.size)
        val byId = store.tasks
        fun depth(t: Task): Int = if (t.parent_task_id.isEmpty()) 1 else 1 + depth(byId.getValue(t.parent_task_id))
        assertEquals(4, tasks.maxOf(::depth))
        fun listDepth(l: PbList): Int = if (l.parent_id.isEmpty()) {
            1
        } else {
            1 +
                listDepth(store.lists.getValue(l.parent_id))
        }
        assertTrue(store.lists.values.maxOf(::listDepth) >= 3)
        for (s in listOf(
            TaskStatus.TASK_STATUS_NOTE,
            TaskStatus.TASK_STATUS_DONE,
            TaskStatus.TASK_STATUS_WONT_DO,
            TaskStatus.TASK_STATUS_BACKLOG
        )) {
            assertTrue(tasks.count { it.status == s } >= 10, "$s")
        }
        assertTrue(tasks.count { it.rrule.isNotEmpty() } >= 10)
        assertTrue(tasks.count { it.description_md.length >= 30_000 } >= 10)
        assertTrue(tasks.count { it.cover != null } >= 10)
        assertTrue(tasks.count { it.schedule_kind == ScheduleKind.SCHEDULE_KIND_TIMED } >= 500)
        assertTrue(tasks.count { it.schedule_kind == ScheduleKind.SCHEDULE_KIND_ALL_DAY } >= 100)
        assertTrue(store.taskTags.size >= 500)
        assertEquals(1, store.tasks.values.count { it.title == Dataset.TRASHED && it.deleted_at != null })
    }

    @Test
    fun theServersRulesHold() {
        val plan = dataset.plan(FakeStore())
        for (t in plan.mapNotNull { it.task }) {
            assertTrue(t.sort_key.matches(Regex("[0-9A-Za-z]*[1-9A-Za-z]")), "sort key ${t.sort_key}")
            if (t.status == TaskStatus.TASK_STATUS_NOTE || t.status == TaskStatus.TASK_STATUS_BACKLOG) {
                assertEquals(ScheduleKind.SCHEDULE_KIND_NONE, t.schedule_kind, t.title)
            }
            if (t.rrule.isNotEmpty()) {
                assertTrue(t.parent_task_id.isEmpty() && t.schedule_kind != ScheduleKind.SCHEDULE_KIND_NONE)
            }
            if (t.status == TaskStatus.TASK_STATUS_NOTE) assertEquals(0, t.priority)
        }
    }

    @Test
    fun aSecondRunAddsNothingAndPutsTheFixturesBack() {
        val store = FakeStore()
        store.apply(dataset.plan(store))
        assertEquals(emptyList(), dataset.plan(store))

        val done = store.tasks.values.first { it.title == "Smoke complete me" }
        val typed = store.tasks.values.first { it.title == "Smoke scratch" }
        store.tasks[done.id] = done.copy(status = TaskStatus.TASK_STATUS_DONE)
        store.tasks[typed.id] = typed.copy(description_md = "# привет\nфвафыв", sort_key = "Zz1")
        val reset = dataset.plan(store)
        assertEquals(2, reset.size)
        assertTrue(reset.all { it.op == Op.OP_UPDATE })
        assertEquals(listOf("description_md", "sort_key"), reset.first { it.id == typed.id }.mask!!.paths)
        assertEquals(listOf("status"), reset.first { it.id == done.id }.mask!!.paths)
    }

    /** The rows a plan leaves (creates, updates by mask, soft deletes), as the server would store them. */
    private class FakeStore : StoreReader {
        override val lists =
            linkedMapOf("inbox" to PbList(id = "inbox", name = "Inbox", kind = ListKind.LIST_KIND_INBOX))
        override val tasks = LinkedHashMap<String, Task>()
        override val tags = LinkedHashMap<String, Tag>()
        override val taskTags = LinkedHashMap<String, TaskTag>()
        override val attachments = emptyMap<String, Attachment>()
        override val settings: UserSettings? = null

        override fun revision(kind: Kind): Long = 0

        override fun addListener(listener: (StoreChange) -> Unit): AutoCloseable = AutoCloseable {}

        fun apply(plan: List<Mutation>) {
            for (m in plan) {
                when (m.op) {
                    Op.OP_CREATE -> {
                        m.list?.let { lists[m.id] = it }
                        m.task?.let { tasks[m.id] = it }
                        m.tag?.let { tags[m.id] = it }
                        m.task_tag?.let { taskTags[m.id] = it }
                    }

                    Op.OP_UPDATE -> tasks[m.id] = m.task!!

                    Op.OP_DELETE -> tasks[m.id] = tasks.getValue(m.id).copy(deleted_at = java.time.Instant.EPOCH)

                    else -> error("unexpected ${m.op}")
                }
            }
        }
    }
}
