package com.todopia.app.wiring

import android.content.Context
import android.content.SharedPreferences
import androidx.core.content.edit
import com.todopia.auth.SessionStore
import com.todopia.auth.StoredAccount

/**
 * The signed-in account in the app's private preferences. Excluded from backups and device transfer
 * (res/xml/data_extraction_rules.xml), so the bearer never leaves the device (ADR 0044).
 */
class PrefsSessionStore(context: Context) : SessionStore {
    private val prefs: SharedPreferences = context.getSharedPreferences(FILE, Context.MODE_PRIVATE)

    override fun load(): StoredAccount? {
        val token = prefs.getString(KEY_TOKEN, null) ?: return null
        val userId = prefs.getString(KEY_USER, null) ?: return null
        val workspaceId = prefs.getString(KEY_WORKSPACE, null) ?: return null
        val email = prefs.getString(KEY_EMAIL, null) ?: ""
        return StoredAccount(token, userId, workspaceId, email)
    }

    override fun save(account: StoredAccount) {
        prefs.edit(commit = true) {
            putString(KEY_TOKEN, account.token)
            putString(KEY_USER, account.userId)
            putString(KEY_WORKSPACE, account.workspaceId)
            putString(KEY_EMAIL, account.email)
        }
    }

    override fun clear() {
        prefs.edit(commit = true) { clear() }
    }

    private companion object {
        const val FILE = "account"
        const val KEY_TOKEN = "token"
        const val KEY_USER = "user_id"
        const val KEY_WORKSPACE = "workspace_id"
        const val KEY_EMAIL = "email"
    }
}
