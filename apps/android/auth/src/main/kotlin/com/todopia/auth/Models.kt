package com.todopia.auth

/**
 * `Me` of the auth API (`meJSON`, server/internal/api/authapi/authapi.go; web `Me`): the signed-in account.
 * `storage_quota` is snake_case on the wire, `workspaceId` camelCase.
 */
data class Me(
    val userId: String,
    val email: String,
    val hasPassword: Boolean,
    val providers: List<String>,
    val workspaceId: String,
    /** The server stores attachments (an object store is configured). */
    val attachments: Boolean,
    /** The user's storage quota in bytes. */
    val storageQuota: Long
)

/** A signed-in session: the bearer [token] (a session, ADR 0044) and its account. */
data class Session(val token: String, val me: Me) {
    /** The part of the session the app keeps between launches. */
    fun toStoredAccount(): StoredAccount = StoredAccount(token, me.userId, me.workspaceId, me.email)

    override fun toString(): String = "Session(me=$me, token=<redacted>)"
}

/** What the app keeps of a signed-in account between launches (see [SessionStore]). */
data class StoredAccount(val token: String, val userId: String, val workspaceId: String, val email: String) {
    override fun toString(): String =
        "StoredAccount(userId=$userId, workspaceId=$workspaceId, email=$email, token=<redacted>)"
}

/**
 * Where the bearer token and the account identity live (private app storage, excluded from backups; the Android
 * implementation is `:app`'s). Calls are plain and may block on disk: call them off the main thread, or keep a cache.
 */
interface SessionStore {
    fun load(): StoredAccount?

    fun save(account: StoredAccount)

    fun clear()
}
