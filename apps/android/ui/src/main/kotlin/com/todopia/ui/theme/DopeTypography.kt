package com.todopia.ui.theme

import androidx.compose.runtime.Immutable
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp

/**
 * The type scale (web `--text-12 / 15 / 16 / 18`, plus the calendar's literals 13 and 20). One interface size, 15 sp;
 * 12 sp for a card's time range; 13 sp for hour labels; 16 sp for a text input; 18 sp for a title; 20 sp for a day
 * number. Line heights follow the web's (1.45 on the body). The family is the theme's font, [titleWeight] its weight
 * for the calendar's titles (web `--weight-title`, [ThemeTokens.titleWeight]).
 */
@Immutable
class DopeTypography(private val family: FontFamily, titleWeight: Int = DEFAULT_TITLE_WEIGHT) {
    private fun style(size: Int, line: Int, weight: Int = 400) =
        TextStyle(fontFamily = family, fontSize = size.sp, lineHeight = line.sp, fontWeight = FontWeight(weight))

    /** All interface text: task titles, chips, menu rows. */
    val body: TextStyle = style(15, 22)

    /** List names (500). */
    val bodyMedium: TextStyle = style(15, 22, 500)

    /** A calendar card's and bar's title (and its draft's and ghost's), in the theme's title weight. */
    val cardTitle: TextStyle = style(15, 20, titleWeight)

    /** A card's time range. */
    val small: TextStyle = style(12, 14)

    /** The date row's weekday; the caller upper-cases it. */
    val weekday: TextStyle = style(12, 14, 500).copy(letterSpacing = 0.06.em)

    /** The calendar's hour labels, tabular figures. */
    val hourLabel: TextStyle = style(13, 18).copy(fontFeatureSettings = TABULAR)

    /** A date row's day number, tabular figures. */
    val dayNumber: TextStyle = style(20, 24).copy(fontFeatureSettings = TABULAR)

    /** The editor's title (600). */
    val title: TextStyle = style(18, 25, 600)

    /** A text input on a touch screen (16 sp, never smaller). */
    val input: TextStyle = style(16, 22)

    /** Counts and times in a row: the body with tabular figures. */
    val figures: TextStyle = body.copy(fontFeatureSettings = TABULAR)

    companion object {
        private const val TABULAR = "tnum"

        /** Default Light and Dark's `--weight-title`. */
        const val DEFAULT_TITLE_WEIGHT = 500
    }
}
