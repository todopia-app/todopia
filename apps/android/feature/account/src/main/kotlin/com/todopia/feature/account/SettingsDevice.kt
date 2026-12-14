// The device sections of the settings screen (spec §8.3, §10): the lock-screen capture's switches and tile, and About.
package com.todopia.feature.account

import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import com.todopia.ui.Chip
import com.todopia.ui.Text
import com.todopia.ui.theme.Dope

/**
 * The lock-screen capture's current state (`CaptureSettings` and the platform, read by the app): [addTileAvailable] is
 * false where the platform cannot offer the tile (below Android 13), which hides that row; [notification] is the ongoing
 * "New task" notification (off by default); [withoutUnlocking] is "Capture without unlocking" (on by default).
 */
@Immutable
data class CaptureSettingsState(
    val addTileAvailable: Boolean = true,
    val notification: Boolean = false,
    val withoutUnlocking: Boolean = true
)

/** Lock screen and widgets: add the tile, the ongoing notification, capture without unlocking. */
@Composable
internal fun LockScreenSection(state: CaptureSettingsState, actions: SettingsActions) {
    SettingsGroup(null) {
        if (state.addTileAvailable) {
            val label = stringResource(R.string.settings_add_tile)
            SettingsRow(label, hint = stringResource(R.string.settings_add_tile_hint)) {
                Chip(
                    onClick = actions::requestAddTile,
                    modifier = Modifier.semantics { contentDescription = label }
                ) { Text(stringResource(R.string.settings_add)) }
            }
            RowDivider()
        }
        SwitchRow(
            stringResource(R.string.settings_capture_notification),
            state.notification,
            actions::setCaptureNotification,
            hint = stringResource(R.string.settings_capture_notification_hint)
        )
        RowDivider()
        SwitchRow(
            stringResource(R.string.settings_capture_unlock),
            state.withoutUnlocking,
            actions::setCaptureWithoutUnlocking,
            hint = stringResource(R.string.settings_capture_unlock_hint)
        )
    }
}

/** About: the app's version, "AI assistants", the legal pages and the error journal (every build: the owner's phone runs the release one). */
@Composable
internal fun AboutSection(version: String, openErrorJournal: () -> Unit, openPage: (String) -> Unit) {
    SettingsGroup(null) {
        SettingsRow(stringResource(R.string.settings_version)) {
            Text(version, color = Dope.colors.mutedForeground)
        }
        RowDivider()
        ActionRow(stringResource(R.string.settings_ai_assistants), { openPage(LegalPages.AI) })
        RowDivider()
        ActionRow(stringResource(R.string.settings_privacy), { openPage(LegalPages.PRIVACY) })
        RowDivider()
        ActionRow(stringResource(R.string.settings_terms), { openPage(LegalPages.TERMS) })
        RowDivider()
        ActionRow(stringResource(R.string.settings_error_journal), openErrorJournal)
    }
}
