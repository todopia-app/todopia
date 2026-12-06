// The settings hub (android settings 2026-12-02, docs/specs/2026-12-02-android-settings-design.md): the sections as one
// card of rows, each with its icon, its current value and a chevron, opening the section's page — the web's
// SettingsScreen.svelte nav (one section at a time) as a phone's list.
package com.todopia.feature.account

import androidx.annotation.StringRes
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.res.stringResource
import com.todopia.model.settings.Preferences
import com.todopia.ui.icons.DopeIcons
import com.todopia.ui.theme.ThemeChoice
import com.todopia.ui.theme.resolveTheme

/** A page of the settings screen; none open is the hub. The order is the hub's. */
enum class SettingsPage(@param:StringRes val title: Int) {
    Appearance(R.string.settings_appearance),
    Calendar(R.string.settings_calendar),
    Tasks(R.string.settings_tasks),
    Reminders(R.string.settings_reminders),
    LockScreen(R.string.settings_lock_screen),
    Account(R.string.settings_account),
    About(R.string.settings_about)
}

private val SettingsPage.icon: ImageVector
    get() = when (this) {
        SettingsPage.Appearance -> DopeIcons.Palette
        SettingsPage.Calendar -> DopeIcons.Calendar
        SettingsPage.Tasks -> DopeIcons.CheckSquare
        SettingsPage.Reminders -> DopeIcons.Bell
        SettingsPage.LockScreen -> DopeIcons.Smartphone
        SettingsPage.Account -> DopeIcons.User
        SettingsPage.About -> DopeIcons.Info
    }

/**
 * The hub: a row per page in [SettingsPage] order, Account only when [email] is a signed-in account's. Values: the
 * theme's name under Single theme (else "Match system"), "Off" on Reminders while notifications are not allowed, the
 * email, the version.
 */
@Composable
internal fun SettingsHub(prefs: Preferences, device: SettingsDevice, email: String?, onPage: (SettingsPage) -> Unit) {
    val choice = ThemeChoice(prefs.theme.theme, prefs.theme.light, prefs.theme.dark)
    val theme = if (choice.theme.isNotEmpty()) {
        resolveTheme(choice, isSystemInDarkTheme()).title
    } else {
        stringResource(R.string.settings_theme_match)
    }
    val remindersOff = device.reminders.notifications == PermissionState.NOT_GRANTED
    val pages = SettingsPage.entries.filter { it != SettingsPage.Account || email != null }
    SettingsGroup(null) {
        pages.forEachIndexed { i, page ->
            if (i > 0) RowDivider()
            val value = when (page) {
                SettingsPage.Appearance -> theme
                SettingsPage.Reminders -> if (remindersOff) stringResource(R.string.settings_reminders_off) else null
                SettingsPage.Account -> email
                SettingsPage.About -> device.version
                else -> null
            }
            NavRow(page.icon, stringResource(page.title), value, { onPage(page) })
        }
    }
}
