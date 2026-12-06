// Port of web/src/lib/ui/ProgressRing.svelte (and its Kotlin twin in :ui) onto android.graphics: a RemoteViews cannot run
// Compose, so the day's ring is a small bitmap. A rounded square whose corner is half the theme's control corner (a circle
// under a pill theme), clockwise from 12 o'clock; closed, it is filled with the highlight and a check.
package com.todopia.feature.appwidget

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.Path
import android.graphics.PathMeasure
import android.graphics.RectF
import androidx.compose.ui.graphics.toArgb
import androidx.core.graphics.createBitmap
import com.todopia.ui.theme.ThemeTokens
import kotlin.math.min

internal object RingBitmap {
    private const val UNITS = 14f
    private const val INSET = 1.5f
    private const val SIDE = 11f
    private const val STROKE = 1.75f
    private const val CHECK_STROKE = 1.6f

    /** The ring for [ring] in [tokens]' colours and corner, [sizePx] square. */
    fun draw(ring: RingContent, tokens: ThemeTokens, sizePx: Int): Bitmap {
        val bitmap = createBitmap(sizePx, sizePx)
        val canvas = Canvas(bitmap)
        canvas.scale(sizePx / UNITS, sizePx / UNITS)
        val radius = min(tokens.shapes.radiusControl.value / 2f, SIDE / 2f)
        val outline = outline(radius)
        val paint = Paint(Paint.ANTI_ALIAS_FLAG)
        val colors = tokens.colors
        if (ring.closed) {
            paint.style = Paint.Style.FILL
            paint.color = colors.brand.toArgb()
            canvas.drawPath(outline, paint)
        }
        paint.style = Paint.Style.STROKE
        paint.strokeWidth = STROKE
        paint.color = colors.border.toArgb()
        canvas.drawPath(outline, paint)
        if (ring.closed) {
            paint.color = colors.brandForeground.toArgb()
            paint.strokeWidth = CHECK_STROKE
            paint.strokeCap = Paint.Cap.ROUND
            canvas.drawLine(4.4f, 7.2f, 6.3f, 9f, paint)
            canvas.drawLine(6.3f, 9f, 9.7f, 5.3f, paint)
        } else if (ring.total > 0 && ring.done > 0) {
            val measure = PathMeasure(outline, false)
            val share = (ring.done.toFloat() / ring.total).coerceIn(0f, 1f)
            val segment = Path()
            measure.getSegment(0f, measure.length * share, segment, true)
            paint.color = colors.brand.toArgb()
            paint.strokeWidth = STROKE
            paint.strokeCap = Paint.Cap.ROUND
            canvas.drawPath(segment, paint)
        }
        return bitmap
    }

    /** The outline from 12 o'clock (the top edge after the top-left corner), clockwise, in the 14-unit box. */
    private fun outline(radius: Float): Path {
        val left = INSET
        val top = INSET
        val right = INSET + SIDE
        val bottom = INSET + SIDE
        val d = radius * 2f
        return Path().apply {
            moveTo(left + radius, top)
            lineTo(right - radius, top)
            arcTo(RectF(right - d, top, right, top + d), -90f, 90f, false)
            lineTo(right, bottom - radius)
            arcTo(RectF(right - d, bottom - d, right, bottom), 0f, 90f, false)
            lineTo(left + radius, bottom)
            arcTo(RectF(left, bottom - d, left + d, bottom), 90f, 90f, false)
            lineTo(left, top + radius)
            arcTo(RectF(left, top, left + d, top + d), 180f, 90f, false)
            close()
        }
    }
}
