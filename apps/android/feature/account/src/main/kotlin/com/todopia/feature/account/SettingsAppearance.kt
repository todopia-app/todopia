// Port of web/src/lib/widgets/ThemePicker.svelte and features/account/AppearanceSection.svelte: Single theme or Match
// system, and a tile for every theme of the catalogue drawn in its own colours. A choice runs a settings command (a
// preference: no undo step). The web's try-on while hovering has no phone counterpart.
package com.todopia.feature.account

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.dp
import com.todopia.appmands.Runner
import com.todopia.appmands.SettingsCommands
import com.todopia.model.settings.AppIconChoice
import com.todopia.model.settings.Preferences
import com.todopia.ui.Icon
import com.todopia.ui.Text
import com.todopia.ui.icons.DopeIcons
import com.todopia.ui.theme.Dope
import com.todopia.ui.theme.ThemeChoice
import com.todopia.ui.theme.ThemeId
import com.todopia.ui.theme.ThemeScheme
import com.todopia.ui.theme.resolveTheme

/** A tile is at least this wide: three columns on a ~411 dp phone, more on a wider screen. */
private val MinTile = 100.dp
private val TileGap = 12.dp
private const val MIN_COLUMNS = 2
private const val SWATCH_RATIO = 1.45f

/**
 * Appearance: the mode control, the tiles in two groups (Light, Dark), each marking what is chosen, and the App icon row
 * ([AppIconRow]) over the device's [launcherIcon], whose choice runs [setLauncherIcon].
 */
@Composable
internal fun AppearanceSection(
    prefs: Preferences,
    runner: Runner,
    appIcons: AppIconArt,
    enabled: Boolean,
    launcherIcon: LauncherIconState = LauncherIconState(),
    setLauncherIcon: (AppIconChoice) -> Unit = {},
    language: LanguageState = LanguageState(),
    setLanguage: (String) -> Unit = {}
) {
    val choice = ThemeChoice(prefs.theme.theme, prefs.theme.light, prefs.theme.dark)
    val systemDark = isSystemInDarkTheme()
    val single = choice.theme.isNotEmpty()
    val marked: Set<ThemeId> =
        if (single) {
            setOf(resolveTheme(choice, systemDark))
        } else {
            setOf(resolveTheme(choice, false), resolveTheme(choice, true))
        }

    fun setMode(toSingle: Boolean) {
        if (toSingle == single) return
        if (toSingle) {
            runner.run(SettingsCommands.theme, resolveTheme(choice, systemDark).id)
        } else {
            runner.run(SettingsCommands.themeMatchSystem, Unit)
        }
    }

    fun choose(theme: ThemeId) {
        when {
            single -> runner.run(SettingsCommands.theme, theme.id)
            theme.scheme == ThemeScheme.Light -> runner.run(SettingsCommands.themeLight, theme.id)
            else -> runner.run(SettingsCommands.themeDark, theme.id)
        }
    }

    SettingsGroup(null) {
        SettingsRow(
            stringResource(R.string.settings_theme_mode),
            enabled = enabled,
            fill = true
        ) {
            Segmented(
                stringResource(R.string.settings_theme_mode),
                listOf(
                    Segment(false, stringResource(R.string.settings_theme_match)),
                    Segment(true, stringResource(R.string.settings_theme_single))
                ),
                selected = single,
                onSelect = { setMode(it) },
                enabled = enabled
            )
        }
        RowDivider()
        Column(
            Modifier.fillMaxWidth().padding(start = 16.dp, end = 16.dp, top = 12.dp, bottom = 16.dp),
            verticalArrangement = Arrangement.spacedBy(16.dp)
        ) {
            if (!single) {
                Text(
                    stringResource(R.string.settings_theme_match_hint),
                    style = hintStyle,
                    color = Dope.colors.mutedForeground
                )
            }
            for (scheme in ThemeScheme.entries) {
                ThemeGroup(
                    title = stringResource(
                        if (scheme == ThemeScheme.Light) R.string.settings_theme_light else R.string.settings_theme_dark
                    ),
                    themes = ThemeId.entries.filter { it.scheme == scheme },
                    marked = marked,
                    enabled = enabled,
                    onChoose = { choose(it) }
                )
            }
        }
        RowDivider()
        AppIconRow(prefs, launcherIcon, appIcons, enabled, setLauncherIcon)
    }
    SettingsGroup(null) {
        if (language.available) {
            LanguageRow(language, setLanguage)
            RowDivider()
        }
        SidebarCoversRow(prefs, runner, enabled)
    }
}

@Composable
private fun ThemeGroup(
    title: String,
    themes: List<ThemeId>,
    marked: Set<ThemeId>,
    enabled: Boolean,
    onChoose: (ThemeId) -> Unit
) {
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text(title, style = hintStyle, color = Dope.colors.mutedForeground)
        ThemeGrid {
            for (t in themes) ThemeTile(t, t in marked, enabled) { onChoose(t) }
        }
    }
}

/**
 * The tiles as a grid that fills the width (web: `repeat(auto-fill, minmax(7.5rem, 1fr))`): as many columns of at least
 * [MinTile] as fit, never fewer than [MIN_COLUMNS], each tile the column's width; a row is as tall as its tallest tile.
 */
@Composable
private fun ThemeGrid(content: @Composable () -> Unit) {
    Layout(content, Modifier.fillMaxWidth()) { tiles, constraints ->
        val width = constraints.maxWidth
        val gap = TileGap.roundToPx()
        val columns = ((width + gap) / (MinTile.roundToPx() + gap)).coerceAtLeast(MIN_COLUMNS)
        val tile = ((width - gap * (columns - 1)) / columns).coerceAtLeast(0)
        val placed = tiles.map { it.measure(Constraints.fixedWidth(tile)) }
        val rows = placed.chunked(columns)
        val heights = rows.map { row -> row.maxOf { it.height } }
        val height = heights.sum() + gap * (rows.size - 1).coerceAtLeast(0)
        layout(width, height) {
            var y = 0
            rows.forEachIndexed { r, row ->
                row.forEachIndexed { c, p -> p.placeRelative(c * (tile + gap), y) }
                y += heights[r] + gap
            }
        }
    }
}

/**
 * A theme's tile (web `ThemePicker` + `themes/tiles.ts`): the theme's page colour with its card in the corner, a bar in
 * its highlight and the pink, blue and green list dots, in the theme's own tokens (not the current theme's). The chosen
 * tile has the web's ring (the current theme's brand with a hairline of its ground inside) and a check by its name;
 * announced as a selected radio button named by the theme's title.
 */
@Composable
private fun ThemeTile(theme: ThemeId, marked: Boolean, enabled: Boolean, onClick: () -> Unit) {
    val ours = Dope.colors
    val tokens = theme.tokens
    val c = tokens.colors
    val swatch = RoundedCornerShape(tokens.shapes.radiusMd.coerceAtMost(16.dp))
    val inner = RoundedCornerShape(topStart = tokens.shapes.radiusSm.coerceAtMost(12.dp))
    Column(
        Modifier
            .fillMaxWidth()
            .selectable(selected = marked, enabled = enabled, role = Role.RadioButton, onClick = onClick),
        verticalArrangement = Arrangement.spacedBy(6.dp)
    ) {
        Box(
            Modifier
                .fillMaxWidth()
                .aspectRatio(SWATCH_RATIO)
                .clip(swatch)
                .background(c.background)
                .then(
                    if (marked) {
                        Modifier.border(2.dp, ours.brand, swatch).border(3.dp, ours.background, swatch)
                    } else {
                        Modifier.border(1.dp, ours.border, swatch)
                    }
                ),
            contentAlignment = Alignment.BottomEnd
        ) {
            Column(
                Modifier
                    .padding(top = 12.dp, start = 18.dp)
                    .fillMaxSize()
                    .background(c.card, inner)
                    .padding(8.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                Box(Modifier.fillMaxWidth(BAR_WIDTH).height(6.dp).background(c.brand, CircleShape))
                Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                    for (ink in listOf(c.hues.pink.ink, c.hues.blue.ink, c.hues.green.ink)) {
                        Box(Modifier.size(8.dp).background(ink, CircleShape))
                    }
                }
            }
        }
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text(
                theme.title,
                Modifier.weight(1f, fill = false),
                style = hintStyle.copy(fontWeight = if (marked) FontWeight.Medium else FontWeight.Normal),
                color = if (marked) ours.foreground else ours.mutedForeground,
                maxLines = 1
            )
            if (marked) Icon(DopeIcons.Check, Modifier.padding(start = 4.dp), tint = ours.brand, size = 14.dp)
        }
    }
}

private const val BAR_WIDTH = 0.6f
