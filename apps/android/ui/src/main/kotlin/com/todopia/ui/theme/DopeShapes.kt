package com.todopia.ui.theme

import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Immutable
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.Dp

/** A card's drop shadow (Sakura's pink shadow); every other theme has none. */
@Immutable
class CardShadow(val offsetY: Dp, val blur: Dp, val color: Color)

/**
 * A theme's shapes and looks of the same names as the web's tokens. A "pill" theme sets a 9999 dp control radius:
 * Compose clamps a corner to half the side, so it is a circle or a stadium wherever it is used.
 */
@Immutable
class DopeShapes(
    /** Every control's corner: buttons, chips, inputs, rows, the progress rings. */
    val radiusControl: Dp,
    val radiusCard: Dp,
    val radiusPanel: Dp,
    val radiusSm: Dp,
    val radiusMd: Dp,
    val radiusLg: Dp,
    val radiusXl: Dp,
    /** The checkbox's corner. */
    val radiusCheck: Dp,
    /** A menu's corner, derived from its rows' (`min(lg, min(control, 16) + 8)`). */
    val radiusMenu: Dp,
    /** The list-colour edge on a calendar card's left; 0 = none (Sakura). */
    val cardEdge: Dp,
    val cardShadow: CardShadow?,
    /** The task cover is a mounted print with small corners (Paper, Espresso). */
    val coverMount: Boolean,
    /** Black over a cover photo in a dark theme, 0..1. */
    val coverDim: Float,
    /** A covered card's photo is clear: no dark scrim under its text (the web's `--cover-lit: 1`, Neon). */
    val coverLit: Boolean,
    /** A soft shade behind a covered card's text, over the scrim (the web's optional `--cover-vignette`), or null. */
    val coverVignette: CoverVignette?,
    /** A won't-do card's and bar's opacity (the web's `--wont-do-opacity`). */
    val wontDoOpacity: Float = WONT_DO_OPACITY
) {
    /** A calendar card's corner, a quarter of the card radius. */
    val radiusCalendarCard: Dp get() = radiusCard / 4

    val control: RoundedCornerShape = RoundedCornerShape(radiusControl)
    val check: RoundedCornerShape = RoundedCornerShape(radiusCheck)
    val card: RoundedCornerShape = RoundedCornerShape(radiusCard)
    val menu: RoundedCornerShape = RoundedCornerShape(radiusMenu)
    val sm: RoundedCornerShape = RoundedCornerShape(radiusSm)
    val md: RoundedCornerShape = RoundedCornerShape(radiusMd)
    val lg: RoundedCornerShape = RoundedCornerShape(radiusLg)
    val xl: RoundedCornerShape = RoundedCornerShape(radiusXl)

    /** The corner of a calendar card or header bar. */
    val calendarCard: RoundedCornerShape = RoundedCornerShape(radiusCard / 4)
}

/**
 * The web's `--cover-vignette` (`radial-gradient(ellipse <widthShare> <height> at 0 0, <stops>)`): an ellipse centred on
 * a covered card's top-left corner, its x radius [widthShare] of the card's width and its y radius [height], filled by
 * [stops] (position 0..1 along the radius to colour).
 */
@Immutable
class CoverVignette(val widthShare: Float, val height: Dp, val stops: List<Pair<Float, Color>>) {
    /** The gradient in a unit circle at the origin, scaled to the ellipse when drawn: made once per theme. */
    val unitBrush: Brush by lazy {
        Brush.radialGradient(*stops.toTypedArray(), center = Offset.Zero, radius = 1f)
    }
}

/** The web's `--wont-do-opacity`, no theme overrides it. */
const val WONT_DO_OPACITY = 0.4f

/** The opacity of a done calendar card and of a not-yet-real occurrence (the calendar's literals on the web). */
const val DONE_OPACITY = 0.55f
const val OCCURRENCE_OPACITY = 0.7f
