// Port of web/src/lib/model/list.ts (list builders and tree rules, M2b §4.2) and of the list commands'
// compositions (web/src/lib/commands/defs/list.ts: create, move). Builders mirror server/internal/sync/entity/list.go:
// they send only client-settable fields and leave `client_mut_id` (and, on a DELETE, `trash_batch_id`) empty for the
// command runner. The tree rules mirror `planner.CheckAncestry` so the UI can grey out moves the server would reject;
// the server stays the authority.
package com.todopia.model.list

import com.squareup.wire.FieldMask
import com.todopia.model.mutation.deleteOf
import com.todopia.model.mutation.listUpdate
import com.todopia.model.order.DropKeys
import com.todopia.model.order.Keyed
import com.todopia.model.order.keyForDrop
import com.todopia.model.store.PlannerReader
import com.todopia.model.task.MAX_DEPTH
import com.todopia.model.task.endSortKey
import com.todopia.model.text.trimJs
import todopia.sync.v1.CoverSource
import todopia.sync.v1.EntityKind
import todopia.sync.v1.List as PbList
import todopia.sync.v1.ListKind
import todopia.sync.v1.Mutation
import todopia.sync.v1.Op
import todopia.sync.v1.TaskCover

/** The server's list-name limit, in runes. */
const val MAX_LIST_NAME = 200

/** Trim and drop NUL (PostgreSQL text cannot hold U+0000); trims as JS `trim()` does. */
fun cleanName(s: String): String = s.replace("\u0000", "").trimJs()

/** Whether the name is over the server's limit (counted in runes). */
fun isListNameTooLong(name: String): Boolean = name.codePointCount(0, name.length) > MAX_LIST_NAME

/** The CREATE of a custom list under [parentId] (null = top level). */
fun createList(name: String, parentId: String?, color: Hue, sortKey: String, idGen: () -> String): Mutation {
    val id = idGen()
    return Mutation(
        id = id,
        entity = EntityKind.ENTITY_KIND_LIST,
        op = Op.OP_CREATE,
        mask = FieldMask(listOf("name", "parent_id", "color", "emoji", "sort_key", "kind")),
        list = PbList(
            id = id,
            parent_id = parentId.orEmpty(),
            name = name,
            color = color.id,
            emoji = "",
            sort_key = sortKey,
            kind = ListKind.LIST_KIND_CUSTOM
        )
    )
}

fun renameList(list: PbList, name: String): Mutation =
    listUpdate(list.id, PbList(id = list.id, name = name), listOf("name"))

/** Colour of any list, the Inbox included. */
fun setListColor(list: PbList, color: Hue): Mutation =
    listUpdate(list.id, PbList(id = list.id, color = color.id), listOf("color"))

/** The list's cover as a whole (one mask path, `cover`); null removes it. A list never stores a `NONE` cover. */
fun setListCover(list: PbList, cover: TaskCover?): Mutation =
    listUpdate(list.id, PbList(id = list.id, cover = cover), listOf("cover"))

/** Re-parent and reposition; within the same parent only `sort_key` is sent. */
fun moveList(list: PbList, parentId: String?, sortKey: String): Mutation {
    val parent = parentId.orEmpty()
    return if (parent == list.parent_id) {
        listUpdate(list.id, PbList(id = list.id, sort_key = sortKey), listOf("sort_key"))
    } else {
        listUpdate(
            list.id,
            PbList(id = list.id, parent_id = parent, sort_key = sortKey),
            listOf("parent_id", "sort_key")
        )
    }
}

/** Soft delete (trash); the runner fills the batch id. */
fun trashList(list: PbList): Mutation = deleteOf(EntityKind.ENTITY_KIND_LIST, list.id)

/** Depth of a list, 1 = top level. A missing ancestor ends the walk. */
fun listDepth(r: PlannerReader, id: String): Int {
    var depth = 1
    var cur = r.lists[id]
    // `depth <= MAX_DEPTH * 10` only guards against a cycle in corrupt data.
    while (cur != null && cur.parent_id.isNotEmpty() && depth <= MAX_DEPTH * 10) {
        cur = r.lists[cur.parent_id]
        if (cur != null) depth++
    }
    return depth
}

/**
 * Height of the live subtree rooted at a list, 1 = a leaf. A [seen] set keeps a transient cycle in the optimistic view
 * from recursing forever.
 */
fun subtreeHeight(r: PlannerReader, id: String, seen: MutableSet<String> = HashSet()): Int {
    seen.add(id)
    var deepest = 0
    for (child in r.listsIn(id)) {
        if (child.deleted_at != null || child.id in seen) continue
        deepest = maxOf(deepest, subtreeHeight(r, child.id, seen))
    }
    return deepest + 1
}

/** Whether the list may be placed under [parentId] (null = top level): the client mirror of the server's list rules. */
fun canMoveList(r: PlannerReader, id: String, parentId: String?): Boolean {
    val l = r.lists[id]
    if (l == null || l.kind == ListKind.LIST_KIND_INBOX || l.deleted_at != null) return false
    if (parentId == null) return subtreeHeight(r, id) <= MAX_DEPTH
    if (parentId == id) return false
    val p = r.lists[parentId]
    if (p == null || p.deleted_at != null || p.kind == ListKind.LIST_KIND_INBOX) return false
    var cur: PbList? = p
    var n = 0
    while (cur != null && cur.parent_id.isNotEmpty() && n <= MAX_DEPTH * 10) {
        if (cur.parent_id == id) return false
        cur = r.lists[cur.parent_id]
        n++
    }
    return listDepth(r, parentId) + subtreeHeight(r, id) <= MAX_DEPTH
}

/** What deleting a list takes with it: live descendant lists and live tasks (subtasks included). */
data class TrashCounts(val lists: Int, val tasks: Int)

/** Live descendant lists, and live tasks (subtasks included) of the list and its live descendants. Cycle-safe. */
fun trashCounts(r: PlannerReader, id: String, seen: MutableSet<String> = HashSet()): TrashCounts {
    seen.add(id)
    var lists = 0
    var tasks = r.tasksIn(id).count { it.deleted_at == null }
    for (child in r.listsIn(id)) {
        if (child.deleted_at != null || child.id in seen) continue
        val sub = trashCounts(r, child.id, seen)
        lists += 1 + sub.lists
        tasks += sub.tasks
    }
    return TrashCounts(lists, tasks)
}

/** Live lists under a parent in order; the top level excludes the Inbox. */
fun liveLists(r: PlannerReader, parentId: String?): List<PbList> =
    r.listsIn(parentId.orEmpty()).filter { it.deleted_at == null && it.kind != ListKind.LIST_KIND_INBOX }

/** The live list, if any. */
fun liveList(r: PlannerReader, id: String): PbList? = r.lists[id]?.takeIf { it.deleted_at == null }

/** A live list other than the Inbox (which cannot be renamed, moved or deleted). */
fun customList(r: PlannerReader, id: String): PbList? = liveList(r, id)?.takeIf { it.kind != ListKind.LIST_KIND_INBOX }

/** Whether a new list fits under the parent (null = top level): a live, non-Inbox parent above depth 10. */
fun canNestUnder(r: PlannerReader, parentId: String?): Boolean {
    if (parentId == null) return true
    return customList(r, parentId) != null && listDepth(r, parentId) < MAX_DEPTH
}

/**
 * `list.create`: a list named [name] under [parentId] at the end of its siblings, in the hue after the newest list's.
 * The key is taken from the whole index (trashed rows and, at the top level, the Inbox included): a key taken from the
 * live lists only could repeat the key of a trashed last row. Null for an empty or too long name or a parent that
 * cannot hold it.
 */
fun createListMutation(r: PlannerReader, name: String, parentId: String?, idGen: () -> String): Mutation? {
    val clean = cleanName(name)
    if (clean.isEmpty() || isListNameTooLong(clean) || !canNestUnder(r, parentId)) return null
    val sortKey = endSortKey(r.listsIn(parentId.orEmpty()).map { it.sort_key })
    return createList(clean, parentId, nextHue(r.lists.values), sortKey, idGen)
}

/** `list.rename`: null for the Inbox, an empty or too long or unchanged name. */
fun renameListMutation(r: PlannerReader, id: String, name: String): Mutation? {
    val l = customList(r, id) ?: return null
    val clean = cleanName(name)
    if (clean.isEmpty() || isListNameTooLong(clean) || clean == l.name) return null
    return renameList(l, clean)
}

/** `list.setColor`: null when the list is gone or already that hue (the Inbox is allowed). */
fun setListColorMutation(r: PlannerReader, id: String, color: Hue): Mutation? {
    val l = liveList(r, id) ?: return null
    return if (l.color == color.id) null else setListColor(l, color)
}

/** `list.setCover`: null when the list is gone, the cover is `NONE` (refused on a list) or equal to the list's. */
fun setListCoverMutation(r: PlannerReader, id: String, cover: TaskCover): Mutation? {
    val l = liveList(r, id) ?: return null
    return if (cover.source == CoverSource.COVER_SOURCE_NONE || l.cover == cover) null else setListCover(l, cover)
}

/** `list.removeCover`: null when the list is gone or has no cover (the Inbox is allowed). */
fun removeListCoverMutation(r: PlannerReader, id: String): Mutation? {
    val l = liveList(r, id) ?: return null
    return if (l.cover == null) null else setListCover(l, null)
}

/**
 * `list.move`: [id] under [parentId] (null = top level) at [index], which counts the new parent's live lists without
 * the Inbox and the moved list (ADR 0006: a rebalance rewrites the changed siblings in the same step). Null when the
 * move is not allowed, or the list is already there (same parent, same neighbours).
 */
fun moveListMutations(r: PlannerReader, id: String, parentId: String?, index: Int): List<Mutation>? {
    val l = customList(r, id) ?: return null
    if (index < 0 || !canMoveList(r, id, parentId)) return null
    val siblings = liveLists(r, parentId)
    val at = minOf(index, siblings.size - if (siblings.any { it.id == l.id }) 1 else 0)
    if (l.parent_id.ifEmpty { null } == parentId && siblings.indexOfFirst { it.id == l.id } == at) return null
    val drop = keyForDrop(siblings.map { Keyed(it.id, it.sort_key) }, id, index)
    val out = arrayListOf(moveList(l, parentId, drop.sortKey))
    if (drop is DropKeys.Rebalance) {
        val byId = siblings.associateBy { it.id }
        for (c in drop.changed) {
            val s = byId[c.id] ?: continue
            out.add(moveList(s, s.parent_id.ifEmpty { null }, c.sortKey))
        }
    }
    return out
}
