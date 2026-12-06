// Port of apps/android/model/src/main/kotlin/com/todopia/model/tasktag/TaskTag.kt
// web/src/lib/model/task-tag.ts: task-tag link builders (M2c §5.1, ADR 0007). A link is immutable and has no trash
// state: adding a tag is a CREATE, removing it a PURGE; links are never UPDATEd or DELETEd.
public import TPProto
import TPCore

/// The UUIDv5 namespace of link ids: `tasktag.Namespace` in Go (`server/internal/planner/tasktag`). Never change it.
public let taskTagNamespace = "b22bf3e1-46d9-4d64-85c8-2ba2376bf4b2"

/// The id of the link between a task and a tag: UUIDv5 over the 32 raw bytes `task_id || tag_id`, as `tasktag.LinkID`.
/// Throws when either id is not a UUID (every stored id is one; the server's columns are `uuid`).
///
/// Kotlin takes the UUIDv5 function as a parameter (its `:core` `Ids` was not wired when the model landed); TPCore's
/// `Ids.uuidv5` is here, and deterministic, so the builders call it directly.
public func linkId(_ taskId: String, _ tagId: String) throws -> String {
    try Ids.uuidv5(namespace: taskTagNamespace, name: Ids.bytes(taskId) + Ids.bytes(tagId))
}

/// Idempotent on the server: two devices adding the same pair converge on one row.
public func addTag(_ taskId: String, _ tagId: String) throws -> PbMutation {
    var row = PbTaskTag()
    row.id = try linkId(taskId, tagId)
    row.taskID = taskId
    row.tagID = tagId
    return taskTagCreate(row)
}

/// A PURGE of the link, without a patch or a batch.
public func removeTag(_ link: PbTaskTag) -> PbMutation { mutation(id: link.id, entity: .taskTag, op: .purge, paths: nil) }
