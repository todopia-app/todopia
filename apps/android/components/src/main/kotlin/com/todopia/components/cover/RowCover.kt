// A row's cover in the Tasks screen (list covers spec §4.6; web ListRow.svelte and TaskRow.svelte `.cover`,
// `.cover-thumb`, chosen by the sidebar's `data-sidebar-covers`): Photo, the default, a 112 dp photo at the row's right
// end, 3 dp inset, masked in from the left, under the dim, faded to the touch opacity (the web's `hover: none`: the
// row's "+" and "⋯" are always shown over it), the text on a halo of the screen's ground; or Thumbnail, a 36 x 20 dp
// capsule of the photo beside the name.
package com.todopia.appponents.cover

import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.draw.drawWithCache
import androidx.compose.ui.graphics.BlendMode
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.CompositingStrategy
import androidx.compose.ui.graphics.Shadow
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.unit.dp
import com.todopia.ui.theme.Dope

/** How a cover shows on a row (the synced `sidebar_covers`). */
enum class RowCoverLook { PHOTO, THUMBNAIL }

/** The Photo look's opacity on a touch screen (the web's `@media (hover: none)`), and a closed task row's. */
const val ROW_PHOTO_ALPHA = 0.3f
const val ROW_PHOTO_DONE_ALPHA = 0.45f

private val PhotoWidth = 112.dp
private val PhotoInset = 3.dp
private const val MASK_FULL_AT = 0.85f
private val HaloBlur = 6.dp

/** The Photo look's photo at the end of the row box this is placed in (behind the row's content). */
@Composable
fun BoxScope.RowCoverPhoto(photo: CoverPhoto, alpha: Float) {
    val bitmap = rememberCoverBitmap(photo.url)
    val dim = Dope.shapes.coverDim
    val r = Dope.shapes.radiusControl
    val shape = remember(r) { RoundedCornerShape(topEnd = r, bottomEnd = r) }
    Box(
        Modifier
            .align(Alignment.CenterEnd)
            .width(PhotoWidth)
            .fillMaxHeight()
            .padding(vertical = PhotoInset)
            .graphicsLayer {
                this.alpha = alpha
                compositingStrategy = CompositingStrategy.Offscreen
                this.shape = shape
                clip = true
            }
            .drawWithCache {
                val mask = Brush.horizontalGradient(0f to Color.Transparent, MASK_FULL_AT to Color.Black)
                onDrawBehind {
                    drawCoverPhoto(photo, bitmap.image)
                    drawCoverDim(dim)
                    drawRect(mask, blendMode = BlendMode.DstIn)
                }
            }
    )
}

/** The Thumbnail look's capsule: the photo in the control's corner, under the dim, on a hairline. */
@Composable
fun RowCoverThumb(photo: CoverPhoto, modifier: Modifier = Modifier) {
    val bitmap = rememberCoverBitmap(photo.url)
    val dim = Dope.shapes.coverDim
    val shape = Dope.shapes.control
    Box(
        modifier
            .size(36.dp, 20.dp)
            .clip(shape)
            .drawBehind {
                drawCoverPhoto(photo, bitmap.image)
                drawCoverDim(dim)
            }
            .border(1.dp, Dope.colors.border, shape)
    )
}

/** [base] with the Photo look's halo: a soft glow of the screen's ground behind the text, legible on any photo. */
@Composable
fun haloStyle(base: TextStyle): TextStyle {
    val ground = Dope.colors.background
    val blur = with(LocalDensity.current) { HaloBlur.toPx() }
    return remember(base, ground, blur) { base.copy(shadow = Shadow(ground, blurRadius = blur)) }
}
