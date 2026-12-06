package com.todopia.app.wiring

import com.todopia.sync.Loaded
import com.todopia.sync.Persistence
import java.util.concurrent.atomic.AtomicReference
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Deferred
import kotlinx.coroutines.async

/**
 * The signed-in account's database, opened and read on the IO thread from the process's first moment, while the main
 * thread is still busy starting the activity: by the time the account is confirmed and its session asks to hydrate,
 * the rows are in memory. The first [load] for [workspaceId] returns that read; everything else is the database's own.
 * Nothing writes the database before a session owns it, and a wipe throws a prepared read away ([PreparedStores]).
 */
internal class PreparedStore(val workspaceId: String, private val db: Persistence, scope: CoroutineScope) :
    Persistence by db {
    @Volatile
    private var read: Deferred<Loaded>? = scope.async { db.load(workspaceId) }

    override suspend fun load(workspaceId: String): Loaded {
        val prepared = read
        read = null
        return if (prepared != null && workspaceId == this.workspaceId) prepared.await() else db.load(workspaceId)
    }
}

/**
 * Hands the [PreparedStore] made at the process's start to the first session of the same workspace, once. A store
 * prepared after a session claimed (the session opened first), or for another workspace, or before a wipe, is closed
 * unused: whichever of the two sides comes second sees the other (both go through [claimed] and the reference).
 */
internal class PreparedStores {
    private val store = AtomicReference<PreparedStore?>(null)

    @Volatile
    private var claimed = false

    /** The IO side: offers [prepared]; it is closed (by [close]) when a session already claimed. */
    fun offer(prepared: PreparedStore, close: (PreparedStore) -> Unit) {
        store.set(prepared)
        if (claimed) store.getAndSet(null)?.let(close)
    }

    /** The main side: the prepared store for [workspaceId], or null (none, too late, another workspace: closed). */
    fun claim(workspaceId: String, close: (PreparedStore) -> Unit): PreparedStore? {
        claimed = true
        val prepared = store.getAndSet(null) ?: return null
        if (prepared.workspaceId == workspaceId) return prepared
        close(prepared)
        return null
    }

    /** A wipe is coming: a prepared read of the rows it deletes must never hydrate a session. The caller closes it. */
    fun discard(): PreparedStore? {
        claimed = true
        return store.getAndSet(null)
    }
}
