package com.todopia.sync

/**
 * What the sync link is doing (the web's `SyncStatus`, refined with the halts the web reports by callbacks). The
 * three halts stay until `Engine.start()` is called again.
 */
sealed interface SyncStatus {
    /** Not connected: stopped, no network, paused in the background, or between attempts. */
    data object Offline : SyncStatus

    /** Opening a link (and fetching a bootstrap when one is needed). */
    data object Connecting : SyncStatus

    /** Connected; catching up, or delivering local changes the server has not confirmed yet (the web's `syncing`). */
    data object CatchingUp : SyncStatus

    /** Connected, caught up, and nothing pending (outbox, acked-awaiting-delta and the push in flight all empty). */
    data object Synced : SyncStatus

    /** HTTP 401 or close 4401: the session is gone; sign in again. */
    data object SessionLost : SyncStatus

    /** The server needs a newer client (UpgradeRequired, or HTTP 426). */
    data class UpgradeRequired(val minProtocolVersion: Int) : SyncStatus

    /** HTTP 403 / 404 or close 1008 "forbidden": not a member of the workspace, or it does not exist. */
    data class Forbidden(val httpStatus: Int) : SyncStatus
}

/** A halt: the link stays down until `Engine.start()` is called again. */
internal val SyncStatus.isHalt: Boolean
    get() = this is SyncStatus.SessionLost || this is SyncStatus.UpgradeRequired || this is SyncStatus.Forbidden
