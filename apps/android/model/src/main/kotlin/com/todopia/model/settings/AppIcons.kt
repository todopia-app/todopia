// Port of `appIconName` (docs/specs/2026-11-29-app-icons-design.md §3; the web's and iOS's twins are bound by the same
// corpus, proto/testdata/app-icons/cases.json): which of the 29 app icons the settings row asks for.
package com.todopia.model.settings

/** The 14 themes' icons (the art's names); a theme id not here and not in [THEME_ICONS] wears `default`. */
val APP_ICON_THEMES: List<String> = listOf(
    "default", "paper", "sakura", "mint", "lavender", "nordic", "ann", "espresso", "christmas", "halloween", "olive",
    "forest", "neon", "midnight"
)

/** Theme ids whose icon has another name: both Defaults share one, Sakura's id is `blossom`, OLED wears Neon's. */
private val THEME_ICONS: Map<String, String> = mapOf(
    "light" to "default",
    "dark" to "default",
    "blossom" to "sakura",
    "oled" to "neon"
)

/** The Standard icon's name: the green brand mark, whatever the theme. */
const val STANDARD_APP_ICON = "standard"

/** Every icon's name, `standard` first, then `plastic-<icon>` and `real-<icon>` in [APP_ICON_THEMES]' order. */
val APP_ICON_NAMES: List<String> =
    listOf(STANDARD_APP_ICON) + APP_ICON_THEMES.map { "plastic-$it" } + APP_ICON_THEMES.map { "real-$it" }

/**
 * The icon for a [style] and the theme choice: Standard is the brand mark; Plastic and Realistic wear the chosen theme's
 * icon: the Single [theme], or under Match system (`theme == ""`) the light pick [themeLight] (`""` = Default Light). The
 * dark pick never matters, so the icon does not flip with the system's scheme.
 */
fun appIconName(style: AppIconChoice, theme: String, themeLight: String): String {
    if (style == AppIconChoice.STANDARD) return STANDARD_APP_ICON
    val id = theme.ifEmpty { themeLight.ifEmpty { "light" } }
    val icon = THEME_ICONS[id] ?: id.takeIf { it in APP_ICON_THEMES } ?: "default"
    val prefix = if (style == AppIconChoice.REALISTIC) "real" else "plastic"
    return "$prefix-$icon"
}
