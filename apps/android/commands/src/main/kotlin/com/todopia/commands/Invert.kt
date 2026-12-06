// Port of web/src/lib/commands/invert.ts (spec M1c §2.3, ADR 0004): the inverse of a step is computed from the visible
// pre-image of the entities it touches, walking the mutations in order over a scratch overlay advanced with the sync
// layer's pure `rebase`. Inverses carry an empty `client_mut_id`: the runner gives every mutation a fresh identity
// when it applies a step.
package com.todopia.appmands

import com.squareup.wire.FieldMask
import com.todopia.model.store.PlannerReader
import com.todopia.sync.Rebase
import com.todopia.sync.Row
import todopia.sync.v1.EntityKind
import todopia.sync.v1.List as PbList
import todopia.sync.v1.Mutation
import todopia.sync.v1.Op
import todopia.sync.v1.Tag
import todopia.sync.v1.Task
import todopia.sync.v1.TaskTag
import todopia.sync.v1.UserSettings

/**
 * Client-settable fields on CREATE (mirror of `server/internal/sync/entity/{task,list,tag,task_tag}.go`). Everything
 * else is server-owned and never sent: task `id, workspace_id, completed_at, created_at, updated_at, deleted_at,
 * trash_batch_id`; list and tag the same without `completed_at`; link `id, workspace_id, created_at, updated_at`.
 */
internal val TASK_CREATE_FIELDS: List<String> = listOf(
    "list_id", "parent_task_id", "title", "description_md", "status", "priority", "sort_key", "schedule_kind",
    "start_date", "end_date", "start_at", "end_at", "tz", "rrule", "repeat_mode", "exdates", "reminders",
    "header_sort_key", "cover"
)
internal val LIST_CREATE_FIELDS: List<String> = listOf("parent_id", "name", "color", "emoji", "sort_key", "kind")
internal val TAG_CREATE_FIELDS: List<String> = listOf("name", "color", "sort_key")
internal val TASK_TAG_CREATE_FIELDS: List<String> = listOf("task_id", "tag_id")

/**
 * The kinds the runner inverts; a mutation of any other kind (an attachment: `attachment.create` is no undo step,
 * M5d A22) has no inverse. [link]s (ADR 0007) have no trash state and are immutable: only CREATE and PURGE invert.
 * The server accepts only an UPDATE of a settings row, so it has no create fields.
 */
private enum class Invertible(val entity: EntityKind, val createFields: List<String>, val link: Boolean = false) {
    TASK(EntityKind.ENTITY_KIND_TASK, TASK_CREATE_FIELDS),
    LIST(EntityKind.ENTITY_KIND_LIST, LIST_CREATE_FIELDS),
    TAG(EntityKind.ENTITY_KIND_TAG, TAG_CREATE_FIELDS),
    TASK_TAG(EntityKind.ENTITY_KIND_TASK_TAG, TASK_TAG_CREATE_FIELDS, link = true),
    USER_SETTINGS(EntityKind.ENTITY_KIND_USER_SETTINGS, emptyList());

    fun read(pre: PlannerReader, id: String): Row? = when (this) {
        TASK -> pre.tasks[id]
        LIST -> pre.lists[id]
        TAG -> pre.tags[id]
        TASK_TAG -> pre.taskTags[id]
        USER_SETTINGS -> pre.settings?.takeIf { it.id == id }
    }

    /** An empty row of this kind with only [id]: what a patch is built on. */
    fun empty(id: String): Row = when (this) {
        TASK -> Task(id = id)
        LIST -> PbList(id = id)
        TAG -> Tag(id = id)
        TASK_TAG -> TaskTag(id = id)
        USER_SETTINGS -> UserSettings(id = id)
    }

    companion object {
        private val byEntity = entries.associateBy { it.entity }

        fun of(entity: EntityKind): Invertible? = byEntity[entity]
    }
}

/** The mutation with [row] as its patch (the oneof arm of the row's kind). */
private fun Mutation.withPatch(row: Row): Mutation = when (row) {
    is Task -> copy(task = row)
    is PbList -> copy(list = row)
    is Tag -> copy(tag = row)
    is TaskTag -> copy(task_tag = row)
    is UserSettings -> copy(user_settings = row)
    else -> error("not an invertible row: ${row::class.simpleName}")
}

private fun deletedAt(row: Row): java.time.Instant? = when (row) {
    is Task -> row.deleted_at
    is PbList -> row.deleted_at
    is Tag -> row.deleted_at
    else -> null
}

private fun batchOf(row: Row): String = when (row) {
    is Task -> row.trash_batch_id
    is PbList -> row.trash_batch_id
    is Tag -> row.trash_batch_id
    else -> ""
}

/**
 * A patch of [k]'s kind with only `id` and [p]'s values of [paths] (unset stays unset): the masked fields of the
 * pre-image laid over an empty row by the sync layer's own UPDATE rule. A link is immutable there, so its two create
 * fields are copied by hand.
 */
private fun patchFrom(k: Invertible, p: Row, id: String, paths: List<String>): Row {
    if (p is TaskTag) return TaskTag(id = id, task_id = p.task_id, tag_id = p.tag_id)
    val lay = Mutation(id = id, entity = k.entity, op = Op.OP_UPDATE, mask = FieldMask(paths)).withPatch(p)
    return checkNotNull(Rebase.rebase(k.empty(id), listOf(lay)))
}

private fun invertOne(k: Invertible, m: Mutation, p: Row?): Mutation? {
    val base = Mutation(client_mut_id = "", id = m.id, entity = m.entity)
    return when (m.op) {
        // A link id is deterministic and its CREATE idempotent (ADR 0007): over an existing link it changes nothing,
        // and a PURGE would remove a link the user had before the step.
        Op.OP_CREATE -> if (k.link && p != null) null else base.copy(op = Op.OP_PURGE)

        // The server reads only masked fields on create; a done task's `completed_at` is set again by its Normalize.
        Op.OP_PURGE -> p?.let {
            base.copy(op = Op.OP_CREATE, mask = FieldMask(k.createFields))
                .withPatch(patchFrom(k, it, m.id, k.createFields))
        }

        Op.OP_UPDATE -> {
            val mask = m.mask
            if (k.link || p == null || deletedAt(p) != null || mask == null) {
                null
            } else {
                base.copy(op = Op.OP_UPDATE, mask = FieldMask(mask.paths)).withPatch(patchFrom(k, p, m.id, mask.paths))
            }
        }

        Op.OP_DELETE -> if (k.link || p == null || deletedAt(p) != null) {
            null
        } else {
            base.copy(op = Op.OP_RESTORE, trash_batch_id = m.trash_batch_id)
        }

        Op.OP_RESTORE -> if (k.link || p == null || deletedAt(p) == null || batchOf(p) != m.trash_batch_id) {
            null
        } else {
            base.copy(op = Op.OP_DELETE, trash_batch_id = m.trash_batch_id)
        }

        Op.OP_UNSPECIFIED -> null
    }
}

/**
 * The inverse of one step, in reverse order. Each mutation is inverted against the overlay (pre-image plus the step's
 * earlier mutations; a row trashed in a batch an earlier RESTORE of the step brought back reads as restored); a
 * mutation without an inverse (missing target, UPDATE / DELETE of a trashed entity, RESTORE of a live one or of
 * another batch, anything but CREATE / PURGE of a link, an unknown kind) contributes none. [muts] must already carry
 * their final `trash_batch_id`s: a DELETE's inverse RESTOREs that batch.
 */
internal fun invertStep(muts: List<Mutation>, pre: PlannerReader): List<Mutation> {
    val overlay = HashMap<String, Row?>()
    val inverses = ArrayList<Mutation>()
    // A RESTORE brings its whole batch back (ADR 0016): the batch id -> that RESTORE, so a later mutation of another
    // row of the batch sees it live and gets its inverse (M5a: `restoreStep`'s backlog UPDATEs of the restored subtree).
    val restored = HashMap<String, Mutation>()
    for (m in muts) {
        val k = Invertible.of(m.entity) ?: continue
        val key = "${m.entity.value}:${m.id}"
        var p: Row? = if (overlay.containsKey(key)) overlay[key] else k.read(pre, m.id)
        val cur = p
        if (cur != null && !k.link && deletedAt(cur) != null) {
            restored[batchOf(cur)]?.let { p = Rebase.rebase(cur, listOf(it)) }
        }
        val inv = invertOne(k, m, p)
        if (inv != null) inverses.add(inv)
        if (inv != null && m.op == Op.OP_RESTORE && m.trash_batch_id.isNotEmpty()) restored[m.trash_batch_id] = m
        overlay[key] = Rebase.rebase(p, listOf(m))
    }
    inverses.reverse()
    return inverses
}
