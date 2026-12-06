// The Week widget's columns and chips as RemoteViews (spec §9): a date on top, then as many chips (time and title in the
// card inks on the list's card fill, `--pop-<hue>-card`, its ink for the edge) as the model fitted; a tap on a column opens the calendar on that day.
package com.todopia.feature.appwidget

import android.content.Context
import android.util.TypedValue
import android.view.View
import android.widget.RemoteViews
import androidx.compose.ui.graphics.toArgb
import com.todopia.core.epochDayOfIso

internal object WeekViews {
    fun column(context: Context, column: WeekColumn, style: WidgetStyle): RemoteViews {
        val tokens = style.theme.tokens
        val colors = tokens.colors
        val views = RemoteViews(context.packageName, R.layout.widget_week_column)
        views.setTextViewText(R.id.column_weekday, column.weekday)
        views.setTextColor(
            R.id.column_weekday,
            if (column.today) colors.foreground.toArgb() else colors.mutedForeground.toArgb()
        )
        views.setTextViewTextSize(R.id.column_weekday, TypedValue.COMPLEX_UNIT_SP, style.textSize.secondarySp)
        views.setTextViewText(R.id.column_number, column.number)
        views.setTextViewTextSize(
            R.id.column_number,
            TypedValue.COMPLEX_UNIT_SP,
            style.textSize.titleSp + NUMBER_EXTRA_SP
        )
        if (column.today) {
            // Today's number sits in the highlight's pill, as in the calendar's date cells.
            views.setViewVisibility(R.id.column_pill, View.VISIBLE)
            views.setImageViewResource(
                R.id.column_pill,
                ShapeBuckets.rectDrawable(ShapeBuckets.rect(tokens.shapes.radiusControl.value))
            )
            views.tintImage(R.id.column_pill, colors.brand)
            views.setTextColor(R.id.column_number, colors.brandForeground.toArgb())
        } else {
            views.setViewVisibility(R.id.column_pill, View.GONE)
            views.setTextColor(R.id.column_number, colors.foreground.toArgb())
        }
        views.removeAllViews(R.id.column_chips)
        for (chip in column.chips) views.addView(R.id.column_chips, chip(context, chip, style))
        if (column.more > 0) {
            views.setViewVisibility(R.id.column_more, View.VISIBLE)
            views.setTextViewText(R.id.column_more, column.moreText)
            views.setTextColor(R.id.column_more, colors.mutedForeground.toArgb())
            views.setTextViewTextSize(R.id.column_more, TypedValue.COMPLEX_UNIT_SP, style.textSize.chipSp)
        } else {
            views.setViewVisibility(R.id.column_more, View.GONE)
        }
        val epochDay = epochDayOfIso(column.dayIso)
        if (epochDay != null) {
            views.setOnClickPendingIntent(
                R.id.column_root,
                WidgetIntents.openDayPending(context, epochDay, column.dayIso)
            )
        }
        return views
    }

    private fun chip(context: Context, chip: WeekChip, style: WidgetStyle): RemoteViews {
        val tokens = style.theme.tokens
        val colors = tokens.colors
        val layout = if (chip.lines == 1) R.layout.widget_week_chip_single else R.layout.widget_week_chip
        val views = RemoteViews(context.packageName, layout)
        // A chip is a calendar card: the list's card fill, the won't-do tint with the list's edge kept (the calendar's rule).
        val palette = colors.hue(chip.hue)
        val surface = cardFill(colors, chip.hue, chip.mark)
        views.setImageViewResource(
            R.id.chip_fill,
            ShapeBuckets.rectDrawable(ShapeBuckets.rect(tokens.shapes.radiusCalendarCard.value))
        )
        views.tintImage(R.id.chip_fill, surface, chip.fade)
        if (tokens.shapes.cardEdge.value > 0f) {
            views.setViewVisibility(R.id.chip_edge, View.VISIBLE)
            views.setInt(R.id.chip_edge, "setBackgroundColor", palette.ink.faded(chip.fade))
        } else {
            views.setViewVisibility(R.id.chip_edge, View.GONE)
        }
        views.setTextViewText(R.id.chip_title, chip.title)
        views.setTextColor(R.id.chip_title, colors.cardText.faded(chip.fade))
        views.setTextViewTextSize(R.id.chip_title, TypedValue.COMPLEX_UNIT_SP, style.textSize.chipSp)
        if (chip.time != null) {
            views.setTextViewText(R.id.chip_time, chip.time)
            views.setTextColor(R.id.chip_time, colors.cardTextMuted.faded(chip.fade))
            views.setTextViewTextSize(R.id.chip_time, TypedValue.COMPLEX_UNIT_SP, style.textSize.chipSp)
        }
        return views
    }

    private const val NUMBER_EXTRA_SP = 2f
}
