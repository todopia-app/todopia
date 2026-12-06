package com.todopia.model.store

import com.todopia.sync.Kind
import com.todopia.sync.StoreChange
import com.todopia.sync.StoreReader
import java.time.Instant
import kotlin.test.Test
import kotlin.test.assertEquals
import todopia.sync.v1.Attachment
import todopia.sync.v1.List as PbList
import todopia.sync.v1.Tag
import todopia.sync.v1.Task
import todopia.sync.v1.TaskTag
import todopia.sync.v1.UserSettings

class StorePlannerReaderTest {
    private class FakeStore : StoreReader {
        override val lists = HashMap<String, PbList>()
        override val tasks = HashMap<String, Task>()
        override val tags = HashMap<String, Tag>()
        override val taskTags = HashMap<String, TaskTag>()
        override val attachments = HashMap<String, Attachment>()
        override var settings: UserSettings? = null
        val listeners = ArrayList<(StoreChange) -> Unit>()

        override fun revision(kind: Kind): Long = 0

        override fun addListener(listener: (StoreChange) -> Unit): AutoCloseable {
            listeners += listener
            return AutoCloseable { listeners -= listener }
        }

        fun emit(vararg ids: Pair<Kind, String>) {
            val change = StoreChange(ids.groupBy({ it.first }, { it.second }).mapValues { it.value.toSet() })
            listeners.toList().forEach { it(change) }
        }
    }

    private fun task(
        id: String,
        list: String,
        key: String,
        parent: String = "",
        rrule: String = "",
        batch: String = ""
    ) = Task(
        id = id,
        list_id = list,
        sort_key = key,
        parent_task_id = parent,
        rrule = rrule,
        trash_batch_id = batch,
        deleted_at = if (batch.isEmpty()) null else Instant.ofEpochMilli(1)
    )

    @Test
    fun startsFromTheStoresRowsWithTheMapReadersOrder() {
        val store = FakeStore()
        listOf(task("b", "l", "V"), task("a", "l", "V"), task("c", "l", "U")).forEach { store.tasks[it.id] = it }
        val r = StorePlannerReader(store)
        assertEquals(listOf("c", "a", "b"), r.tasksIn("l").map { it.id })
    }

    @Test
    fun aMoveUpdatesOnlyTheTouchedBucketsAndListenersRunAfterTheIndexes() {
        val store = FakeStore()
        listOf(task("a", "l1", "V"), task("b", "l1", "W")).forEach { store.tasks[it.id] = it }
        val r = StorePlannerReader(store)
        assertEquals(listOf("a", "b"), r.tasksIn("l1").map { it.id })
        var seen: List<String>? = null
        r.addListener { seen = r.tasksIn("l2").map { it.id } }

        store.tasks["a"] = task("a", "l2", "V")
        store.emit(Kind.TASK to "a")

        assertEquals(listOf("b"), r.tasksIn("l1").map { it.id })
        assertEquals(listOf("a"), r.tasksIn("l2").map { it.id })
        assertEquals(listOf("a"), seen)
        assertEquals(1L, r.revision)
    }

    @Test
    fun aChangedRowIsReadFreshAndAPurgedRowLeavesEveryIndex() {
        val store = FakeStore()
        listOf(task("p", "l", "V"), task("s", "l", "V", parent = "p", rrule = "FREQ=DAILY", batch = "t")).forEach {
            store.tasks[it.id] = it
        }
        val r = StorePlannerReader(store)
        store.tasks["s"] = task("s", "l", "A", parent = "p", rrule = "FREQ=DAILY", batch = "t")
        store.emit(Kind.TASK to "s")
        assertEquals("A", r.childrenOf("p").single().sort_key)
        assertEquals(listOf("s"), r.repeatingTasks().map { it.id })
        assertEquals(listOf("t"), r.trashBatches())

        store.tasks.remove("s")
        store.emit(Kind.TASK to "s")
        assertEquals(emptyList(), r.childrenOf("p"))
        assertEquals(emptyList(), r.repeatingTasks())
        assertEquals(emptyList(), r.trashBatches())
        assertEquals(listOf("p"), r.tasksIn("l").map { it.id })
    }

    @Test
    fun linksListsAndAttachmentsFollowTheirChanges() {
        val store = FakeStore()
        val r = StorePlannerReader(store)
        store.lists["x"] = PbList(id = "x", sort_key = "V")
        store.taskTags["k"] = TaskTag(id = "k", task_id = "a", tag_id = "g")
        store.attachments["f"] = Attachment(id = "f", task_id = "a")
        store.emit(Kind.LIST to "x", Kind.TASK_TAG to "k", Kind.ATTACHMENT to "f")
        assertEquals(listOf("x"), r.listsIn("").map { it.id })
        assertEquals(listOf("k"), r.tagsOf("a").map { it.id })
        assertEquals(listOf("k"), r.taggedWith("g").map { it.id })
        assertEquals(listOf("f"), r.attachmentsOf("a").map { it.id })

        store.taskTags.remove("k")
        store.emit(Kind.TASK_TAG to "k")
        assertEquals(emptyList(), r.tagsOf("a"))
        assertEquals(emptyList(), r.taggedWith("g"))
    }

    @Test
    fun closingDetachesFromTheStore() {
        val store = FakeStore()
        val r = StorePlannerReader(store)
        r.close()
        assertEquals(0, store.listeners.size)
    }

    @Test
    fun onlyTrashedRowsAreIndexedByBatch() {
        val store = FakeStore()
        // A live row that still carries a batch id (as the web, the batch is read from trashed rows only).
        store.tasks["live"] = Task(id = "live", list_id = "l", trash_batch_id = "b1")
        store.lists["live"] = PbList(id = "live", trash_batch_id = "b1")
        store.tags["live"] = Tag(id = "live", trash_batch_id = "b1")
        val r = StorePlannerReader(store)
        assertEquals(emptyList(), r.trashBatches())

        store.tasks["live"] =
            Task(id = "live", list_id = "l", trash_batch_id = "b1", deleted_at = Instant.ofEpochMilli(5))
        store.emit(Kind.TASK to "live")
        assertEquals(listOf("b1"), r.trashBatches())
        assertEquals(listOf("live"), r.inBatch("b1").tasks.map { it.id })
        assertEquals(emptyList(), r.inBatch("b1").lists)
        assertEquals(emptyList(), r.inBatch("b1").tags)

        store.tasks["live"] = Task(id = "live", list_id = "l", trash_batch_id = "b1") // restored, batch id left over
        store.emit(Kind.TASK to "live")
        assertEquals(emptyList(), r.trashBatches())
    }
}
