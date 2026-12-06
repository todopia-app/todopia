// No web twin (the web and iOS follow the synced `app_icon`): the launcher icon's style on this device
// (docs/specs/2026-11-29-app-icons-design.md §5 "Android"), Standard until the user picks a style in Settings → Appearance.
package com.todopia.app.wiring

import android.content.Context
import androidx.core.content.edit
import com.todopia.model.settings.AppIconChoice

/**
 * The launcher icon's style on this device (not synced: a phone's icon changes only by an action on that phone, and the
 * synced `app_icon` serves the web and iOS). Stored by the choice's name; nothing stored, or a name this build does not
 * know, reads as [AppIconChoice.STANDARD], the brand mark of a fresh install.
 */
class LauncherIconPrefs(context: Context) {
    private val prefs = context.getSharedPreferences(FILE, Context.MODE_PRIVATE)

    fun style(): AppIconChoice {
        val stored = prefs.getString(KEY_STYLE, null) ?: return AppIconChoice.STANDARD
        return AppIconChoice.entries.firstOrNull { it.name == stored } ?: AppIconChoice.STANDARD
    }

    fun setStyle(style: AppIconChoice) {
        prefs.edit { putString(KEY_STYLE, style.name) }
    }

    private companion object {
        const val FILE = "launcher_icon"
        const val KEY_STYLE = "style"
    }
}
