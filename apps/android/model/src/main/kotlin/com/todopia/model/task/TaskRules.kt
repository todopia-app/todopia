// Port of web/src/lib/model/task.ts: the text and key rules (cleanTitle, fitsDescription, endSortKey, startSortKey),
// the siblings of a place and the tree rules (taskDepth, taskSubtreeHeight, canNest).
package com.todopia.model.task

import com.todopia.core.SortKeys
import com.todopia.model.store.PlannerReader
import com.todopia.model.text.trimJs
import todopia.sync.v1.Task

/** 0 none, 1 low, 2 medium, 3 high. */
object Priority {
    const val NONE = 0
    const val LOW = 1
    const val MEDIUM = 2
    const val HIGH = 3

    fun isValid(p: Int): Boolean = p in NONE..HIGH
}

/** The deepest a task (or a list) may sit: depth(parent) + height(subtree) at most this. */
const val MAX_DEPTH = 10

/** Trim and drop NUL (PostgreSQL text cannot hold U+0000); trims as JS `trim()` does (a BOM is white space there). */
fun cleanTitle(s: String): String = s.replace("\u0000", "").trimJs()

/**
 * A sort key after every row of the place. [keys] are the sort keys of the place's whole index in order (`tasksIn`:
 * done and trashed rows included): a key taken from the open tasks only would repeat the key of a completed or
 * trashed last row, and `keyBetween` throws on equal bounds.
 */
fun endSortKey(keys: List<String>): String = SortKeys.between(keys.lastOrNull(), null)

/** A key before every one of [keys] (the list's "+": a task at the top of the list). */
fun startSortKey(keys: List<String>): String = SortKeys.between(null, keys.minOrNull())

/** The server's description limit, in bytes of UTF-8. */
const val MAX_DESCRIPTION_BYTES = 100 * 1024

/** Whether a description fits the server's limit (bytes, not characters); UTF-16 length bounds the byte length. */
fun fitsDescription(md: String): Boolean {
    if (md.length > MAX_DESCRIPTION_BYTES) return false
    return md.length * 3 <= MAX_DESCRIPTION_BYTES || md.toByteArray(Charsets.UTF_8).size <= MAX_DESCRIPTION_BYTES
}

/** Depth of a task, 1 = top level. A missing ancestor ends the walk. */
fun taskDepth(r: PlannerReader, id: String): Int {
    var depth = 1
    var cur = r.tasks[id]
    // `depth <= MAX_DEPTH * 10` only guards against a cycle in corrupt data.
    while (cur != null && cur.parent_task_id.isNotEmpty() && depth <= MAX_DEPTH * 10) {
        cur = r.tasks[cur.parent_task_id]
        if (cur != null) depth++
    }
    return depth
}

/**
 * Height of the live subtree rooted at a task, 1 = a leaf. A [seen] set keeps a transient cycle in the optimistic
 * view (a pending local move over a confirmed remote one) from recursing forever.
 */
fun taskSubtreeHeight(r: PlannerReader, id: String, seen: MutableSet<String> = HashSet()): Int {
    seen.add(id)
    var deepest = 0
    for (child in r.childrenOf(id)) {
        if (child.deleted_at != null || child.id in seen) continue
        deepest = maxOf(deepest, taskSubtreeHeight(r, child.id, seen))
    }
    return deepest + 1
}

/**
 * Whether the task may be placed under [newParentId] (null = top level) in the list [listId] (the parent's list for a
 * subtask): the client mirror of the server's task rules. Not itself or one of its descendants, a live parent in
 * [listId], a live list, `depth(parent) + height(task) <= 10`, and no parent for a task with a repeat rule (the server
 * refuses it whatever the status) - unless [copy]: a copy of the task goes there, and a copy never repeats.
 */
fun canNest(r: PlannerReader, id: String, newParentId: String?, listId: String, copy: Boolean = false): Boolean {
    val t = r.tasks[id]
    if (t == null || t.deleted_at != null) return false
    val l = r.lists[listId]
    if (l == null || l.deleted_at != null) return false
    if (newParentId == null) return taskSubtreeHeight(r, id) <= MAX_DEPTH
    if (newParentId == id || (t.rrule.isNotEmpty() && !copy)) return false
    val p = r.tasks[newParentId]
    // A subtask's list is its parent's (the server ignores the caller's list for one).
    if (p == null || p.deleted_at != null || p.list_id != listId) return false
    var cur: Task? = p
    var n = 0
    while (cur != null && cur.parent_task_id.isNotEmpty() && n <= MAX_DEPTH * 10) {
        if (cur.parent_task_id == id) return false
        cur = r.tasks[cur.parent_task_id]
        n++
    }
    return taskDepth(r, newParentId) + taskSubtreeHeight(r, id) <= MAX_DEPTH
}
