// CalendarContent -> RemoteViews (spec 2026-11-25 §3): a thin renderer, every decision is in the content. Places are set with
// setters that exist on every API level the app supports: a TextView strut's setHeight gives a view its exact height, a
// LinearLayout's setWeightSum (its one weight-1 child takes 1 / weightSum of it, at the row's gravity) its left edge and
// width. Colours are the theme's tokens, as in the other widgets.
package com.todopia.feature.appwidget

import android.content.Context
import android.os.Build
import android.util.TypedValue
import android.view.View
import android.widget.RemoteViews
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.toArgb
import androidx.core.widget.RemoteViewsCompat
import kotlin.math.roundToInt

internal object CalendarViews {
    fun render(context: Context, content: CalendarContent, appWidgetId: Int): RemoteViews {
        val style = content.style
        val views = RemoteViews(context.packageName, R.layout.widget_calendar)
        val scale = Scale(context.resources.displayMetrics.density, content.hourDp)
        WidgetRenderer.background(views, style)
        header(context, views, content, appWidgetId)
        dayHeads(context, views, content, scale)
        lanes(context, views, content, appWidgetId, scale)
        views.setInt(R.id.cal_rule, "setBackgroundColor", style.theme.tokens.colors.border.toArgb())
        val items = RemoteViewsCompat.RemoteCollectionItems.Builder().setHasStableIds(true).setViewTypeCount(VIEW_TYPES)
        content.earlier?.let { items.addItem(EARLIER_ID, earlier(context, it, style, appWidgetId)) }
        for (band in content.bands) {
            items.addItem(band.startHour.toLong(), band(context, content, band, appWidgetId, scale))
        }
        RemoteViewsCompat.setRemoteAdapter(context, views, appWidgetId, R.id.widget_list, items.build())
        views.setPendingIntentTemplate(R.id.widget_list, WidgetIntents.template(context))
        return views
    }

    // --- Header ---

    private fun header(context: Context, views: RemoteViews, content: CalendarContent, id: Int) {
        val style = content.style
        val tokens = style.theme.tokens
        val colors = tokens.colors
        val header = content.header
        views.setTextViewText(R.id.header_title, header.title)
        views.setTextColor(R.id.header_title, colors.foreground.toArgb())
        views.setTextViewTextSize(R.id.header_title, TypedValue.COMPLEX_UNIT_SP, style.textSize.titleSp)
        WidgetRenderer.openDay(context, views, R.id.header_title, header.firstDayIso)
        for (arrow in intArrayOf(R.id.cal_prev, R.id.cal_next)) views.tintImage(arrow, colors.foreground)
        views.setOnClickPendingIntent(
            R.id.cal_prev,
            WidgetIntents.viewPending(context, id, WidgetIntents.ACTION_PAGE, -header.dayCount)
        )
        views.setOnClickPendingIntent(
            R.id.cal_next,
            WidgetIntents.viewPending(context, id, WidgetIntents.ACTION_PAGE, header.dayCount)
        )
        val pill = ShapeBuckets.rectDrawable(ShapeBuckets.rect(tokens.shapes.radiusControl.value))
        val showToday = header.paged && !header.compact
        views.setViewVisibility(R.id.cal_today, if (showToday) View.VISIBLE else View.GONE)
        views.setImageViewResource(R.id.cal_today_fill, pill)
        views.tintImage(R.id.cal_today_fill, colors.secondary)
        views.setTextColor(R.id.cal_today_text, colors.secondaryForeground.toArgb())
        views.setOnClickPendingIntent(
            R.id.cal_today,
            WidgetIntents.viewPending(context, id, WidgetIntents.ACTION_TODAY)
        )
        views.setViewVisibility(R.id.cal_days, if (header.compact) View.GONE else View.VISIBLE)
        views.setImageViewResource(R.id.cal_days_fill, pill)
        views.tintImage(R.id.cal_days_fill, colors.secondary)
        views.setTextViewText(R.id.cal_days_text, header.daysLabel)
        views.setTextColor(R.id.cal_days_text, colors.secondaryForeground.toArgb())
        views.setContentDescription(R.id.cal_days, context.getString(R.string.widget_cal_days, header.dayCount))
        views.setOnClickPendingIntent(
            R.id.cal_days,
            WidgetIntents.viewPending(
                context,
                id,
                WidgetIntents.ACTION_CYCLE_DAYS,
                CalendarModel.nextDays(header.dayCount)
            )
        )
        WidgetRenderer.addButton(context, views, style)
    }

    private fun dayHeads(context: Context, views: RemoteViews, content: CalendarContent, scale: Scale) {
        val style = content.style
        val tokens = style.theme.tokens
        val colors = tokens.colors
        views.setInt(R.id.cal_heads_gutter, "setWidth", scale.dp(content.gutterDp))
        views.removeAllViews(R.id.cal_heads)
        for (day in content.days) {
            val head = RemoteViews(context.packageName, R.layout.widget_cal_day_head)
            head.setTextViewText(R.id.head_weekday, day.weekday)
            head.setTextColor(R.id.head_weekday, colors.mutedForeground.toArgb())
            head.setTextViewTextSize(R.id.head_weekday, TypedValue.COMPLEX_UNIT_SP, style.textSize.chipSp)
            head.setTextViewText(R.id.head_number, day.number)
            head.setTextViewTextSize(R.id.head_number, TypedValue.COMPLEX_UNIT_SP, style.textSize.titleSp)
            if (day.today) {
                head.setViewVisibility(R.id.head_pill, View.VISIBLE)
                head.setImageViewResource(
                    R.id.head_pill,
                    ShapeBuckets.rectDrawable(ShapeBuckets.rect(tokens.shapes.radiusControl.value))
                )
                head.tintImage(R.id.head_pill, colors.brand)
                head.setTextColor(R.id.head_number, colors.brandForeground.toArgb())
            } else {
                head.setViewVisibility(R.id.head_pill, View.INVISIBLE)
                head.setTextColor(R.id.head_number, colors.foreground.toArgb())
            }
            head.setInt(R.id.head_root, "setBackgroundColor", washOf(style, day.weekend))
            head.setContentDescription(R.id.head_root, day.label)
            WidgetRenderer.openDay(context, head, R.id.head_root, day.dayIso)
            views.addView(R.id.cal_heads, head)
        }
    }

    // --- All-day lanes ---

    private fun lanes(context: Context, views: RemoteViews, content: CalendarContent, id: Int, scale: Scale) {
        views.removeAllViews(R.id.cal_lanes)
        val n = content.days.size
        for (slots in content.lanes) {
            val lane = RemoteViews(context.packageName, R.layout.widget_cal_lane)
            lane.setInt(R.id.lane_gutter, "setWidth", scale.dp(content.gutterDp))
            lane.removeAllViews(R.id.lane_slots)
            for (slot in slots) {
                val view = when (slot) {
                    is LaneSlot.Bar -> bar(context, content, slot, id)
                    is LaneSlot.More -> more(context, content.style, slot)
                }
                place(view, slot.col, slot.span, n)
                lane.addView(R.id.lane_slots, view)
            }
            views.addView(R.id.cal_lanes, lane)
        }
    }

    private fun bar(context: Context, content: CalendarContent, slot: LaneSlot.Bar, id: Int): RemoteViews {
        val style = content.style
        val row = slot.row
        val views = RemoteViews(context.packageName, R.layout.widget_cal_bar)
        surface(views, style, row, R.id.bar_fill, R.id.bar_edge)
        views.setTextViewText(R.id.bar_title, row.title)
        views.setTextColor(R.id.bar_title, style.theme.tokens.colors.cardText.faded(row.fade))
        views.setTextViewTextSize(R.id.bar_title, TypedValue.COMPLEX_UNIT_SP, style.textSize.secondarySp)
        views.setContentDescription(R.id.bar_root, row.description)
        val day = content.days[slot.col].dayIso
        views.setOnClickPendingIntent(
            R.id.bar_root,
            WidgetIntents.sheetPending(context, SheetSeed.of(id, row, day, style.theme.id))
        )
        val toggle = WidgetIntents.togglePending(context, id, row.taskId, row.occurrence, row.toggleTo)
        RowViews.box(views, row, style, card = true, response = CheckResponse.Pending(toggle))
        return views
    }

    private fun more(context: Context, style: WidgetStyle, slot: LaneSlot.More): RemoteViews {
        val views = RemoteViews(context.packageName, R.layout.widget_cal_more)
        views.setTextViewText(R.id.more_text, slot.text)
        views.setTextColor(R.id.more_text, style.theme.tokens.colors.mutedForeground.toArgb())
        views.setTextViewTextSize(R.id.more_text, TypedValue.COMPLEX_UNIT_SP, style.textSize.secondarySp)
        WidgetRenderer.openDay(context, views, R.id.more_text, slot.dayIso)
        return views
    }

    /** Puts a slot layout's child at day [col] of [n], [span] days wide (the outer row's sum: its left; the inner's: width). */
    private fun place(views: RemoteViews, col: Int, span: Int, n: Int) {
        val rest = (n - col).toFloat()
        views.setFloat(R.id.slot_outer, "setWeightSum", n / rest)
        views.setFloat(R.id.slot_inner, "setWeightSum", rest / span)
    }

    // --- The grid ---

    private fun earlier(context: Context, row: EarlierRow, style: WidgetStyle, id: Int): RemoteViews {
        val colors = style.theme.tokens.colors
        val views = RemoteViews(context.packageName, R.layout.widget_cal_earlier)
        views.setTextViewText(R.id.earlier_text, row.text)
        views.setTextColor(R.id.earlier_text, colors.mutedForeground.toArgb())
        views.setTextViewTextSize(R.id.earlier_text, TypedValue.COMPLEX_UNIT_SP, style.textSize.secondarySp)
        views.tintImage(R.id.earlier_icon, colors.mutedForeground)
        views.setOnClickFillInIntent(R.id.earlier_root, WidgetIntents.earlierFillIn(id))
        return views
    }

    private fun band(context: Context, content: CalendarContent, band: Band, id: Int, scale: Scale): RemoteViews {
        val style = content.style
        val colors = style.theme.tokens.colors
        val line = colors.border.toArgb()
        val views = RemoteViews(context.packageName, R.layout.widget_cal_band)
        views.setInt(R.id.band_strut, "setHeight", scale.px(band.minutes))
        views.setInt(R.id.band_gutter, "setWidth", scale.dp(content.gutterDp))
        views.removeAllViews(R.id.band_hours)
        for ((i, label) in band.labels.withIndex()) {
            val hour = RemoteViews(context.packageName, R.layout.widget_cal_hour)
            hour.setInt(R.id.hour_label, "setWidth", scale.dp(content.gutterDp))
            hour.setInt(R.id.hour_label, "setHeight", scale.span(i * MINUTES_PER_HOUR, MINUTES_PER_HOUR))
            hour.setTextViewText(R.id.hour_label, label)
            hour.setTextColor(R.id.hour_label, colors.mutedForeground.toArgb())
            if (style.textSize.chipSp != HOUR_TEXT_SP) {
                hour.setTextViewTextSize(R.id.hour_label, TypedValue.COMPLEX_UNIT_SP, style.textSize.chipSp)
            }
            hour.setInt(R.id.hour_line, "setBackgroundColor", line)
            views.addView(R.id.band_hours, hour)
        }
        views.removeAllViews(R.id.band_columns)
        for (column in band.columns) views.addView(R.id.band_columns, column(context, content, band, column, id, scale))
        return views
    }

    private fun column(
        context: Context,
        content: CalendarContent,
        band: Band,
        column: BandColumn,
        id: Int,
        scale: Scale
    ): RemoteViews {
        val style = content.style
        val colors = style.theme.tokens.colors
        // A fresh nested view (the band re-adds its columns): only what differs from the layout is set.
        val views = RemoteViews(context.packageName, R.layout.widget_cal_column)
        if (column.weekend) views.setInt(R.id.column_root, "setBackgroundColor", washOf(style, weekend = true))
        views.setInt(R.id.column_rule, "setBackgroundColor", colors.border.toArgb())
        if (band.labels.size == 1) {
            // One hour: the cells view is its empty hour.
            emptyHour(context, views, R.id.column_cells, column.dayIso, band.startHour, band.labels[0], id, style)
        } else {
            for ((i, label) in band.labels.withIndex()) {
                val cell = RemoteViews(context.packageName, R.layout.widget_cal_cell)
                cell.setInt(R.id.cell, "setHeight", scale.span(i * MINUTES_PER_HOUR, MINUTES_PER_HOUR))
                emptyHour(context, cell, R.id.cell, column.dayIso, band.startHour + i, label, id, style)
                views.addView(R.id.column_cells, cell)
            }
        }
        for (card in column.cards) views.addView(R.id.column_cards, card(context, style, card, id, scale))
        column.nowMin?.let { views.addView(R.id.column_cards, now(context, style, it, band.minutes, scale)) }
        return views
    }

    /** An empty hour [viewId] of [views]: its tap adds a task there (the sheet in create mode). */
    private fun emptyHour(
        context: Context,
        views: RemoteViews,
        viewId: Int,
        dayIso: String,
        hour: Int,
        label: String,
        id: Int,
        style: WidgetStyle
    ) {
        views.setContentDescription(viewId, context.getString(R.string.widget_cal_new_at, label))
        val seed = SheetSeed.create(id, dayIso, hour, style.theme.id)
        if (nestedFillIns()) {
            views.setOnClickFillInIntent(viewId, WidgetIntents.createFillIn(seed))
        } else {
            views.setOnClickPendingIntent(viewId, WidgetIntents.sheetPending(context, seed))
        }
    }

    /**
     * A card: a fresh nested view (its column is re-added with every render), so only what differs from
     * widget_cal_card.xml is set — every action is parcelled to the launcher, for every card.
     */
    private fun card(context: Context, style: WidgetStyle, card: CardSlot, id: Int, scale: Scale): RemoteViews {
        val colors = style.theme.tokens.colors
        val row = card.row
        val views = RemoteViews(context.packageName, R.layout.widget_cal_card)
        val top = scale.px(card.topMin)
        if (top > 0) views.setViewPadding(R.id.slot_outer, 0, top, 0, 0)
        if (card.left >
            0f
        ) {
            views.setFloat(R.id.slot_outer, "setWeightSum", 1f / (1f - card.left.coerceIn(0f, MAX_LEFT)))
        }
        // The edge is the strut: its height plus its 1 dp bottom margin is the card's.
        val height = scale.span(card.topMin, card.heightMin) - scale.dp(CARD_GAP_DP)
        views.setInt(R.id.card_strut, "setHeight", height.coerceAtLeast(0))
        surface(views, style, row, R.id.card_fill, R.id.card_strut)
        val size = style.textSize.secondarySp
        if (card.lines == 0) {
            views.setViewVisibility(R.id.card_text, View.GONE)
        } else {
            views.setTextViewText(R.id.card_title, row.title)
            views.setTextColor(R.id.card_title, colors.cardText.faded(row.fade))
            if (size != CARD_TEXT_SP) views.setTextViewTextSize(R.id.card_title, TypedValue.COMPLEX_UNIT_SP, size)
            val time = row.time
            if (card.lines < 2 || time == null) {
                views.setViewVisibility(R.id.card_time, View.GONE)
            } else {
                views.setTextViewText(R.id.card_time, time)
                views.setTextColor(R.id.card_time, colors.cardTextMuted.faded(row.fade))
                if (size != CARD_TEXT_SP) views.setTextViewTextSize(R.id.card_time, TypedValue.COMPLEX_UNIT_SP, size)
            }
            val response = if (nestedFillIns()) {
                CheckResponse.FillIn(WidgetIntents.toggleFillIn(row.taskId, row.occurrence, row.toggleTo))
            } else {
                CheckResponse.Pending(
                    WidgetIntents.togglePending(context, id, row.taskId, row.occurrence, row.toggleTo)
                )
            }
            RowViews.box(views, row, style, card = true, response = response, fresh = true)
        }
        views.setContentDescription(R.id.card_root, row.description)
        val seed = SheetSeed.of(id, card, style.theme.id)
        if (nestedFillIns()) {
            views.setOnClickFillInIntent(R.id.card_root, WidgetIntents.editFillIn(seed))
        } else {
            views.setOnClickPendingIntent(R.id.card_root, WidgetIntents.sheetPending(context, seed))
        }
        return views
    }

    /**
     * Whether the taps inside a band (a card, its box, an empty hour) are fill-ins. Those views sit in RemoteViews nested in
     * the band, a collection item: from API 33 the platform passes the item's collection flag down to them (fill-ins work,
     * pending intents are refused); up to API 32 it does not (fill-ins are dropped, pending intents work), so there each tap
     * carries a pending intent of its own, as the bars outside the list do (found by CalendarRendererTest on API 26–32).
     */
    private fun nestedFillIns(): Boolean = Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU

    /**
     * The now line at [minute] of a band [bandMinutes] long: its 8 dp row centred on the minute, kept inside the band (a
     * row past the band's end would stretch the item), so in a band's first and last few minutes it sits at its edge.
     */
    private fun now(context: Context, style: WidgetStyle, minute: Int, bandMinutes: Int, scale: Scale): RemoteViews {
        val ink = style.theme.tokens.colors.brandLine
        val views = RemoteViews(context.packageName, R.layout.widget_cal_now)
        val top = scale.px(minute) - scale.dp(NOW_HALF_DP)
        views.setInt(R.id.now_top, "setHeight", top.coerceIn(0, scale.px(bandMinutes) - 2 * scale.dp(NOW_HALF_DP)))
        views.setInt(R.id.now_line, "setBackgroundColor", ink.faded(NOW_LINE_ALPHA))
        views.tintImage(R.id.now_dot, ink)
        return views
    }

    // --- Pieces ---

    /**
     * A card's or bar's fill (the list's card fill, `--pop-<hue>-card`; the theme's won't-do tint for won't do) and its
     * list-coloured edge: [fresh] views
     * (cards) keep what their layout already says. A card's edge is its strut, so a theme without edges makes it clear,
     * never gone.
     */
    private fun surface(
        views: RemoteViews,
        style: WidgetStyle,
        row: RowContent,
        fillId: Int,
        edgeId: Int,
        fresh: Boolean = true
    ) {
        val tokens = style.theme.tokens
        val colors = tokens.colors
        val palette = colors.hue(row.hue)
        val fill = ShapeBuckets.rectDrawable(ShapeBuckets.rect(tokens.shapes.radiusCalendarCard.value))
        if (!fresh || fill != R.drawable.widget_rect_4) views.setImageViewResource(fillId, fill)
        views.tintImage(
            fillId,
            cardFill(colors, row.hue, row.mark),
            row.fade,
            fresh
        )
        val edge = if (tokens.shapes.cardEdge.value > 0f) palette.ink.faded(row.fade) else Color.Transparent.toArgb()
        views.setInt(edgeId, "setBackgroundColor", edge)
    }

    /** The weekend wash of the calendar (TimeGrid's `weekendWash`), transparent on weekdays. */
    private fun washOf(style: WidgetStyle, weekend: Boolean): Int {
        if (!weekend) return Color.Transparent.toArgb()
        val colors = style.theme.tokens.colors
        return if (colors.isDark) Color.Black.faded(DARK_WASH) else colors.foreground.faded(LIGHT_WASH)
    }

    /** Minutes and dp to px, rounded so that consecutive spans add up to their sum (no drift down a band). */
    private class Scale(private val density: Float, private val hourDp: Int) {
        fun dp(dp: Int): Int = (dp * density).roundToInt()

        fun px(minutes: Int): Int = (minutes * hourDp * density / MINUTES_PER_HOUR).roundToInt()

        /** The px of [length] minutes starting [from] minutes into the band. */
        fun span(from: Int, length: Int): Int = px(from + length) - px(from)
    }

    private const val VIEW_TYPES = 2
    private const val EARLIER_ID = -1L
    private const val NOW_HALF_DP = 4

    /** widget_cal_hour.xml: the hour label's size. */
    private const val HOUR_TEXT_SP = 11f

    /** widget_cal_card.xml: the card text's size and the strut's bottom margin. */
    private const val CARD_TEXT_SP = 12f
    private const val CARD_GAP_DP = 1
    private const val NOW_LINE_ALPHA = 0.5f
    private const val DARK_WASH = 0.22f
    private const val LIGHT_WASH = 0.04f

    /** A card's left edge never reaches the column's right edge (a weight sum must stay finite). */
    private const val MAX_LEFT = 0.95f
}
