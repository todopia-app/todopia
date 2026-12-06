// No web twin: colour helpers of the renderer (the card fill follows web Card.svelte).
package com.todopia.feature.appwidget

import android.widget.RemoteViews
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.toArgb
import com.todopia.ui.theme.DopeColors
import com.todopia.ui.theme.ListHue
import kotlin.math.roundToInt

private const val ALPHA_SHIFT = 24
private const val RGB_MASK = 0x00FFFFFF
private const val OPAQUE = 255

/** [argb] with its alpha scaled by [factor] (0..1): the fade of a done row, the opacity of a background. */
internal fun withAlpha(argb: Int, factor: Float): Int {
    if (factor >= 1f) return argb
    val alpha = ((argb ushr ALPHA_SHIFT) * factor.coerceAtLeast(0f)).roundToInt().coerceIn(0, OPAQUE)
    return (alpha shl ALPHA_SHIFT) or (argb and RGB_MASK)
}

internal fun Color.faded(factor: Float): Int = withAlpha(toArgb(), factor)

/**
 * The fill of a calendar card, bar or week chip (web Card.svelte): the list's card fill (`--pop-<hue>-card`, the surface
 * unless the theme lights its cards, Neon), the theme's won't-do tint for a won't-do task.
 */
internal fun cardFill(colors: DopeColors, hue: ListHue, mark: RowMark): Color =
    if (mark == RowMark.WONT_DO) colors.wontDoTint else colors.hue(hue).card

/**
 * Tints the white drawable of an ImageView with [color], translucent by [factor]. A translucent colour filter would only mix the
 * tint with the drawable's own white (the filter is "source atop"), so the tint stays opaque and the view's image alpha carries
 * the translucency.
 */
internal fun RemoteViews.tintImage(viewId: Int, color: Color, factor: Float = 1f, fresh: Boolean = false) {
    setInt(viewId, "setColorFilter", color.copy(alpha = 1f).toArgb())
    val alpha = (color.alpha * factor.coerceIn(0f, 1f) * OPAQUE).roundToInt()
    // A fresh view's image is opaque already: an opaque tint needs no alpha action.
    if (!fresh || alpha != OPAQUE) setInt(viewId, "setImageAlpha", alpha)
}
