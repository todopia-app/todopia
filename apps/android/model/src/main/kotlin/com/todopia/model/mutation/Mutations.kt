// The Mutation shapes every builder makes. Port of the generic builders of web/src/lib/model/task-update.ts
// (`updateTask`) and of the `update` helpers of list.ts, tag.ts, settings.ts.
package com.todopia.model.mutation

import com.squareup.wire.FieldMask
import todopia.sync.v1.EntityKind
import todopia.sync.v1.List as PbList
import todopia.sync.v1.Mutation
import todopia.sync.v1.Op
import todopia.sync.v1.Tag
import todopia.sync.v1.Task
import todopia.sync.v1.TaskTag
import todopia.sync.v1.UserSettings

// Like every builder here these leave `client_mut_id` empty, and a DELETE its `trash_batch_id`: the command runner
// stamps both (a fresh UUIDv7 each). A RESTORE or batch PURGE names the batch it acts on, which the builder knows.

/** One UPDATE of a task, built field by field: each [set] edits the patch row and masks the paths it writes. */
class TaskPatch internal constructor(private val id: String) {
    private var row: Task = Task(id = id)
    private val masked = LinkedHashSet<String>()

    /** The patch row so far. */
    val task: Task get() = row

    /** The mask paths so far, in the order written. */
    val paths: List<String> get() = masked.toList()

    /** Edits the patch row with [edit] (a `copy`) and masks [paths]. */
    fun set(vararg paths: String, edit: Task.() -> Task) {
        write(edit)
        mask(*paths)
    }

    /** Edits the patch row without masking it: the server ignores what the mask leaves out. */
    fun write(edit: Task.() -> Task) {
        row = row.edit()
    }

    /** Masks [paths] (a row field written by [write]). */
    fun mask(vararg paths: String) {
        masked.addAll(paths)
    }

    internal fun toMutation(): Mutation = Mutation(
        id = id,
        entity = EntityKind.ENTITY_KIND_TASK,
        op = Op.OP_UPDATE,
        mask = FieldMask(masked.toList()),
        task = row
    )
}

/** One UPDATE of [task]: what [fill] writes under its mask (a [fill] that masks nothing is a bug and throws). */
fun updateTask(task: Task, fill: TaskPatch.() -> Unit): Mutation {
    val p = TaskPatch(task.id)
    p.fill()
    check(p.paths.isNotEmpty()) { "an UPDATE of ${task.id} with an empty mask" }
    return p.toMutation()
}

internal fun listUpdate(id: String, row: PbList, paths: List<String>) = Mutation(
    id = id,
    entity = EntityKind.ENTITY_KIND_LIST,
    op = Op.OP_UPDATE,
    mask = FieldMask(paths),
    list = row
)

internal fun tagUpdate(id: String, row: Tag, paths: List<String>) = Mutation(
    id = id,
    entity = EntityKind.ENTITY_KIND_TAG,
    op = Op.OP_UPDATE,
    mask = FieldMask(paths),
    tag = row
)

internal fun settingsUpdate(id: String, row: UserSettings, paths: List<String>) = Mutation(
    id = id,
    entity = EntityKind.ENTITY_KIND_USER_SETTINGS,
    op = Op.OP_UPDATE,
    mask = FieldMask(paths),
    user_settings = row
)

internal fun taskTagCreate(row: TaskTag) = Mutation(
    id = row.id,
    entity = EntityKind.ENTITY_KIND_TASK_TAG,
    op = Op.OP_CREATE,
    mask = FieldMask(listOf("task_id", "tag_id")),
    task_tag = row
)

/** A soft delete (trash) of one row; the runner gives it its batch. */
internal fun deleteOf(entity: EntityKind, id: String) = Mutation(id = id, entity = entity, op = Op.OP_DELETE)

/** The mask paths of a mutation (empty without a mask). */
val Mutation.paths: List<String> get() = mask?.paths.orEmpty()
