// Port of web/src/lib/model/projection.ts (multi-selection plan R5, F2): the task reads of a reader with the step
// built so far laid over them. A step that is built in parts (a reopen after a close, a move after a rebalance) adds
// each part's mutations here, and the next part reads through the overlay. The base is never touched; the overlay is
// `sync`'s `rebase` of the base row (or of nothing, for a CREATE) with the mutations of that row. Only task mutations
// overlay: lists, tags, links, attachments, settings and the batch index pass through (a step never reads a link or a
// list it wrote). Unlike the web's (which splices touched ids into each index key incrementally for large sets), an
// index read after an add rebuilds that key's rows: steps here are single-item forms with a few mutations.
package com.todopia.appmands

import com.todopia.core.SortKeys
import com.todopia.model.store.PlannerReader
import com.todopia.sync.Rebase
import todopia.sync.v1.Attachment
import todopia.sync.v1.EntityKind
import todopia.sync.v1.List as PbList
import todopia.sync.v1.Mutation
import todopia.sync.v1.Tag
import todopia.sync.v1.Task
import todopia.sync.v1.TaskTag
import todopia.sync.v1.UserSettings

internal class Projection(private val base: PlannerReader) : PlannerReader {
    private val added = ArrayList<Mutation>()

    // The task mutations of each row they touch, and the row they make (null = purged / never existed), memoised.
    private val overlay = LinkedHashMap<String, MutableList<Mutation>>()
    private val rows = HashMap<String, Task?>()

    // Index reads memoised per key until the next add.
    private val indexes = HashMap<String, List<Task>>()

    /** Every mutation added so far, in order. */
    val mutations: List<Mutation> get() = added

    /** Lay [ms] over the reads, in order. */
    fun add(ms: List<Mutation>) {
        for (m in ms) {
            added.add(m)
            if (m.entity != EntityKind.ENTITY_KIND_TASK) continue
            overlay.getOrPut(m.id) { ArrayList() }.add(m)
            rows.remove(m.id)
        }
        if (ms.isNotEmpty()) indexes.clear()
    }

    private fun rowOf(id: String): Task? = rows.getOrPut(id) {
        Rebase.rebase(base.tasks[id], overlay.getValue(id)) as Task?
    }

    private fun read(id: String): Task? = if (overlay.containsKey(id)) rowOf(id) else base.tasks[id]

    override val tasks: Map<String, Task> = object : AbstractMap<String, Task>() {
        override fun get(key: String): Task? = read(key)

        override fun containsKey(key: String): Boolean = read(key) != null

        override val entries: Set<Map.Entry<String, Task>>
            get() {
                val out = LinkedHashMap<String, Task>()
                for (id in base.tasks.keys) read(id)?.let { out[id] = it }
                for (id in overlay.keys) if (!base.tasks.containsKey(id)) rowOf(id)?.let { out[id] = it }
                return out.entries
            }
    }

    /** The rows of an index key in sort-key order: the base's, those the overlay touched replaced by their projected row. */
    private fun indexed(key: String, baseRows: () -> List<Task>, has: (Task) -> Boolean): List<Task> {
        if (overlay.isEmpty()) return baseRows()
        return indexes.getOrPut(key) {
            val out = ArrayList<Task>()
            for (t in baseRows()) if (!overlay.containsKey(t.id)) out.add(t)
            for (id in overlay.keys) rowOf(id)?.takeIf(has)?.let(out::add)
            out.sortWith { a, b -> SortKeys.compare(a.sort_key, a.id, b.sort_key, b.id) }
            out
        }
    }

    override fun tasksIn(listId: String): List<Task> =
        indexed("l:$listId", { base.tasksIn(listId) }) { it.list_id == listId }

    override fun childrenOf(taskId: String): List<Task> =
        indexed("p:$taskId", { base.childrenOf(taskId) }) { it.parent_task_id == taskId }

    override val lists: Map<String, PbList> get() = base.lists
    override val tags: Map<String, Tag> get() = base.tags
    override val taskTags: Map<String, TaskTag> get() = base.taskTags
    override val attachments: Map<String, Attachment> get() = base.attachments
    override val settings: UserSettings? get() = base.settings
    override val revision: Long get() = base.revision

    override fun listsIn(parentId: String): List<PbList> = base.listsIn(parentId)

    override fun tagsOf(taskId: String): List<TaskTag> = base.tagsOf(taskId)

    override fun taggedWith(tagId: String): List<TaskTag> = base.taggedWith(tagId)

    override fun attachmentsOf(taskId: String): List<Attachment> = base.attachmentsOf(taskId)

    override fun repeatingTasks(): List<Task> = base.repeatingTasks()

    override fun inBatch(batchId: String): PlannerReader.Batch = base.inBatch(batchId)

    override fun trashBatches(): List<String> = base.trashBatches()
}
