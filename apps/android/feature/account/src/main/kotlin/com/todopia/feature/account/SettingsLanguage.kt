// The app's language on this device (owner 2026-11-25): the system's, or one the app ships. Not a synced preference:
// the web has one language, and the choice is the platform's (Android 13+ keeps it per app and shows it in the system's
// App languages too); the app reads and sets it through [SettingsActions.setLanguage].
package com.todopia.feature.account

import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.ui.res.stringResource
import java.util.Locale

/**
 * The language row's state: [available] is false where the platform has no per-app language (below Android 13), which
 * hides the group; [current] is the chosen language's tag, `""` for the system's; [languages] are the tags the app
 * ships, in the order offered.
 */
@Immutable
data class LanguageState(
    val available: Boolean = false,
    val current: String = "",
    val languages: List<String> = emptyList()
)

/** A language's name in itself ("English", "Русский"): read by those who cannot read the current one. */
internal fun languageName(tag: String): String {
    val locale = Locale.forLanguageTag(tag)
    return locale.getDisplayName(locale).replaceFirstChar { it.titlecase(locale) }
}

/** App language, a row of Appearance (owner 2026-12-02); nothing where the platform has no per-app language. */
@Composable
internal fun LanguageRow(state: LanguageState, onSelect: (String) -> Unit) {
    if (!state.available) return
    val label = stringResource(R.string.settings_app_language)
    val choices = listOf(Choice("", stringResource(R.string.settings_language_system))) +
        state.languages.map { Choice(it, languageName(it)) }
    // A tag the app no longer ships (or a regional one the system picked) shows as itself, marked by nothing.
    val current = choices.firstOrNull { it.value == state.current }?.label ?: languageName(state.current)
    SettingsRow(label) {
        ChoiceChip(label, current, choices, state.current, onSelect)
    }
}
