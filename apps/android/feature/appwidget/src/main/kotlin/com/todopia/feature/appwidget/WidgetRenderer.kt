// WidgetContent -> RemoteViews (spec §9): a thin renderer, every decision is in the content. Colours are the theme's tokens
// through setColorFilter / setTextColor / setBackgroundColor, shapes are tinted white drawables in the theme's nearest
// corner, the whole widget wears the theme it is configured with, never the system's.
package com.todopia.feature.appwidget

import android.content.Context
import android.util.TypedValue
import android.view.View
import android.widget.RemoteViews
import androidx.compose.ui.graphics.toArgb
import androidx.core.widget.RemoteViewsCompat
import com.todopia.core.epochDayOfIso

internal object WidgetRenderer {
    /** The RemoteViews of widget [appWidgetId]. */
    fun render(context: Context, content: WidgetContent, appWidgetId: Int): RemoteViews = when (content) {
        is DayContent -> day(context, content, appWidgetId)
        is DaysContent -> days(context, content, appWidgetId)
        is WeekContent -> week(context, content)
        is CalendarContent -> CalendarViews.render(context, content, appWidgetId)
    }

    private fun day(context: Context, content: DayContent, appWidgetId: Int): RemoteViews {
        val style = content.style
        val tokens = style.theme.tokens
        val colors = tokens.colors
        val views = RemoteViews(context.packageName, R.layout.widget_day)
        background(views, style)
        val header = content.header
        views.setTextViewText(R.id.header_title, header.title)
        views.setTextColor(R.id.header_title, colors.foreground.toArgb())
        views.setTextViewTextSize(
            R.id.header_title,
            TypedValue.COMPLEX_UNIT_SP,
            style.textSize.titleSp + TITLE_EXTRA_SP
        )
        views.setViewVisibility(R.id.header_subtitle, if (header.subtitle.isEmpty()) View.GONE else View.VISIBLE)
        views.setTextViewText(R.id.header_subtitle, header.subtitle)
        views.setTextColor(R.id.header_subtitle, colors.mutedForeground.toArgb())
        views.setTextViewTextSize(R.id.header_subtitle, TypedValue.COMPLEX_UNIT_SP, style.textSize.secondarySp)
        val ring = header.ring
        if (ring == null) {
            views.setViewVisibility(R.id.header_ring, View.GONE)
        } else {
            views.setViewVisibility(R.id.header_ring, View.VISIBLE)
            views.setImageViewBitmap(
                R.id.header_ring,
                RingBitmap.draw(ring, tokens, RowViews.ringPx(density(context), HEADER_RING_DP))
            )
            views.setContentDescription(R.id.header_ring, ring.label)
        }
        addButton(context, views, style)
        openDay(context, views, R.id.widget_header, header.dayIso)
        // Every state is set both ways: the launcher re-applies a new RemoteViews of the same layout onto the old views.
        if (content.rows.isEmpty()) {
            views.setViewVisibility(R.id.widget_list, View.GONE)
            views.setViewVisibility(R.id.widget_empty, View.VISIBLE)
            views.setTextViewText(R.id.empty_text, content.empty)
            views.setTextColor(R.id.empty_text, colors.mutedForeground.toArgb())
            views.setTextViewTextSize(R.id.empty_text, TypedValue.COMPLEX_UNIT_SP, style.textSize.titleSp)
            views.tintImage(R.id.empty_add_fill, colors.brand)
            views.setTextColor(R.id.empty_add_text, colors.brandForeground.toArgb())
            views.setTextViewTextSize(R.id.empty_add_text, TypedValue.COMPLEX_UNIT_SP, style.textSize.titleSp)
            views.setOnClickPendingIntent(R.id.empty_add, WidgetIntents.capturePending(context))
        } else {
            views.setViewVisibility(R.id.widget_list, View.VISIBLE)
            views.setViewVisibility(R.id.widget_empty, View.GONE)
            val items = RemoteViewsCompat.RemoteCollectionItems.Builder().setHasStableIds(true).setViewTypeCount(1)
            for (row in content.rows) items.addItem(row.key, RowViews.task(context, row, style))
            collection(context, views, appWidgetId, items.build())
        }
        return views
    }

    private fun days(context: Context, content: DaysContent, appWidgetId: Int): RemoteViews {
        val style = content.style
        val colors = style.theme.tokens.colors
        val views = RemoteViews(context.packageName, R.layout.widget_days)
        background(views, style)
        views.setTextViewText(R.id.header_title, content.header.title)
        views.setTextColor(R.id.header_title, colors.foreground.toArgb())
        views.setTextViewTextSize(
            R.id.header_title,
            TypedValue.COMPLEX_UNIT_SP,
            style.textSize.titleSp + TITLE_EXTRA_SP
        )
        addButton(context, views, style)
        openDay(context, views, R.id.widget_header, content.header.dayIso)
        val density = density(context)
        val items = RemoteViewsCompat.RemoteCollectionItems.Builder().setHasStableIds(
            true
        ).setViewTypeCount(DAYS_VIEW_TYPES)
        for ((i, item) in content.items.withIndex()) {
            when (item) {
                is AgendaItem.Day -> items.addItem(headerId(i), RowViews.day(context, item, style, density))
                is AgendaItem.Row -> items.addItem(item.row.key, RowViews.task(context, item.row, style))
                is AgendaItem.Empty -> items.addItem(headerId(i), RowViews.empty(context, item, style))
            }
        }
        collection(context, views, appWidgetId, items.build())
        return views
    }

    private fun week(context: Context, content: WeekContent): RemoteViews {
        val views = RemoteViews(context.packageName, R.layout.widget_week)
        background(views, content.style)
        // The launcher re-applies a new RemoteViews of this layout onto the old views: an addView appends, so clear first.
        views.removeAllViews(R.id.week_columns)
        for (column in content.columns) {
            views.addView(
                R.id.week_columns,
                WeekViews.column(context, column, content.style)
            )
        }
        return views
    }

    // --- Shared ---

    /** The widget's rounded background: the theme's ground in the theme's panel corner, at the configured opacity. */
    fun background(views: RemoteViews, style: WidgetStyle) {
        val tokens = style.theme.tokens
        views.setImageViewResource(
            R.id.widget_bg,
            ShapeBuckets.rectDrawable(ShapeBuckets.rect(tokens.shapes.radiusPanel.value))
        )
        views.tintImage(R.id.widget_bg, tokens.colors.background, style.opacity / PERCENT)
    }

    /** The header's ＋: the highlight's pill with its foreground's plus, opening the capture window. */
    fun addButton(context: Context, views: RemoteViews, style: WidgetStyle) {
        val colors = style.theme.tokens.colors
        views.tintImage(R.id.header_add_fill, colors.brand)
        views.tintImage(R.id.header_add_plus, colors.brandForeground)
        views.setOnClickPendingIntent(R.id.header_add, WidgetIntents.capturePending(context))
    }

    fun openDay(context: Context, views: RemoteViews, viewId: Int, dayIso: String) {
        val epochDay = epochDayOfIso(dayIso) ?: return
        views.setOnClickPendingIntent(viewId, WidgetIntents.openDayPending(context, epochDay, dayIso))
    }

    private fun collection(
        context: Context,
        views: RemoteViews,
        appWidgetId: Int,
        items: RemoteViewsCompat.RemoteCollectionItems
    ) {
        RemoteViewsCompat.setRemoteAdapter(context, views, appWidgetId, R.id.widget_list, items)
        views.setPendingIntentTemplate(R.id.widget_list, WidgetIntents.template(context))
    }

    /** Ids of the Days agenda's non-task items, away from the task keys (a hash of "day|id"): negative, by position. */
    private fun headerId(position: Int): Long = -(position + 1).toLong()

    private fun density(context: Context): Float = context.resources.displayMetrics.density

    private const val TITLE_EXTRA_SP = 2f
    private const val HEADER_RING_DP = 22
    private const val DAYS_VIEW_TYPES = 3
    private const val PERCENT = 100f
}
