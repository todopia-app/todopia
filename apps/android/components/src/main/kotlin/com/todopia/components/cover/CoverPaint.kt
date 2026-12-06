// How a surface paints a cover (the web's `coverStyle` and the `.cover` backgrounds of Card.svelte, HeaderLanes.svelte,
// TaskEditor.svelte, ListRow.svelte, TaskRow.svelte): the stored colour, then the photo cropped like CSS
// `background-size: cover` at its focal point, then a scrim (none on a card or bar of a theme with clear covers,
// `--cover-lit`), the theme's vignette (`--cover-vignette`), then the theme's dim. Every function here draws with
// values made once (brushes per density, no allocation per frame): a zoom or a scroll redraws without making objects.
package com.todopia.appponents.cover

import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.translate
import androidx.compose.ui.graphics.drawscope.withTransform
import androidx.compose.ui.semantics.SemanticsPropertyKey
import androidx.compose.ui.semantics.SemanticsPropertyReceiver
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.IntSize
import com.todopia.model.cover.CoverSize
import com.todopia.model.cover.clampFocus
import com.todopia.model.cover.coverUrl
import com.todopia.ui.theme.CoverVignette
import kotlin.math.roundToInt
import todopia.sync.v1.TaskCover

/**
 * A cover as a surface paints it: the rendition's [url] for its size (null: nothing to load, the colour only), the
 * stored [color] painted before the photo arrives, the focal point in percent, and the cover's [ref] (its identity in
 * the semantics tree, [CoverRef]).
 */
@Immutable
class CoverPhoto(val url: String?, val color: Color, val focusX: Int, val focusY: Int, val ref: String) {
    override fun equals(other: Any?): Boolean = other is CoverPhoto && other.url == url && other.color == color &&
        other.focusX == focusX && other.focusY == focusY && other.ref == ref

    override fun hashCode(): Int = ((url.hashCode() * 31 + color.hashCode()) * 31 + focusX * 101 + focusY) * 31 +
        ref.hashCode()
}

private val HEX_COLOR = Regex("^#(?:[0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$")
private const val HEX = 16
private const val NIBBLE = 17

/** `#rgb[a]` / `#rrggbb[aa]` as a colour (the web's check); anything else is transparent. */
fun coverColor(hex: String): Color {
    if (!HEX_COLOR.matches(hex)) return Color.Transparent
    val digits = hex.substring(1)
    val full = if (digits.length <=
        4
    ) {
        digits.map { it.digitToInt(HEX) * NIBBLE }
    } else {
        digits.chunked(2).map { it.toInt(HEX) }
    }
    val (r, g, b) = full
    val a = full.getOrElse(3) { 255 }
    return Color(r, g, b, a)
}

/** The photo of [cover] for a surface of [size]; null for no cover. A `NONE` cover is never one (`shownCover`). */
fun coverPhoto(cover: TaskCover?, size: CoverSize): CoverPhoto? = cover?.let {
    CoverPhoto(coverUrl(it, size), coverColor(it.color), clampFocus(it.focus_x), clampFocus(it.focus_y), it.ref)
}

/** The cover a node shows, by its `ref` (tests find covered cards, bars, rows and strips by it, not by pixels). */
val CoverRef = SemanticsPropertyKey<String>("CoverRef")
var SemanticsPropertyReceiver.coverRef by CoverRef

/** A photo that may still be loading: [image] is read in the draw phase only, so its arrival redraws, never recomposes. */
@Stable
class CoverBitmap internal constructor(initial: ImageBitmap?) {
    var image: ImageBitmap? by mutableStateOf(initial)
        internal set

    internal val needsLoad: Boolean = initial == null
}

/** The photo at [url] from [LocalCoverImages]: in memory at once when it is there, else loaded once for this URL. */
@Composable
fun rememberCoverBitmap(url: String?): CoverBitmap {
    val images = LocalCoverImages.current
    val holder = remember(url, images) { CoverBitmap(url?.let { images?.cached(it) }) }
    if (url != null && images != null && holder.needsLoad) {
        LaunchedEffect(holder) { images.load(url)?.let { holder.image = it } }
    }
    return holder
}

/**
 * The photo in the box at [topLeft] of [size] (the whole draw area by default): the colour, then [image] cropped to
 * fill the box at the focal point (CSS `cover` at `x% y%`), at [alpha].
 */
fun DrawScope.drawCoverPhoto(
    photo: CoverPhoto,
    image: ImageBitmap?,
    topLeft: Offset = Offset.Zero,
    size: Size = this.size,
    alpha: Float = 1f
) {
    if (size.width <= 0f || size.height <= 0f) return
    if (image == null || image.width == 0 || image.height == 0) {
        drawRect(photo.color, topLeft, size, alpha = alpha * photo.color.alpha)
        return
    }
    val scale = maxOf(size.width / image.width, size.height / image.height)
    val srcW = (size.width / scale).roundToInt().coerceIn(1, image.width)
    val srcH = (size.height / scale).roundToInt().coerceIn(1, image.height)
    val srcX = ((image.width - srcW) * photo.focusX / PERCENT).coerceIn(0, image.width - srcW)
    val srcY = ((image.height - srcH) * photo.focusY / PERCENT).coerceIn(0, image.height - srcH)
    drawImage(
        image,
        srcOffset = IntOffset(srcX, srcY),
        srcSize = IntSize(srcW, srcH),
        dstOffset = IntOffset(topLeft.x.roundToInt(), topLeft.y.roundToInt()),
        dstSize = IntSize(size.width.roundToInt(), size.height.roundToInt()),
        alpha = alpha
    )
}

/** The theme's dim over a photo (`--cover-dim`, black at 0..1; nothing in a light theme). */
fun DrawScope.drawCoverDim(dim: Float, topLeft: Offset = Offset.Zero, size: Size = this.size) {
    if (dim > 0f) drawRect(Color.Black, topLeft, size, alpha = dim)
}

/**
 * The theme's soft shade behind a covered card's or bar's text (`--cover-vignette`, over the scrim and under the dim;
 * nothing when the theme has none): its ellipse centred on the top-left corner, the unit brush scaled to it, so a zoom
 * frame allocates nothing.
 */
fun DrawScope.drawCoverVignette(vignette: CoverVignette?) {
    if (vignette == null) return
    val rx = vignette.widthShare * size.width
    val ry = vignette.height.toPx()
    if (rx <= 0f || ry <= 0f) return
    withTransform({ scale(rx, ry, Offset.Zero) }) {
        drawRect(vignette.unitBrush, Offset.Zero, Size(size.width / rx, size.height / ry))
    }
}

private const val PERCENT = 100

/**
 * The scrims of the covered surfaces, as px-stop gradients made once per density (main thread): a card's (heavy under
 * the title at the top, light below), a bar's (uniform), the editor strip's (a top and a bottom fade).
 */
object CoverScrims {
    /** The card's stops in dp: 0.6 at 0, 0.56 at 20, 0.36 at 38, 0.1 at 96, then to nothing at the card's bottom. */
    private const val CARD_STOP_1 = 20f
    private const val CARD_STOP_2 = 38f
    private const val CARD_STOP_3 = 96f
    private val CARD_ALPHAS = floatArrayOf(0.6f, 0.56f, 0.36f, 0.1f)

    /** The bar's uniform scrim (one line of text). */
    const val BAR_ALPHA = 0.56f

    /** The strip's top fade (0.38 to nothing in 44 dp) and bottom fade (0.5 to nothing in 34 dp). */
    private const val STRIP_TOP = 44f
    private const val STRIP_TOP_ALPHA = 0.38f
    private const val STRIP_BOTTOM = 34f
    private const val STRIP_BOTTOM_ALPHA = 0.5f

    private var madeFor = Float.NaN
    private lateinit var card: Brush
    private lateinit var stripTop: Brush
    private lateinit var stripBottom: Brush
    private val unitFade: Brush = Brush.verticalGradient(
        0f to Color.Black.copy(alpha = CARD_ALPHAS[3]),
        1f to Color.Transparent,
        startY = 0f,
        endY = 1f
    )

    private fun at(d: Float) {
        if (d == madeFor) return
        madeFor = d
        val end = CARD_STOP_3 * d
        card = Brush.verticalGradient(
            0f to Color.Black.copy(alpha = CARD_ALPHAS[0]),
            CARD_STOP_1 / CARD_STOP_3 to Color.Black.copy(alpha = CARD_ALPHAS[1]),
            CARD_STOP_2 / CARD_STOP_3 to Color.Black.copy(alpha = CARD_ALPHAS[2]),
            1f to Color.Black.copy(alpha = CARD_ALPHAS[3]),
            startY = 0f,
            endY = end
        )
        stripTop = Brush.verticalGradient(
            0f to Color.Black.copy(alpha = STRIP_TOP_ALPHA),
            1f to Color.Transparent,
            startY = 0f,
            endY = STRIP_TOP * d
        )
        stripBottom = Brush.verticalGradient(
            0f to Color.Transparent,
            1f to Color.Black.copy(alpha = STRIP_BOTTOM_ALPHA),
            startY = 0f,
            endY = STRIP_BOTTOM * d
        )
    }

    /** A card's scrim over the whole draw area: the stops to 96 dp, then the last one fading out to the bottom. */
    fun DrawScope.drawCardScrim() {
        val d = density
        at(d)
        val stop = CARD_STOP_3 * d
        val h = size.height
        drawRect(card, Offset.Zero, Size(size.width, minOf(h, stop)))
        if (h > stop) {
            val tail = h - stop
            withTransform({
                translate(0f, stop)
                scale(1f, tail, Offset.Zero)
            }) { drawRect(unitFade, Offset.Zero, Size(size.width, 1f)) }
        }
    }

    /** The strip's two fades over the draw area. */
    fun DrawScope.drawStripScrim() {
        val d = density
        at(d)
        drawRect(stripTop, Offset.Zero, Size(size.width, minOf(size.height, STRIP_TOP * d)))
        val bottom = minOf(size.height, STRIP_BOTTOM * d)
        translate(0f, size.height - bottom) {
            drawRect(stripBottom, Offset.Zero, Size(size.width, bottom))
        }
    }
}
