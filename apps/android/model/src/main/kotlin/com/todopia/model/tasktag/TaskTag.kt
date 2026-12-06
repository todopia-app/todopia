// Port of web/src/lib/model/task-tag.ts: task-tag link builders (M2c §5.1, ADR 0007). A link is immutable and has no
// trash state: adding a tag is a CREATE, removing it a PURGE; links are never UPDATEd or DELETEd.
package com.todopia.model.tasktag

import com.todopia.model.mutation.taskTagCreate
import todopia.sync.v1.EntityKind
import todopia.sync.v1.Mutation
import todopia.sync.v1.Op
import todopia.sync.v1.TaskTag

/** The UUIDv5 namespace of link ids: `tasktag.Namespace` in Go (`server/internal/planner/tasktag`). Never change it. */
const val TASK_TAG_NAMESPACE = "b22bf3e1-46d9-4d64-85c8-2ba2376bf4b2"

/** UUIDv5 of [data] in the namespace [namespace] (`:core`'s `Ids.uuidv5`; a parameter until the module needing it is wired). */
typealias UuidV5 = (namespace: String, data: ByteArray) -> String

private const val UUID_BYTES = 16

/** The 16 raw bytes of a UUID string. */
internal fun uuidBytes(uuid: String): ByteArray {
    val hex = uuid.replace("-", "")
    require(hex.length == UUID_BYTES * 2) { "not a UUID: $uuid" }
    return ByteArray(UUID_BYTES) { hex.substring(it * 2, it * 2 + 2).toInt(16).toByte() }
}

/** The id of the link between a task and a tag: UUIDv5 over the 32 raw bytes `task_id || tag_id`, as `tasktag.LinkID`. */
fun linkId(taskId: String, tagId: String, uuidv5: UuidV5): String =
    uuidv5(TASK_TAG_NAMESPACE, uuidBytes(taskId) + uuidBytes(tagId))

/** Idempotent on the server: two devices adding the same pair converge on one row. */
fun addTag(taskId: String, tagId: String, uuidv5: UuidV5): Mutation =
    taskTagCreate(TaskTag(id = linkId(taskId, tagId, uuidv5), task_id = taskId, tag_id = tagId))

/** A PURGE of the link, without a patch or a batch. */
fun removeTag(link: TaskTag): Mutation =
    Mutation(id = link.id, entity = EntityKind.ENTITY_KIND_TASK_TAG, op = Op.OP_PURGE)
