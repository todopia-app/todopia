package com.todopia.model.store

import com.todopia.core.SortKeys
import todopia.sync.v1.Attachment
import todopia.sync.v1.List as PbList
import todopia.sync.v1.Tag
import todopia.sync.v1.Task
import todopia.sync.v1.TaskTag
import todopia.sync.v1.UserSettings

/**
 * A [PlannerReader] over plain maps with its indexes built once, eagerly (O(n)). Used by tests and by the app as
 * the snapshot it rebuilds when the store's revision moves.
 */
class MapPlannerReader(
    override val lists: Map<String, PbList> = emptyMap(),
    override val tasks: Map<String, Task> = emptyMap(),
    override val tags: Map<String, Tag> = emptyMap(),
    override val taskTags: Map<String, TaskTag> = emptyMap(),
    override val attachments: Map<String, Attachment> = emptyMap(),
    override val settings: UserSettings? = null,
    override val revision: Long = 0
) : PlannerReader {
    private val byList: Map<String, List<Task>> = tasks.values.groupBy { it.list_id }.sortedValues(::taskOrder)
    private val byParent: Map<String, List<Task>> =
        tasks.values.filter { it.parent_task_id.isNotEmpty() }.groupBy { it.parent_task_id }.sortedValues(::taskOrder)
    private val listsByParent: Map<String, List<PbList>> =
        lists.values.groupBy { it.parent_id }.sortedValues(::listOrder)
    private val linksByTask: Map<String, List<TaskTag>> = taskTags.values.groupBy { it.task_id }
    private val linksByTag: Map<String, List<TaskTag>> = taskTags.values.groupBy { it.tag_id }
    private val attachmentsByTask: Map<String, List<Attachment>> = attachments.values.groupBy { it.task_id }
    private val repeating: List<Task> = tasks.values.filter { it.rrule.isNotEmpty() }.sortedWith(::taskOrder)
    private val batches: Map<String, PlannerReader.Batch> = buildBatches()

    override fun tasksIn(listId: String): List<Task> = byList[listId].orEmpty()

    override fun childrenOf(taskId: String): List<Task> = byParent[taskId].orEmpty()

    override fun listsIn(parentId: String): List<PbList> = listsByParent[parentId].orEmpty()

    override fun tagsOf(taskId: String): List<TaskTag> = linksByTask[taskId].orEmpty()

    override fun taggedWith(tagId: String): List<TaskTag> = linksByTag[tagId].orEmpty()

    override fun attachmentsOf(taskId: String): List<Attachment> = attachmentsByTask[taskId].orEmpty()

    override fun repeatingTasks(): List<Task> = repeating

    override fun inBatch(batchId: String): PlannerReader.Batch = batches[batchId] ?: EMPTY_BATCH

    override fun trashBatches(): List<String> = batches.keys.sorted()

    private fun buildBatches(): Map<String, PlannerReader.Batch> {
        val ids = HashSet<String>()
        lists.values.forEach { if (it.trash_batch_id.isNotEmpty()) ids += it.trash_batch_id }
        tasks.values.forEach { if (it.trash_batch_id.isNotEmpty()) ids += it.trash_batch_id }
        tags.values.forEach { if (it.trash_batch_id.isNotEmpty()) ids += it.trash_batch_id }
        return ids.associateWith { b ->
            PlannerReader.Batch(
                lists = lists.values.filter { it.trash_batch_id == b }.sortedWith(::listOrder),
                tasks = tasks.values.filter { it.trash_batch_id == b }.sortedWith(::taskOrder),
                tags = tags.values.filter { it.trash_batch_id == b }.sortedBy { it.id }
            )
        }
    }

    private companion object {
        val EMPTY_BATCH = PlannerReader.Batch(emptyList(), emptyList(), emptyList())

        fun taskOrder(a: Task, b: Task): Int = SortKeys.compare(a.sort_key, a.id, b.sort_key, b.id)

        fun listOrder(a: PbList, b: PbList): Int = SortKeys.compare(a.sort_key, a.id, b.sort_key, b.id)

        fun <K, V> Map<K, List<V>>.sortedValues(order: (V, V) -> Int): Map<K, List<V>> =
            mapValues { (_, v) -> v.sortedWith(order) }
    }
}
