// Port of web/src/lib/model/trash.ts: the trash's batches as the commands see them (M5a §4.3, A19-A23, ADR 0016): a
// batch's root, its container, the batch RESTORE and PURGE. Pure over the reader's batch index; titles, counts and day
// labels are the trash panel's.
package com.todopia.model.trash

import com.todopia.model.backlog.intoBacklog
import com.todopia.model.store.PlannerReader
import com.todopia.model.subtasks.reopenUnderTask
import com.todopia.model.task.isClosed
import todopia.sync.v1.EntityKind
import todopia.sync.v1.Mutation
import todopia.sync.v1.Op
import todopia.sync.v1.TaskStatus

enum class TrashKind(val entity: EntityKind) {
    LIST(EntityKind.ENTITY_KIND_LIST),
    TASK(EntityKind.ENTITY_KIND_TASK),
    TAG(EntityKind.ENTITY_KIND_TAG)
}

/** A batch's root: what `trash.restore` / `trash.purge` act on. */
data class TrashRoot(val kind: TrashKind, val id: String, val batch: String)

/** The root's container: live (restorable), trashed (nested: restore is unavailable), missing (being purged: hidden). */
enum class Container { LIVE, TRASHED, MISSING }

/**
 * A batch as the trash shows it. [root] is the single root, null when the batch has none or several (a corrupt or
 * partial batch); [containerId] is the trashed container's id when [container] is [Container.TRASHED]; [deletedAt] is the
 * root's `deleted_at` in epoch milliseconds (0 without a root).
 */
data class BatchInfo(
    val root: TrashRoot?,
    val container: Container,
    val containerId: String?,
    val deletedAt: Long,
    val rows: PlannerReader.Batch
)

private const val MAX_ROOTS = 2

fun batchInfo(r: PlannerReader, batch: String): BatchInfo {
    val rows = r.inBatch(batch)
    val listIds = rows.lists.mapTo(HashSet()) { it.id }
    val taskIds = rows.tasks.mapTo(HashSet()) { it.id }
    var root: TrashRoot? = null
    var deletedAt = 0L
    var top = false
    var container: Pair<String, Boolean>? = null // the container's id and whether it is trashed
    var roots = rows.tags.size
    if (roots == 1) {
        val g = rows.tags[0]
        root = TrashRoot(TrashKind.TAG, g.id, batch)
        deletedAt = g.deleted_at?.toEpochMilli() ?: 0
        top = true
    }
    for (l in rows.lists) {
        if (roots >= MAX_ROOTS) break
        val parent = if (l.parent_id.isEmpty()) null else r.lists[l.parent_id]
        if (parent != null && parent.id in listIds) continue
        if (++roots == 1) {
            root = TrashRoot(TrashKind.LIST, l.id, batch)
            deletedAt = l.deleted_at?.toEpochMilli() ?: 0
            top = l.parent_id.isEmpty()
            container = parent?.let { it.id to (it.deleted_at != null) }
        }
    }
    for (t in rows.tasks) {
        if (roots >= MAX_ROOTS) break
        val parent = if (t.parent_task_id.isEmpty()) null else r.tasks[t.parent_task_id]
        val c = parent?.let { Triple(it.id, it.deleted_at != null, it.id in taskIds) }
            ?: r.lists[t.list_id]?.takeIf { t.parent_task_id.isEmpty() }?.let {
                Triple(
                    it.id,
                    it.deleted_at != null,
                    it.id in listIds
                )
            }
        if (c != null && c.third) continue
        if (++roots == 1) {
            root = TrashRoot(TrashKind.TASK, t.id, batch)
            deletedAt = t.deleted_at?.toEpochMilli() ?: 0
            container = c?.let { it.first to it.second }
        }
    }
    if (roots != 1 || root == null) return BatchInfo(null, Container.MISSING, null, 0, rows)
    // A tag and a top-level list sit in nothing: live.
    if (top) return BatchInfo(root, Container.LIVE, null, deletedAt, rows)
    val c = container ?: return BatchInfo(root, Container.MISSING, null, deletedAt, rows)
    if (c.second) return BatchInfo(root, Container.TRASHED, c.first, deletedAt, rows)
    return BatchInfo(root, Container.LIVE, null, deletedAt, rows)
}

/** The roots of every batch whose container is live, newest deletion first (Empty trash). */
fun topRoots(r: PlannerReader): List<TrashRoot> {
    class Entry(val root: TrashRoot, val at: Long)

    val out = ArrayList<Entry>()
    for (b in r.trashBatches()) {
        val info = batchInfo(r, b)
        val root = info.root
        if (root != null && info.container == Container.LIVE) out.add(Entry(root, info.deletedAt))
    }
    // Ties by batch id, newest first too (UUIDv7 ids sort by time).
    return out.sortedWith(compareByDescending<Entry> { it.at }.thenByDescending { it.root.batch }).map { it.root }
}

/** Whether some batch's container is a row of [batch] (the purge confirm's "and what was deleted from it before"). */
fun hasNested(r: PlannerReader, batch: String): Boolean {
    val rows = r.inBatch(batch)
    val ids = HashSet<String>()
    rows.lists.mapTo(ids) { it.id }
    rows.tasks.mapTo(ids) { it.id }
    if (ids.isEmpty()) return false
    for (b in r.trashBatches()) {
        if (b == batch) continue
        val info = batchInfo(r, b)
        if (info.container == Container.TRASHED && info.containerId != null && info.containerId in ids) return true
    }
    return false
}

/** The root's name for the trash's texts: the stored name or title, "" when empty (the UI says "Untitled ..."). */
fun rootName(r: PlannerReader, root: TrashRoot): String = when (root.kind) {
    TrashKind.LIST -> r.lists[root.id]?.name.orEmpty()
    TrashKind.TASK -> r.tasks[root.id]?.title.orEmpty()
    TrashKind.TAG -> r.tags[root.id]?.name.orEmpty()
}

/** Whether [root] is its batch's single root (any container). */
fun isBatchRoot(r: PlannerReader, root: TrashRoot): Boolean {
    val found = batchInfo(r, root.batch).root
    return found != null && found.kind == root.kind && found.id == root.id
}

/**
 * The batch RESTORE of a root (the store shows the whole batch at once, ADR 0016), plus for an open task the reopening
 * of a closed parent chain (a closed root, done or won't do, reopens nothing); an open task that lands under a backlog
 * parent, as that parent is once the chain reopens, goes back into the backlog with the batch's open rows, its subtree;
 * a note among them, the root included, stays a note, and a note root reopens no done parent chain (a note under a done
 * parent is a valid state). Null when [root] is not its batch's root or its container is not live.
 */
fun restoreStep(r: PlannerReader, root: TrashRoot): List<Mutation>? {
    val info = batchInfo(r, root.batch)
    val found = info.root
    if (found == null || found.kind != root.kind || found.id != root.id || info.container != Container.LIVE) return null
    val out = arrayListOf(
        Mutation(id = root.id, entity = root.kind.entity, op = Op.OP_RESTORE, trash_batch_id = root.batch)
    )
    val t = if (root.kind == TrashKind.TASK) r.tasks[root.id] else null
    if (t == null || t.isClosed) return out
    val up = reopenUnderTask(r, t, t.parent_task_id.ifEmpty { null })
    out.addAll(up.mutations)
    if (up.status == TaskStatus.TASK_STATUS_BACKLOG && t.status != TaskStatus.TASK_STATUS_BACKLOG) {
        // The batch is the root's trashed subtree: the root first, then its rows that are to do (not done, backlog or a note).
        for (c in listOf(t) + info.rows.tasks.filter { it.id != t.id }) {
            if (c.status == TaskStatus.TASK_STATUS_TODO) out.add(intoBacklog(c))
        }
    }
    return out
}

/** The batch PURGE of a root (ADR 0016): the server deletes the batch and what is nested in it. */
fun purgeBatch(root: TrashRoot): Mutation =
    Mutation(id = root.id, entity = root.kind.entity, op = Op.OP_PURGE, trash_batch_id = root.batch)
