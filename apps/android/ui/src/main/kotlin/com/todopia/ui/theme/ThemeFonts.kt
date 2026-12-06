package com.todopia.ui.theme

import android.content.Context
import androidx.compose.ui.text.font.DeviceFontFamilyName
import androidx.compose.ui.text.font.Font
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.font.createFontFamilyResolver
import androidx.compose.ui.text.googlefonts.Font as GoogleFontFile
import androidx.compose.ui.text.googlefonts.GoogleFont
import com.todopia.ui.R
import java.util.concurrent.ConcurrentHashMap
import kotlinx.coroutines.runBlocking

/**
 * A theme's font family: downloadable Google Fonts (one request per weight, asynchronous), the system sans or serif
 * until a font arrives and for good where Google Play services are missing. Built once per theme.
 */
internal object ThemeFonts {
    private val provider =
        GoogleFont.Provider(
            providerAuthority = "com.google.android.gms.fonts",
            providerPackage = "com.google.android.gms",
            certificates = R.array.dope_font_certs
        )
    private val cache = ConcurrentHashMap<ThemeId, FontFamily>()

    fun family(theme: ThemeId): FontFamily = cache.getOrPut(theme) { build(theme.font, weights(theme)) }

    /**
     * The weights [theme]'s family is built with: its font's, and its title weight (a 550 matched against 500 and 600
     * would draw the 600, CSS font matching; the provider serves a variable family's 550, else its nearest).
     */
    fun weights(theme: ThemeId): List<Int> = (theme.font.weights + theme.tokens.titleWeight).distinct().sorted()

    private fun build(font: ThemeFont, weights: List<Int>): FontFamily {
        val system = DeviceFontFamilyName(if (font.serif) "serif" else "sans-serif")
        val google = GoogleFont(font.googleName)
        val fonts =
            weights.flatMap { weight ->
                listOf(
                    GoogleFontFile(google, provider, FontWeight(weight)),
                    Font(system, FontWeight(weight))
                )
            }
        return FontFamily(fonts)
    }
}

/**
 * Fetches [theme]'s downloadable font (every weight) into Compose's process-wide font cache, so the first composition
 * lays its text out in the theme's font at once: no fallback-then-swap, which re-measures and redraws every text on
 * screen after the start. Blocks for the provider's round trip: call it off the main thread, as early as the theme is
 * known. Where the font cannot be had (no Google Play services, offline before it was ever cached) nothing happens
 * and the system font stands in, as without it.
 */
fun preloadThemeFont(context: Context, theme: ThemeId) {
    runCatching { runBlocking { createFontFamilyResolver(context).preload(ThemeFonts.family(theme)) } }
}
