package com.todopia.sync

import todopia.sync.v1.Attachment
import todopia.sync.v1.Entitlement
import todopia.sync.v1.List as PbList
import todopia.sync.v1.Mutation
import todopia.sync.v1.RejectCode
import todopia.sync.v1.Tag
import todopia.sync.v1.Task
import todopia.sync.v1.TaskTag
import todopia.sync.v1.UserSettings

/**
 * The visible state (confirmed rows with the pending mutations rebased on top). Main thread only: the maps are the
 * engine's own and change in place on the next apply, so a reader copies what it keeps. Trashed rows are included
 * (`deleted_at` set; the bootstrap sends the whole trash, ADR 0016): selectors filter them.
 */
interface StoreReader {
    val lists: Map<String, PbList>
    val tasks: Map<String, Task>
    val tags: Map<String, Tag>
    val taskTags: Map<String, TaskTag>
    val attachments: Map<String, Attachment>

    /** The signed-in user's settings row; null until the bootstrap delivered it. */
    val settings: UserSettings?

    /**
     * The signed-in account's entitlement (ADR 0064); null until the bootstrap delivered it, and for a store without
     * one (read as "can edit", [accessOf]).
     */
    fun entitlement(): Entitlement? = null

    /** Bumps on every visible change of that kind (a memo key for selectors). */
    fun revision(kind: Kind): Long

    /** Called on the main thread once per apply that changed the visible state. Close to unsubscribe. */
    fun addListener(listener: (StoreChange) -> Unit): AutoCloseable
}

/**
 * The ids whose visible state changed in one apply, per kind: created, removed (purged, or gone from a bootstrap)
 * or with a field different. A trashed row is a changed row. Only kinds with a change are present.
 */
data class StoreChange(val ids: Map<Kind, Set<String>>) {
    operator fun get(kind: Kind): Set<String> = ids[kind].orEmpty()
}

/**
 * A mutation the server refused, after its rollback. PAYMENT_REQUIRED is never one: such a mutation is held in the
 * outbox (`Engine.held`) and sent again once the account can edit.
 */
data class Rejection(val mutation: Mutation, val code: RejectCode, val message: String)
