// The per-kind row accessors that web/src/lib/sync/rebase.ts and engine.ts derive from the protobuf schema. Written
// by hand (no reflection): a new entity kind adds its arm to every `when` below.
package com.todopia.sync

import com.squareup.wire.Message
import com.squareup.wire.ProtoAdapter
import java.time.Instant
import todopia.sync.v1.Attachment
import todopia.sync.v1.Change
import todopia.sync.v1.Entitlement
import todopia.sync.v1.List as PbList
import todopia.sync.v1.Mutation
import todopia.sync.v1.Snapshot
import todopia.sync.v1.Tag
import todopia.sync.v1.Task
import todopia.sync.v1.TaskTag
import todopia.sync.v1.UserSettings

/** A row of any entity kind: one of the seven generated entity messages. */
typealias Row = Message<*, *>

internal object Rows {
    fun id(row: Row): String = when (row) {
        is PbList -> row.id
        is Task -> row.id
        is Tag -> row.id
        is TaskTag -> row.id
        is UserSettings -> row.id
        is Attachment -> row.id
        is Entitlement -> row.id
        else -> error("not an entity: ${row::class.simpleName}")
    }

    fun workspaceId(row: Row): String = when (row) {
        is PbList -> row.workspace_id
        is Task -> row.workspace_id
        is Tag -> row.workspace_id
        is TaskTag -> row.workspace_id
        is UserSettings -> row.workspace_id
        is Attachment -> row.workspace_id
        is Entitlement -> row.workspace_id
        else -> error("not an entity: ${row::class.simpleName}")
    }

    fun kindOf(row: Row): Kind = when (row) {
        is PbList -> Kind.LIST
        is Task -> Kind.TASK
        is Tag -> Kind.TAG
        is TaskTag -> Kind.TASK_TAG
        is UserSettings -> Kind.USER_SETTINGS
        is Attachment -> Kind.ATTACHMENT
        is Entitlement -> Kind.ENTITLEMENT
        else -> error("not an entity: ${row::class.simpleName}")
    }

    fun deletedAt(row: Row): Instant? = when (row) {
        is PbList -> row.deleted_at
        is Task -> row.deleted_at
        is Tag -> row.deleted_at
        else -> null
    }

    /** The trash batch of a row; "" for a live row or a kind without trash fields (the web's `batchOf`). */
    fun batchOf(row: Row?): String = when (row) {
        is PbList -> if (row.deleted_at != null) row.trash_batch_id else ""
        is Task -> if (row.deleted_at != null) row.trash_batch_id else ""
        is Tag -> if (row.deleted_at != null) row.trash_batch_id else ""
        else -> ""
    }

    fun trashed(row: Row): Boolean = deletedAt(row) != null

    /** [row] moved to the trash at [at] in [batch]; only for trashable kinds. */
    fun trash(row: Row, at: Instant, batch: String): Row = when (row) {
        is PbList -> row.copy(deleted_at = at, trash_batch_id = batch)
        is Task -> row.copy(deleted_at = at, trash_batch_id = batch)
        is Tag -> row.copy(deleted_at = at, trash_batch_id = batch)
        else -> row
    }

    /** [row] out of the trash. */
    fun restore(row: Row): Row = when (row) {
        is PbList -> row.copy(deleted_at = null, trash_batch_id = "")
        is Task -> row.copy(deleted_at = null, trash_batch_id = "")
        is Tag -> row.copy(deleted_at = null, trash_batch_id = "")
        else -> row
    }

    /** The mutation's `patch` arm, whatever kind it is; null when none is set. */
    fun patchOf(m: Mutation): Row? =
        m.list ?: m.task ?: m.tag ?: m.task_tag ?: m.user_settings ?: m.attachment ?: m.entitlement

    /** The change's `row` arm; null on a PURGE. */
    fun rowOf(c: Change): Row? =
        c.list ?: c.task ?: c.tag ?: c.task_tag ?: c.user_settings ?: c.attachment ?: c.entitlement

    fun snapshotRows(s: Snapshot, kind: Kind): kotlin.collections.List<Row> = when (kind) {
        Kind.LIST -> s.lists
        Kind.TASK -> s.tasks
        Kind.TAG -> s.tags
        Kind.TASK_TAG -> s.task_tags
        Kind.USER_SETTINGS -> s.user_settings
        Kind.ATTACHMENT -> s.attachments
        Kind.ENTITLEMENT -> s.entitlements
    }

    @Suppress("UNCHECKED_CAST")
    fun adapter(kind: Kind): ProtoAdapter<Row> = when (kind) {
        Kind.LIST -> PbList.ADAPTER
        Kind.TASK -> Task.ADAPTER
        Kind.TAG -> Tag.ADAPTER
        Kind.TASK_TAG -> TaskTag.ADAPTER
        Kind.USER_SETTINGS -> UserSettings.ADAPTER
        Kind.ATTACHMENT -> Attachment.ADAPTER
        Kind.ENTITLEMENT -> Entitlement.ADAPTER
    } as ProtoAdapter<Row>

    fun encode(kind: Kind, row: Row): ByteArray = adapter(kind).encode(row)

    fun decode(kind: Kind, bytes: ByteArray): Row = adapter(kind).decode(bytes)
}
