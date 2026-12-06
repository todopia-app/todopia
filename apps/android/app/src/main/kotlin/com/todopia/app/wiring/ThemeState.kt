package com.todopia.app.wiring

import android.content.Context
import androidx.compose.runtime.MutableState
import androidx.compose.runtime.mutableStateOf
import androidx.compose.ui.graphics.toArgb
import androidx.core.content.edit
import com.todopia.feature.capture.CapturePalette
import com.todopia.ui.theme.ThemeChoice
import com.todopia.ui.theme.ThemeId
import com.todopia.ui.theme.resolveTheme

/**
 * The synced theme choice as the app applies it, cached on the device so a cold start (before the store is loaded,
 * and while signed out) paints the last theme in its first frame, and so the capture window and widgets — which never
 * load the store — draw in it.
 */
class ThemeState(private val context: Context) {
    private val prefs = context.getSharedPreferences(FILE, Context.MODE_PRIVATE)

    val choice: MutableState<ThemeChoice> = mutableStateOf(
        ThemeChoice(
            theme = prefs.getString(KEY_THEME, "") ?: "",
            light = prefs.getString(KEY_LIGHT, "") ?: "",
            dark = prefs.getString(KEY_DARK, "") ?: ""
        )
    )

    /** The synced choice changed (from the store); remembers it and refreshes the capture palette. */
    fun update(next: ThemeChoice, systemDark: Boolean) {
        if (next != choice.value) {
            choice.value = next
            prefs.edit {
                putString(KEY_THEME, next.theme)
                putString(KEY_LIGHT, next.light)
                putString(KEY_DARK, next.dark)
            }
        }
        savePalette(resolveTheme(next, systemDark))
    }

    /** The theme the window shows before Compose draws (the boot background). */
    fun resolved(systemDark: Boolean): ThemeId = resolveTheme(choice.value, systemDark)

    private fun savePalette(theme: ThemeId) {
        if (prefs.getString(KEY_PALETTE_OF, null) == theme.id) return
        val c = theme.tokens.colors
        CapturePalette.save(
            context,
            CapturePalette(
                background = c.background.toArgb(),
                card = c.card.toArgb(),
                foreground = c.foreground.toArgb(),
                muted = c.mutedForeground.toArgb(),
                brand = c.brand.toArgb(),
                brandForeground = c.brandForeground.toArgb(),
                border = c.border.toArgb(),
                cornerRadiusDp = theme.tokens.shapes.radiusCard.value.toInt().coerceAtMost(MAX_CARD_RADIUS_DP),
                dark = c.isDark
            )
        )
        prefs.edit { putString(KEY_PALETTE_OF, theme.id) }
    }

    private companion object {
        const val FILE = "theme"
        const val KEY_THEME = "theme"
        const val KEY_LIGHT = "theme_light"
        const val KEY_DARK = "theme_dark"
        const val KEY_PALETTE_OF = "palette_of"
        const val MAX_CARD_RADIUS_DP = 28
    }
}
