package com.todopia.feature.account

import android.content.Context
import android.content.SharedPreferences
import androidx.core.content.edit

/** Which sessions a sign-out ends: this device's, or every device's (`signout` / `signout-all`). */
enum class SignOutKind(val key: String) {
    This("this"),
    All("all")
}

/**
 * A sign-out whose server call has not been confirmed (ADR 0003): the local part is already done, so the [token] is
 * kept here, and only here, until the server answers. The next start repeats the call.
 */
data class PendingSignOut(val kind: SignOutKind, val token: String) {
    override fun toString(): String = "PendingSignOut(kind=$kind, token=<redacted>)"
}

/** The unconfirmed sign-outs (several may wait if the device was offline through more than one). */
interface PendingSignOutStore {
    fun all(): List<PendingSignOut>

    fun add(pending: PendingSignOut)

    fun remove(pending: PendingSignOut)
}

/** The PKCE verifier of the OAuth sign-in in flight and when it started. */
data class PendingOAuth(val verifier: String, val startedAtMillis: Long) {
    override fun toString(): String = "PendingOAuth(startedAtMillis=$startedAtMillis, verifier=<redacted>)"
}

/** The one OAuth flow in flight: the app accepts a redirect only while it holds a verifier, and only once. */
interface PendingOAuthStore {
    fun save(pending: PendingOAuth)

    /** Returns the pending flow and forgets it, so a redirect works once. */
    fun take(): PendingOAuth?

    fun clear()
}

/**
 * Whose data the device's local database holds (the web's `tp.dataOwner`). It survives a lost session, so a different
 * user signing in afterwards still triggers the wipe; it is removed only once the data is gone.
 */
interface DataOwnerStore {
    fun get(): String?

    fun set(userId: String)

    fun clear()
}

/** [DataOwnerStore] value after a failed wipe: the database may hold rows of several users, so every sign-in wipes. */
const val UNKNOWN_OWNER = "unknown"

/** The three small stores of [AccountController]. */
interface AccountStores {
    val signOut: PendingSignOutStore
    val oauth: PendingOAuthStore
    val owner: DataOwnerStore
}

/**
 * [AccountStores] in the app's private preferences (excluded from backups like the session: the app's
 * `data_extraction_rules.xml` excludes every shared preference). Writes are committed: they are tiny, and a pending
 * sign-out or verifier must survive the process dying right after.
 */
class PrefsAccountStores(context: Context) : AccountStores {
    private val prefs: SharedPreferences = context.applicationContext.getSharedPreferences(FILE, Context.MODE_PRIVATE)

    override val signOut: PendingSignOutStore = object : PendingSignOutStore {
        override fun all(): List<PendingSignOut> =
            prefs.getStringSet(KEY_SIGN_OUTS, null).orEmpty().mapNotNull(::decode)

        override fun add(pending: PendingSignOut) = update { it.add(encode(pending)) }

        override fun remove(pending: PendingSignOut) = update { it.remove(encode(pending)) }

        private fun update(change: (MutableSet<String>) -> Unit) {
            // The set `getStringSet` returns must not be modified: copy it.
            val next = HashSet(prefs.getStringSet(KEY_SIGN_OUTS, null).orEmpty())
            change(next)
            prefs.edit(commit = true) {
                if (next.isEmpty()) remove(KEY_SIGN_OUTS) else putStringSet(KEY_SIGN_OUTS, next)
            }
        }

        // A token is base64url, so ':' never occurs in it.
        private fun encode(p: PendingSignOut) = "${p.kind.key}:${p.token}"

        private fun decode(raw: String): PendingSignOut? {
            val at = raw.indexOf(':')
            val kind = SignOutKind.entries.firstOrNull { at > 0 && it.key == raw.substring(0, at) } ?: return null
            return PendingSignOut(kind, raw.substring(at + 1)).takeIf { it.token.isNotEmpty() }
        }
    }

    override val oauth: PendingOAuthStore = object : PendingOAuthStore {
        override fun save(pending: PendingOAuth) {
            prefs.edit(commit = true) {
                putString(KEY_VERIFIER, pending.verifier)
                putLong(KEY_STARTED, pending.startedAtMillis)
            }
        }

        override fun take(): PendingOAuth? {
            val verifier = prefs.getString(KEY_VERIFIER, null)
            val started = prefs.getLong(KEY_STARTED, 0L)
            clear()
            return verifier?.let { PendingOAuth(it, started) }
        }

        override fun clear() {
            prefs.edit(commit = true) {
                remove(KEY_VERIFIER)
                remove(KEY_STARTED)
            }
        }
    }

    override val owner: DataOwnerStore = object : DataOwnerStore {
        override fun get(): String? = prefs.getString(KEY_OWNER, null)

        override fun set(userId: String) = prefs.edit(commit = true) { putString(KEY_OWNER, userId) }

        override fun clear() = prefs.edit(commit = true) { remove(KEY_OWNER) }
    }

    private companion object {
        const val FILE = "account_flow"
        const val KEY_SIGN_OUTS = "pending_sign_outs"
        const val KEY_VERIFIER = "oauth_verifier"
        const val KEY_STARTED = "oauth_started"
        const val KEY_OWNER = "data_owner"
    }
}
