package com.todopia.ui.theme

import androidx.compose.runtime.Immutable

enum class ThemeScheme { Light, Dark }

/**
 * A theme's typeface: a Google Fonts family fetched on demand ([googleName]) in the weights the app uses. Where Google
 * Play services are missing, or until the font arrives, the system serif or sans stands in ([serif]).
 */
@Immutable
class ThemeFont(val googleName: String, val weights: List<Int> = DEFAULT_WEIGHTS, val serif: Boolean = false) {
    companion object {
        val DEFAULT_WEIGHTS = listOf(400, 500, 600, 700)
    }
}

/**
 * The catalog of themes, in the web's order (`web/src/lib/ui/themes/catalog.ts`). [id] is the synced value
 * (`user_settings.theme / theme_light / theme_dark`): 1-32 characters of a-z, 0-9 and -; Sakura keeps the id `blossom`.
 */
enum class ThemeId(val id: String, val title: String, val scheme: ThemeScheme, val font: ThemeFont) {
    Light("light", "Default Light", ThemeScheme.Light, ThemeFont("Inter")),
    Dark("dark", "Default Dark", ThemeScheme.Dark, ThemeFont("Inter")),
    Paper("paper", "Paper", ThemeScheme.Light, ThemeFont("Literata", serif = true)),
    Blossom("blossom", "Sakura", ThemeScheme.Light, ThemeFont("Rubik")),
    Mint("mint", "Mint", ThemeScheme.Light, ThemeFont("Nunito Sans")),
    Lavender("lavender", "Lavender", ThemeScheme.Light, ThemeFont("Lora", serif = true)),
    Nordic("nordic", "Nordic", ThemeScheme.Light, ThemeFont("IBM Plex Sans")),
    Ann("ann", "Ann", ThemeScheme.Light, ThemeFont("Shantell Sans")),
    Espresso("espresso", "Espresso", ThemeScheme.Dark, ThemeFont("Source Serif 4", serif = true)),
    Christmas("christmas", "Christmas", ThemeScheme.Dark, ThemeFont("Merriweather", serif = true)),
    Halloween("halloween", "Halloween", ThemeScheme.Dark, ThemeFont("Philosopher", listOf(400, 700))),
    Olive("olive", "Olive", ThemeScheme.Dark, ThemeFont("Fira Sans")),
    Forest("forest", "Forest", ThemeScheme.Dark, ThemeFont("Alegreya Sans", listOf(400, 500, 700))),
    Oled("oled", "OLED", ThemeScheme.Dark, ThemeFont("Geist")),
    Neon("neon", "Neon", ThemeScheme.Dark, ThemeFont("Geist")),
    Midnight("midnight", "Midnight", ThemeScheme.Dark, ThemeFont("Commissioner"))
    ;

    /** The theme's colours and shapes (data, built on first use). */
    val tokens: ThemeTokens by lazy(LazyThreadSafetyMode.PUBLICATION) { themeTokens(this) }

    companion object {
        /** The theme with a synced id, or null (empty or unknown). */
        fun byId(id: String): ThemeId? = entries.firstOrNull { it.id == id }
    }
}

/**
 * A theme's data: what every component reads. [titleWeight] is the weight of a task's title on the calendar's cards
 * and bars (web `--weight-title`): each theme's font has its own (600 drew too bold in some; a static family's 600 is
 * its 700).
 */
@Immutable
class ThemeTokens(val colors: DopeColors, val shapes: DopeShapes, val titleWeight: Int)

/** The three synced values, raw. */
@Immutable
data class ThemeChoice(
    /** The Single theme's id; `""` = Match system. */
    val theme: String = "",
    /** Match system's light-mode pick; `""` = Default Light. */
    val light: String = "",
    /** Match system's dark-mode pick; `""` = Default Dark. */
    val dark: String = ""
)

/**
 * The theme on screen (port of `resolveTheme`, web/src/lib/ui/themes/catalog.ts): the Single theme when one is set (an
 * unknown id: the Default of the OS's scheme), else Match system's pick for the OS's scheme (an empty or unknown pick:
 * that slot's Default).
 */
fun resolveTheme(choice: ThemeChoice, systemDark: Boolean): ThemeId {
    val fallback = if (systemDark) ThemeId.Dark else ThemeId.Light
    if (choice.theme.isNotEmpty()) return ThemeId.byId(choice.theme) ?: fallback
    return ThemeId.byId(if (systemDark) choice.dark else choice.light) ?: fallback
}
