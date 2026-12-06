package com.todopia.feature.capture

import android.content.Context
import android.content.res.Configuration
import androidx.annotation.ColorInt
import androidx.core.content.edit

/**
 * The few colours of the capture window, the Quick add widget and the notification: a small cache of the theme the
 * app shows, written by the app ([save]) and read here without Compose or the theme engine. Without a saved palette
 * it is Default Light or Default Dark by the system's night mode.
 */
data class CapturePalette(
    @param:ColorInt val background: Int,
    @param:ColorInt val card: Int,
    @param:ColorInt val foreground: Int,
    @param:ColorInt val muted: Int,
    @param:ColorInt val brand: Int,
    @param:ColorInt val brandForeground: Int,
    @param:ColorInt val border: Int,
    val cornerRadiusDp: Int,
    val dark: Boolean
) {
    companion object {
        private const val KEY = "palette_v1"

        // Default Light / Default Dark of the web (web/src/lib/ui/themes).
        val DefaultLight = CapturePalette(
            background = 0xFFF7F5F1.toInt(),
            card = 0xFFFFFFFF.toInt(),
            foreground = 0xFF32302D.toInt(),
            muted = 0xFF696660.toInt(),
            brand = 0xFF3A3733.toInt(),
            brandForeground = 0xFFF7F5F1.toInt(),
            border = 0xFFDFDCD5.toInt(),
            cornerRadiusDp = 12,
            dark = false
        )
        val DefaultDark = CapturePalette(
            background = 0xFF1C1A18.toInt(),
            card = 0xFF23201C.toInt(),
            foreground = 0xFFEEEBE5.toInt(),
            muted = 0xFFA7A49E.toInt(),
            brand = 0xFFD3D1CB.toInt(),
            brandForeground = 0xFF1C1A18.toInt(),
            border = 0xFF3B3732.toInt(),
            cornerRadiusDp = 12,
            dark = true
        )

        @Volatile
        private var cached: CapturePalette? = null

        /** Reads the preferences file (its one disk read) so a later [load] on the main thread does not. */
        fun prewarm(context: Context) {
            load(context)
        }

        /** The saved palette, else the default for the system's night mode. Memory-only after the first call. */
        fun load(context: Context): CapturePalette {
            cached?.let { return it }
            val saved = CapturePrefs.of(context).getString(KEY, null)?.let(::decode)
            val palette = saved ?: fallback(context)
            // The fallback follows night mode and is never cached: only a saved palette is.
            if (saved != null) cached = saved
            return palette
        }

        /** Saves the theme's palette and re-renders the Quick add widgets when it changed. */
        fun save(context: Context, palette: CapturePalette) {
            if (load(context) == palette && cached != null) return
            cached = palette
            CapturePrefs.of(context).edit { putString(KEY, encode(palette)) }
            QuickAddWidget.refresh(context)
        }

        /** Drops the in-memory copy only, as a new process would have it (tests). */
        internal fun forgetMemory() {
            cached = null
        }

        /** Forgets the saved palette (tests, sign-out): the defaults apply again. */
        fun clear(context: Context) {
            cached = null
            CapturePrefs.of(context).edit { remove(KEY) }
        }

        private fun fallback(context: Context): CapturePalette {
            val night = context.resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK
            return if (night == Configuration.UI_MODE_NIGHT_YES) DefaultDark else DefaultLight
        }

        private fun encode(p: CapturePalette): String {
            val colors = listOf(p.background, p.card, p.foreground, p.muted, p.brand, p.brandForeground, p.border)
            return (colors + p.cornerRadiusDp + if (p.dark) 1 else 0).joinToString(",")
        }

        private fun decode(s: String): CapturePalette? {
            val v = s.split(',').map { it.toIntOrNull() ?: return null }
            if (v.size != 9) return null
            return CapturePalette(v[0], v[1], v[2], v[3], v[4], v[5], v[6], v[7], v[8] == 1)
        }
    }
}
