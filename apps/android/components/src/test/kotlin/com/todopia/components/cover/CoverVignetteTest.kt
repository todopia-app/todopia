package com.todopia.appponents.cover

import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Canvas
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.drawscope.CanvasDrawScope
import androidx.compose.ui.graphics.toPixelMap
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.LayoutDirection
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.todopia.ui.theme.ThemeId
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNotNull
import kotlin.test.assertTrue
import org.junit.runner.RunWith
import org.robolectric.annotation.GraphicsMode

/**
 * Neon's `--cover-vignette` (`radial-gradient(ellipse 100% 5rem at 0 0, …)`): a soft shade behind a covered card's text,
 * darkest at the card's top-left corner and gone by its far side and 80 dp down. Native graphics, so the shader draws.
 */
@RunWith(AndroidJUnit4::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class CoverVignetteTest {
    private fun draw(w: Int, h: Int, density: Float): ImageBitmap {
        val vignette = assertNotNull(ThemeId.Neon.tokens.shapes.coverVignette)
        val image = ImageBitmap(w, h)
        CanvasDrawScope().draw(Density(density), LayoutDirection.Ltr, Canvas(image), Size(w.toFloat(), h.toFloat())) {
            drawCoverVignette(vignette)
        }
        return image
    }

    private fun alpha(image: ImageBitmap, x: Int, y: Int): Float = image.toPixelMap()[x, y].alpha

    @Test
    fun theShadeIsDarkestAtTheTopLeftAndFadesAcrossAndDown() {
        val image = draw(200, 200, density = 1f)
        assertEquals(0.9f, alpha(image, 0, 0), 0.02f)
        // Halfway across the top: past the 45 % stop, between its 0.74 and the transparent end.
        val half = alpha(image, 100, 0)
        assertTrue(half in 0.55f..0.74f, "halfway across: $half")
        // The ellipse is 80 dp tall: below it and at the far side, nothing.
        assertEquals(0f, alpha(image, 0, 120), 0.01f)
        assertEquals(0f, alpha(image, 199, 0), 0.02f)
        assertEquals(0f, alpha(image, 199, 199), 0.01f)
    }

    @Test
    fun theEllipsesHeightIsInDpAndItsWidthAShareOfTheCard() {
        // At density 2 the ellipse is 160 px tall: 100 px down is still shaded, as 50 dp are at density 1.
        val dense = alpha(draw(200, 200, density = 2f), 0, 100)
        val plain = alpha(draw(200, 200, density = 1f), 0, 50)
        assertTrue(dense > 0.4f, "100 px down at density 2: $dense")
        assertEquals(plain, dense, 0.03f)
    }

    @Test
    fun aThemeWithoutAVignetteDrawsNothing() {
        val image = ImageBitmap(40, 40)
        CanvasDrawScope().draw(Density(1f), LayoutDirection.Ltr, Canvas(image), Size(40f, 40f)) {
            drawCoverVignette(ThemeId.Oled.tokens.shapes.coverVignette)
        }
        assertEquals(0f, alpha(image, 0, 0))
    }
}
