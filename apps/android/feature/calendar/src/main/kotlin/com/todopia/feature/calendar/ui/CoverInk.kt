// The ink of a card or bar (web Card.svelte / HeaderLanes.svelte `.card`, `.bar` and `.cover`): on its fill the theme's
// card inks (`--card-text`, `--card-check`; Neon's lit cards take near-black ones); on a cover white text with a soft
// dark shadow, the time at 86 %, the checkbox and the subtask ring in their on-photo colours (a light box, a white check
// fill), the ring on a dark disc, unless the theme sets its own cover inks (`--cover-*`, Neon). Made once per theme and
// density, not per card.
package com.todopia.feature.calendar.ui

import androidx.compose.foundation.background
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Shadow
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.unit.dp
import com.todopia.ui.theme.CoverInks
import com.todopia.ui.theme.Dope
import com.todopia.ui.theme.DopeColors
import com.todopia.ui.theme.LocalColors
import com.todopia.ui.theme.TextShadow

/** The title and time ink on a photo (the web's fallbacks of `--cover-text` and `--cover-time`). */
internal val PhotoTitle = Color.White
internal val PhotoTime = Color(1f, 1f, 1f, 0.86f)

/** The title's ink on a photo: the theme's `--cover-text`, else white. */
internal val CoverInks.title: Color get() = text ?: PhotoTitle

/** The time's ink on a photo: the theme's `--cover-time`, else white at 86 %. */
internal val CoverInks.timeInk: Color get() = time ?: PhotoTime

/** The ring's dark disc on a photo (the web's `.cover .progress-ring` background). */
internal val PhotoRingDisc = Color(0f, 0f, 0f, 0.55f)

private const val SHADOW_ALPHA = 0.35f

/** The photo's text shadow (`0 1px 2px rgb(0 0 0 / 0.35)`), the web's fallback of `--cover-text-shadow`. */
private val PhotoShadow = TextShadow(1.dp, 2.dp, Color(0f, 0f, 0f, SHADOW_ALPHA))

/** [base] with the photo's text shadow (the theme's `--cover-text-shadow`, else `0 1px 2px rgb(0 0 0 / 0.35)`). */
@Composable
internal fun photoStyle(base: TextStyle): TextStyle {
    val density = LocalDensity.current
    val spec = Dope.colors.coverInks.textShadow ?: PhotoShadow
    return remember(base, density, spec) {
        with(density) {
            base.copy(shadow = Shadow(spec.color, Offset(0f, spec.offsetY.toPx()), blurRadius = spec.blur.toPx()))
        }
    }
}

/**
 * [content] (a checkbox, a ring) in a card's colours: the on-photo ones when [onPhoto], else the card's own
 * ([DopeColors.onCard]: a checked box in `--card-check`), which are the theme's in every theme but Neon.
 */
@Composable
internal fun CardInk(onPhoto: Boolean, content: @Composable () -> Unit) {
    val colors = Dope.colors
    val ink = if (onPhoto) colors.onPhoto else colors.onCard
    if (ink === colors) {
        content()
        return
    }
    CompositionLocalProvider(LocalColors provides ink) { content() }
}

/** A ring's modifier on a photo: its dark disc. */
@Composable
internal fun Modifier.ringDisc(onPhoto: Boolean): Modifier =
    if (onPhoto) this.background(PhotoRingDisc, Dope.shapes.control) else this
