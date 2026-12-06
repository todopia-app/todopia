package com.todopia.feature.capture

import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.os.Build
import android.os.Bundle
import android.util.SizeF
import android.widget.RemoteViews
import androidx.annotation.DrawableRes

/**
 * The Quick add widget: a 1×1 ＋ and a 4×1 field-like pill "Add a task…" that opens the capture window. Both are
 * RemoteViews drawn from the cached [CapturePalette]; the shapes are white drawables tinted by `setColorFilter`
 * (works on every API), the corner chosen from three sizes by the palette's radius. It reads no user data.
 */
class QuickAddWidget : AppWidgetProvider() {
    override fun onUpdate(context: Context, appWidgetManager: AppWidgetManager, appWidgetIds: IntArray) {
        for (id in appWidgetIds) update(context, appWidgetManager, id)
    }

    override fun onAppWidgetOptionsChanged(
        context: Context,
        appWidgetManager: AppWidgetManager,
        appWidgetId: Int,
        newOptions: Bundle
    ) {
        update(context, appWidgetManager, appWidgetId)
    }

    companion object {
        /** From this width (dp) on, below API 31, the wide pill replaces the ＋. */
        private const val WIDE_FROM_DP = 140
        private const val REQUEST_CODE = 3

        /** Re-renders every Quick add widget (the app calls it when the theme changes; [CapturePalette.save] does). */
        fun refresh(context: Context) {
            val manager = AppWidgetManager.getInstance(context) ?: return
            val ids = manager.getAppWidgetIds(ComponentName(context, QuickAddWidget::class.java))
            for (id in ids) update(context, manager, id)
        }

        private fun update(context: Context, manager: AppWidgetManager, id: Int) {
            manager.updateAppWidget(id, views(context, manager.getAppWidgetOptions(id)))
        }

        /** The views for a widget of the given options: both sizes on API 31+, one picked by width below. */
        internal fun views(context: Context, options: Bundle): RemoteViews {
            val palette = CapturePalette.load(context)
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                return RemoteViews(
                    mapOf(
                        SizeF(0f, 0f) to small(context, palette),
                        SizeF(WIDE_FROM_DP.toFloat(), 0f) to wide(context, palette)
                    )
                )
            }
            val minWidth = options.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH, 0)
            return if (minWidth >= WIDE_FROM_DP) wide(context, palette) else small(context, palette)
        }

        internal fun small(context: Context, palette: CapturePalette): RemoteViews =
            RemoteViews(context.packageName, R.layout.widget_quick_add_small).apply {
                shape(R.id.widget_fill, palette)
                setInt(R.id.widget_fill, "setColorFilter", palette.brand)
                setInt(R.id.widget_plus, "setColorFilter", palette.brandForeground)
                setOnClickPendingIntent(R.id.widget_root, CaptureIntents.pending(context, REQUEST_CODE))
            }

        internal fun wide(context: Context, palette: CapturePalette): RemoteViews =
            RemoteViews(context.packageName, R.layout.widget_quick_add_wide).apply {
                shape(R.id.widget_border, palette)
                shape(R.id.widget_fill, palette)
                setInt(R.id.widget_border, "setColorFilter", palette.border)
                setInt(R.id.widget_fill, "setColorFilter", palette.card)
                setInt(R.id.widget_plus_fill, "setColorFilter", palette.brand)
                setInt(R.id.widget_plus, "setColorFilter", palette.brandForeground)
                setTextColor(R.id.widget_hint, palette.muted)
                setOnClickPendingIntent(R.id.widget_root, CaptureIntents.pending(context, REQUEST_CODE))
            }

        private fun RemoteViews.shape(viewId: Int, palette: CapturePalette) {
            setImageViewResource(viewId, cornerShape(palette.cornerRadiusDp))
        }

        @DrawableRes
        private fun cornerShape(radiusDp: Int): Int = when {
            radiusDp < 8 -> R.drawable.widget_shape_small
            radiusDp < 16 -> R.drawable.widget_shape_medium
            else -> R.drawable.widget_shape_large
        }
    }
}
