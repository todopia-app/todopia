// Port of the KINDS table of web/src/lib/sync/rebase.ts.
package com.todopia.sync

import todopia.sync.v1.EntityKind

/**
 * The entity kinds this build understands. [wireName] is the kind's name in the stored kind set (meta `kinds:<ws>`,
 * the web's `Kind`); [immutable] kinds (a link, an attachment, the entitlement) are never UPDATEd by a client (the
 * server rejects it, so rebase leaves them unchanged); [trashable] kinds carry `deleted_at` / `trash_batch_id`.
 */
enum class Kind(
    val entity: EntityKind,
    val wireName: String,
    internal val immutable: Boolean = false,
    internal val trashable: Boolean = false
) {
    LIST(EntityKind.ENTITY_KIND_LIST, "list", trashable = true),
    TASK(EntityKind.ENTITY_KIND_TASK, "task", trashable = true),
    TAG(EntityKind.ENTITY_KIND_TAG, "tag", trashable = true),
    TASK_TAG(EntityKind.ENTITY_KIND_TASK_TAG, "task_tag", immutable = true),
    USER_SETTINGS(EntityKind.ENTITY_KIND_USER_SETTINGS, "user_settings"),

    // A client only CREATEs an attachment; every other field is the server's (M5d, ADR 0022).
    ATTACHMENT(EntityKind.ENTITY_KIND_ATTACHMENT, "attachment", immutable = true),

    // One row per account, written only by the server; a client never mutates it (billing, ADR 0064).
    ENTITLEMENT(EntityKind.ENTITY_KIND_ENTITLEMENT, "entitlement", immutable = true)
    ;

    companion object {
        private val byEntity = entries.associateBy { it.entity }

        /** The kind of a wire `EntityKind`; null for one this build does not know. */
        fun of(entity: EntityKind): Kind? = byEntity[entity]

        /**
         * What meta `kinds:<ws>` stores and compares (the web's `SNAPSHOT_SHAPE`): the sorted kind set plus `+trash`
         * (ADR 0016: the snapshot carries every trashed row). A stored value that differs re-bootstraps.
         */
        val SNAPSHOT_SHAPE: String = entries.map { it.wireName }.sorted().joinToString(",") + "+trash"
    }
}
