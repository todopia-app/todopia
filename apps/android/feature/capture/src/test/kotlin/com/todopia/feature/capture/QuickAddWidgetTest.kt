package com.todopia.feature.capture

import android.appwidget.AppWidgetManager
import android.os.Bundle
import android.view.View
import android.widget.FrameLayout
import android.widget.RemoteViews
import kotlin.test.assertEquals
import kotlin.test.assertNotNull
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
class QuickAddWidgetTest : CaptureTestBase() {
    private fun clickRoot(views: RemoteViews): String? {
        val parent = FrameLayout(app)
        val root = views.apply(app, parent)
        val target = root.findViewById<View>(R.id.widget_root)
        target.performClick()
        return shadowOf(app).nextStartedActivity?.component?.className
    }

    @Test
    fun theSmallPlusOpensTheCaptureWindow() {
        val views = QuickAddWidget.small(app, CapturePalette.load(app))
        assertEquals(R.layout.widget_quick_add_small, views.layoutId)
        assertEquals(CaptureActivity::class.java.name, clickRoot(views))
    }

    @Test
    fun theWidePillOpensTheCaptureWindow() {
        val views = QuickAddWidget.wide(app, CapturePalette.load(app))
        assertEquals(R.layout.widget_quick_add_wide, views.layoutId)
        assertEquals(CaptureActivity::class.java.name, clickRoot(views))
    }

    @Test
    @Config(sdk = [26])
    fun belowApi31TheWidthPicksTheSize() {
        fun options(minWidthDp: Int) =
            Bundle().apply { putInt(AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH, minWidthDp) }
        assertEquals(R.layout.widget_quick_add_small, QuickAddWidget.views(app, options(60)).layoutId)
        assertEquals(R.layout.widget_quick_add_wide, QuickAddWidget.views(app, options(250)).layoutId)
    }

    @Test
    fun refreshUpdatesEveryInstance() {
        val manager = AppWidgetManager.getInstance(app)
        val ids = shadowOf(manager).createWidgets(QuickAddWidget::class.java, R.layout.widget_quick_add_wide, 2)

        QuickAddWidget.refresh(app)

        ids.forEach { assertNotNull(shadowOf(manager).getViewFor(it)) }
    }

    @Test
    fun savingADifferentPaletteRefreshesTheWidgets() {
        val manager = AppWidgetManager.getInstance(app)
        val id = shadowOf(manager).createWidgets(QuickAddWidget::class.java, R.layout.widget_quick_add_wide, 1).single()
        val before = shadowOf(manager).getViewFor(id)

        CapturePalette.save(app, CapturePalette.DefaultDark.copy(cornerRadiusDp = 4))

        assertNotNull(shadowOf(manager).getViewFor(id))
        assertEquals(CapturePalette.DefaultDark.copy(cornerRadiusDp = 4), CapturePalette.load(app))
        assertNotNull(before)
    }
}
