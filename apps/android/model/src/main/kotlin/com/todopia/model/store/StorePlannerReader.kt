// The engine's visible store as a PlannerReader, with the secondary indexes of web/src/lib/sync/engine.ts kept up to
// date incrementally from each StoreChange (only the touched ids move), so a keystroke never rebuilds the indexes.
package com.todopia.model.store

import com.todopia.core.SortKeys
import com.todopia.sync.Kind
import com.todopia.sync.StoreChange
import com.todopia.sync.StoreReader
import todopia.sync.v1.Attachment
import todopia.sync.v1.List as PbList
import todopia.sync.v1.Tag
import todopia.sync.v1.Task
import todopia.sync.v1.TaskTag
import todopia.sync.v1.UserSettings

/**
 * Main thread only, like the store. Register it on the store before anything that reads it; listeners added here
 * run after the indexes are updated. Close it to detach from the store.
 */
class StorePlannerReader(private val store: StoreReader) :
    PlannerReader,
    AutoCloseable {
    override val lists: Map<String, PbList> get() = store.lists
    override val tasks: Map<String, Task> get() = store.tasks
    override val tags: Map<String, Tag> get() = store.tags
    override val taskTags: Map<String, TaskTag> get() = store.taskTags
    override val attachments: Map<String, Attachment> get() = store.attachments
    override val settings: UserSettings? get() = store.settings

    override var revision: Long = 0
        private set

    private val tasksByList = Buckets<Task>(::taskOrder) { store.tasks[it] }
    private val tasksByParent = Buckets<Task>(::taskOrder) { store.tasks[it] }
    private val listsByParent = Buckets<PbList>(::listOrder) { store.lists[it] }
    private val linksByTask = Buckets<TaskTag>(::byId) { store.taskTags[it] }
    private val linksByTag = Buckets<TaskTag>(::byId) { store.taskTags[it] }
    private val attachmentsByTask = Buckets<Attachment>(::byId) { store.attachments[it] }
    private val repeating = Buckets<Task>(::taskOrder) { store.tasks[it] }
    private val taskBatches = Buckets<Task>(::taskOrder) { store.tasks[it] }
    private val listBatches = Buckets<PbList>(::listOrder) { store.lists[it] }
    private val tagBatches = Buckets<Tag>(::byIdTag) { store.tags[it] }

    private val listeners = LinkedHashSet<(StoreChange) -> Unit>()
    private val subscription: AutoCloseable

    init {
        store.tasks.values.forEach(::indexTask)
        store.lists.values.forEach(::indexList)
        store.taskTags.values.forEach(::indexLink)
        store.attachments.values.forEach(::indexAttachment)
        store.tags.values.forEach(::indexTag)
        subscription = store.addListener(::onChange)
    }

    override fun tasksIn(listId: String): List<Task> = tasksByList[listId]

    override fun childrenOf(taskId: String): List<Task> = tasksByParent[taskId]

    override fun listsIn(parentId: String): List<PbList> = listsByParent[parentId]

    override fun tagsOf(taskId: String): List<TaskTag> = linksByTask[taskId]

    override fun taggedWith(tagId: String): List<TaskTag> = linksByTag[tagId]

    override fun attachmentsOf(taskId: String): List<Attachment> = attachmentsByTask[taskId]

    override fun repeatingTasks(): List<Task> = repeating[REPEAT_KEY]

    override fun inBatch(batchId: String): PlannerReader.Batch =
        PlannerReader.Batch(listBatches[batchId], taskBatches[batchId], tagBatches[batchId])

    override fun trashBatches(): List<String> =
        (taskBatches.keys() + listBatches.keys() + tagBatches.keys()).distinct().sorted()

    /** Runs after the indexes caught up with a store change. Close the returned handle to remove it. */
    fun addListener(listener: (StoreChange) -> Unit): AutoCloseable {
        listeners += listener
        return AutoCloseable { listeners -= listener }
    }

    override fun close() {
        subscription.close()
        listeners.clear()
    }

    private fun onChange(change: StoreChange) {
        for (id in change[Kind.TASK]) {
            unindexTask(id)
            store.tasks[id]?.let(::indexTask)
        }
        for (id in change[Kind.LIST]) {
            unindexList(id)
            store.lists[id]?.let(::indexList)
        }
        for (id in change[Kind.TASK_TAG]) {
            linksByTask.remove(id)
            linksByTag.remove(id)
            store.taskTags[id]?.let(::indexLink)
        }
        for (id in change[Kind.ATTACHMENT]) {
            attachmentsByTask.remove(id)
            store.attachments[id]?.let(::indexAttachment)
        }
        for (id in change[Kind.TAG]) {
            tagBatches.remove(id)
            store.tags[id]?.let(::indexTag)
        }
        revision++
        for (l in listeners.toList()) l(change)
    }

    private fun indexTask(t: Task) {
        tasksByList.put(t.list_id, t.id)
        if (t.parent_task_id.isNotEmpty()) tasksByParent.put(t.parent_task_id, t.id)
        if (t.rrule.isNotEmpty()) repeating.put(REPEAT_KEY, t.id)
        if (t.deleted_at != null && t.trash_batch_id.isNotEmpty()) taskBatches.put(t.trash_batch_id, t.id)
    }

    private fun unindexTask(id: String) {
        tasksByList.remove(id)
        tasksByParent.remove(id)
        repeating.remove(id)
        taskBatches.remove(id)
    }

    private fun indexList(l: PbList) {
        listsByParent.put(l.parent_id, l.id)
        if (l.deleted_at != null && l.trash_batch_id.isNotEmpty()) listBatches.put(l.trash_batch_id, l.id)
    }

    private fun unindexList(id: String) {
        listsByParent.remove(id)
        listBatches.remove(id)
    }

    private fun indexLink(k: TaskTag) {
        linksByTask.put(k.task_id, k.id)
        linksByTag.put(k.tag_id, k.id)
    }

    private fun indexAttachment(a: Attachment) {
        attachmentsByTask.put(a.task_id, a.id)
    }

    private fun indexTag(t: Tag) {
        if (t.deleted_at != null && t.trash_batch_id.isNotEmpty()) tagBatches.put(t.trash_batch_id, t.id)
    }

    /**
     * Ids grouped by a key, each member in exactly one bucket; a bucket's sorted rows are materialised on first read
     * and dropped whenever a member joins, leaves or changes.
     */
    private class Buckets<T>(private val order: (T, T) -> Int, private val row: (String) -> T?) {
        private val members = HashMap<String, LinkedHashSet<String>>()
        private val keyOf = HashMap<String, String>()
        private val sorted = HashMap<String, List<T>>()

        fun put(key: String, id: String) {
            members.getOrPut(key) { LinkedHashSet() } += id
            keyOf[id] = key
            sorted.remove(key)
        }

        fun remove(id: String) {
            val key = keyOf.remove(id) ?: return
            val set = members[key] ?: return
            set -= id
            if (set.isEmpty()) members -= key
            sorted.remove(key)
        }

        operator fun get(key: String): List<T> = sorted.getOrPut(key) {
            val ids = members[key] ?: return emptyList()
            ids.mapNotNull(row).sortedWith(order)
        }

        fun keys(): Set<String> = members.keys
    }

    private companion object {
        const val REPEAT_KEY = "1"

        fun taskOrder(a: Task, b: Task): Int = SortKeys.compare(a.sort_key, a.id, b.sort_key, b.id)

        fun listOrder(a: PbList, b: PbList): Int = SortKeys.compare(a.sort_key, a.id, b.sort_key, b.id)

        fun byId(a: TaskTag, b: TaskTag): Int = a.id.compareTo(b.id)

        fun byId(a: Attachment, b: Attachment): Int = a.id.compareTo(b.id)

        fun byIdTag(a: Tag, b: Tag): Int = a.id.compareTo(b.id)
    }
}
