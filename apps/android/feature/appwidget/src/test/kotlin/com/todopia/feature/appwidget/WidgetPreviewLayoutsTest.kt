package com.todopia.feature.appwidget

import android.view.View
import android.widget.RemoteViews
import kotlin.test.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/**
 * The picker's previews (`previewLayout`, API 31+) are inflated by the launcher as RemoteViews, which refuse every class
 * that is not a remote view (a `Space` fails the whole preview): each one applies and lays out at its target size.
 */
@RunWith(RobolectricTestRunner::class)
internal class WidgetPreviewLayoutsTest : WidgetTestBase() {
    @Test
    fun everyPreviewInflatesAsRemoteViewsAndFillsItsCell() {
        val previews = listOf(
            R.layout.widget_preview_day,
            R.layout.widget_preview_days,
            R.layout.widget_preview_week,
            R.layout.widget_preview_calendar
        )
        for (layout in previews) {
            val root = inflate(RemoteViews(app.packageName, layout))
            val spec = { px: Int -> View.MeasureSpec.makeMeasureSpec(px, View.MeasureSpec.EXACTLY) }
            root.measure(spec(PREVIEW_PX), spec(PREVIEW_PX))
            root.layout(0, 0, PREVIEW_PX, PREVIEW_PX)
            assertTrue(root.width == PREVIEW_PX && root.height == PREVIEW_PX, app.resources.getResourceName(layout))
        }
    }

    private companion object {
        /** About a 4 × 4 cell at the test's density. */
        const val PREVIEW_PX = 640
    }
}
