package com.todopia.model.store

import kotlin.test.Test
import kotlin.test.assertEquals
import todopia.sync.v1.List as PbList
import todopia.sync.v1.Task
import todopia.sync.v1.TaskTag

class MapPlannerReaderTest {
    private fun task(id: String, list: String, key: String, parent: String = "", batch: String = "") =
        Task(id = id, list_id = list, sort_key = key, parent_task_id = parent, trash_batch_id = batch)

    @Test
    fun indexesKeepSortKeyThenIdOrderAndEveryState() {
        val tasks =
            listOf(task("b", "l1", "V"), task("a", "l1", "V"), task("c", "l1", "U"), task("s", "l1", "V", parent = "a"))
        val r = MapPlannerReader(tasks = tasks.associateBy { it.id })
        assertEquals(listOf("c", "a", "b", "s"), r.tasksIn("l1").map { it.id })
        assertEquals(listOf("s"), r.childrenOf("a").map { it.id })
        assertEquals(emptyList(), r.childrenOf("b"))
    }

    @Test
    fun listsByParentLinksAndBatches() {
        val lists =
            listOf(
                PbList(id = "x", sort_key = "V"),
                PbList(id = "y", parent_id = "x", sort_key = "V", trash_batch_id = "t1")
            )
        val links = listOf(TaskTag(id = "k", task_id = "a", tag_id = "g"))
        val r = MapPlannerReader(
            lists = lists.associateBy { it.id },
            tasks = mapOf("a" to task("a", "x", "V", batch = "t1")),
            taskTags = links.associateBy { it.id }
        )
        assertEquals(listOf("x"), r.listsIn("").map { it.id })
        assertEquals(listOf("y"), r.listsIn("x").map { it.id })
        assertEquals(listOf("k"), r.tagsOf("a").map { it.id })
        assertEquals(listOf("k"), r.taggedWith("g").map { it.id })
        assertEquals(listOf("t1"), r.trashBatches())
        assertEquals(listOf("y"), r.inBatch("t1").lists.map { it.id })
        assertEquals(listOf("a"), r.inBatch("t1").tasks.map { it.id })
    }
}
