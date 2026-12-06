// Port of the row and mutation builders of web/test/sync-fixtures.ts.
package com.todopia.sync

import com.squareup.wire.FieldMask
import java.time.Instant
import todopia.sync.v1.Attachment
import todopia.sync.v1.Entitlement
import todopia.sync.v1.EntityKind
import todopia.sync.v1.List as PbList
import todopia.sync.v1.ListKind
import todopia.sync.v1.Mutation
import todopia.sync.v1.Op
import todopia.sync.v1.Plan
import todopia.sync.v1.Tag
import todopia.sync.v1.Task
import todopia.sync.v1.TaskTag
import todopia.sync.v1.UserSettings

const val WS = "01900000-0000-7000-8000-00000000aaaa"
const val USER = "01900000-0000-7000-8000-00000000bbbb"

fun ts(ms: Long): Instant = Instant.ofEpochMilli(ms)

fun task(id: String, title: String = "", listId: String = "inbox"): Task =
    Task(id = id, workspace_id = WS, list_id = listId, title = title, sort_key = "a")

fun list(id: String, name: String = "", parent: String = ""): PbList = PbList(
    id = id,
    workspace_id = WS,
    name = name,
    parent_id = parent,
    sort_key = "a",
    kind = ListKind.LIST_KIND_CUSTOM
)

fun tag(id: String, name: String = ""): Tag = Tag(id = id, workspace_id = WS, name = name, sort_key = "a")

fun taskTag(taskId: String, tagId: String): TaskTag =
    TaskTag(id = "$taskId:$tagId", workspace_id = WS, task_id = taskId, tag_id = tagId)

fun settings(id: String, userId: String = USER): UserSettings =
    UserSettings(id = id, workspace_id = WS, user_id = userId)

fun attachment(id: String, taskId: String = "t1"): Attachment =
    Attachment(id = id, workspace_id = WS, task_id = taskId, name = "a.pdf", size_bytes = 5, referenced = true)

/** The account's entitlement row (ADR 0064); [until] null is no end. */
fun entitlement(plan: Plan, until: Instant?, userId: String = USER): Entitlement =
    Entitlement(id = userId, workspace_id = WS, user_id = userId, plan = plan, access_until = until)

/** A mutation; the entity kind follows the patch unless [entity] says otherwise (TASK without either). */
fun mut(
    clientMutId: String,
    op: Op,
    id: String,
    patch: Row? = null,
    paths: List<String>? = null,
    batch: String = "",
    entity: EntityKind? = null
): Mutation = Mutation(
    client_mut_id = clientMutId,
    entity = entity ?: patch?.let { Rows.kindOf(it).entity } ?: EntityKind.ENTITY_KIND_TASK,
    id = id,
    op = op,
    mask = paths?.let { FieldMask(it) },
    trash_batch_id = batch,
    list = patch as? PbList,
    task = patch as? Task,
    tag = patch as? Tag,
    task_tag = patch as? TaskTag,
    user_settings = patch as? UserSettings,
    attachment = patch as? Attachment,
    entitlement = patch as? Entitlement
)
