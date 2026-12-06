// The rows of the Day and Days agendas as RemoteViews (spec §9): the card anatomy of the calendar (web Card.svelte) in a
// row: a list-coloured edge, the priority-toned box, the title and the time range, faded when done / won't do / upcoming.
package com.todopia.feature.appwidget

import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.res.ColorStateList
import android.os.Build
import android.util.TypedValue
import android.view.View
import android.widget.RemoteViews
import androidx.annotation.DrawableRes
import androidx.annotation.RequiresApi
import androidx.compose.ui.graphics.toArgb

internal object RowViews {
    /** A task row of an agenda. */
    fun task(context: Context, row: RowContent, style: WidgetStyle): RemoteViews {
        val tokens = style.theme.tokens
        val colors = tokens.colors
        val views = RemoteViews(context.packageName, R.layout.widget_row)
        views.setInt(R.id.row_edge, "setBackgroundColor", colors.hue(row.hue).ink.faded(row.fade))
        views.setTextViewText(R.id.row_title, row.title)
        views.setTextColor(R.id.row_title, colors.foreground.faded(row.fade))
        views.setTextViewTextSize(R.id.row_title, TypedValue.COMPLEX_UNIT_SP, style.textSize.titleSp)
        if (row.time == null) {
            views.setViewVisibility(R.id.row_time, View.GONE)
        } else {
            views.setViewVisibility(R.id.row_time, View.VISIBLE)
            views.setTextViewText(R.id.row_time, row.time)
            views.setTextColor(R.id.row_time, colors.mutedForeground.faded(row.fade))
            views.setTextViewTextSize(R.id.row_time, TypedValue.COMPLEX_UNIT_SP, style.textSize.secondarySp)
        }
        views.setContentDescription(R.id.row_root, row.description)
        views.setOnClickFillInIntent(R.id.row_root, WidgetIntents.openTaskFillIn(row.taskId, row.occurrence))
        box(views, row, style)
        return views
    }

    /**
     * The checkbox of [row] in [views] (the `row_check` and `row_mark` views of an agenda row, a calendar card or a bar):
     * [card] picks the card's smaller box; [toggle] is what a tap sends (a collection's fill-in by default; a bar outside the
     * collection passes a pending intent's response instead, see [CalendarViews]).
     */
    fun box(
        views: RemoteViews,
        row: RowContent,
        style: WidgetStyle,
        card: Boolean = false,
        response: CheckResponse = CheckResponse.FillIn(
            WidgetIntents.toggleFillIn(row.taskId, row.occurrence, row.toggleTo)
        ),
        fresh: Boolean = false
    ) {
        val tokens = style.theme.tokens
        val colors = tokens.colors
        val shape = ShapeBuckets.check(tokens.shapes.radiusCheck.value)
        if (row.mark == RowMark.WONT_DO) {
            // The cross is not a checked state: an image whose tap reopens the task.
            views.setViewVisibility(R.id.row_check, View.GONE)
            views.setViewVisibility(R.id.row_mark, View.VISIBLE)
            views.setImageViewResource(R.id.row_mark, shape.cross)
            views.tintImage(R.id.row_mark, colors.mutedForeground, row.fade)
            views.setContentDescription(R.id.row_mark, row.checkLabel)
            response.onClick(views, R.id.row_mark)
            return
        }
        // A fresh card's layout already hides the cross and shows the box (a reapplied row may be either).
        if (!fresh) {
            views.setViewVisibility(R.id.row_mark, View.GONE)
            views.setViewVisibility(R.id.row_check, View.VISIBLE)
        }
        val done = row.mark == RowMark.DONE
        // A checked box on a card is the card's (`--card-check`: Neon's lit cards take a dark box), in a row the primary.
        val filled = if (card) colors.cardCheck else colors.primary
        val outline = colors.priorityTone(row.priority)
        views.setContentDescription(R.id.row_check, row.checkLabel)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            val selector = if (card) shape.cardSelector else shape.selector
            val drawn = !(fresh && selector == R.drawable.widget_cal_check_6)
            checkBox(
                views,
                selector.takeIf {
                    drawn
                },
                done,
                fresh,
                filled.faded(row.fade),
                outline.faded(row.fade),
                response
            )
        } else {
            views.setImageViewResource(R.id.row_check, if (done) shape.on else shape.off)
            views.tintImage(R.id.row_check, if (done) filled else outline, row.fade)
            response.onClick(views, R.id.row_check)
        }
    }

    /**
     * API 31+: a real check box that flips at once on the launcher's side (its check response carries the new state to the
     * trampoline as `EXTRA_CHECKED`); the whole button drawable is tinted, the box primary when checked, the priority's
     * tone otherwise, and the check mark is a hole in the filled box.
     */
    @RequiresApi(Build.VERSION_CODES.S)
    private fun checkBox(
        views: RemoteViews,
        @DrawableRes selector: Int?,
        done: Boolean,
        fresh: Boolean,
        filled: Int,
        outline: Int,
        response: CheckResponse
    ) {
        // Null: the layout's own drawable (a fresh card's).
        if (selector != null) views.setInt(R.id.row_check, "setButtonDrawable", selector)
        // A fresh card's box starts unchecked; a reapplied row's may be either.
        if (!fresh || done) views.setCompoundButtonChecked(R.id.row_check, done)
        val tint =
            ColorStateList(arrayOf(intArrayOf(android.R.attr.state_checked), intArrayOf()), intArrayOf(filled, outline))
        views.setColorStateList(R.id.row_check, "setButtonTintList", tint)
        views.setOnCheckedChangeResponse(R.id.row_check, response.remote())
    }

    /** A day's header in the Days agenda: its name, the date after it and the day's ring. */
    fun day(context: Context, item: AgendaItem.Day, style: WidgetStyle, density: Float): RemoteViews {
        val tokens = style.theme.tokens
        val views = RemoteViews(context.packageName, R.layout.widget_agenda_day)
        views.setTextViewText(R.id.agenda_title, item.title)
        views.setTextColor(R.id.agenda_title, tokens.colors.foreground.toArgb())
        views.setTextViewTextSize(R.id.agenda_title, TypedValue.COMPLEX_UNIT_SP, style.textSize.titleSp)
        views.setTextViewText(R.id.agenda_subtitle, item.subtitle)
        views.setTextColor(R.id.agenda_subtitle, tokens.colors.mutedForeground.toArgb())
        views.setTextViewTextSize(R.id.agenda_subtitle, TypedValue.COMPLEX_UNIT_SP, style.textSize.secondarySp)
        val ring = item.ring
        if (ring == null) {
            views.setViewVisibility(R.id.agenda_ring, View.GONE)
        } else {
            views.setViewVisibility(R.id.agenda_ring, View.VISIBLE)
            views.setImageViewBitmap(R.id.agenda_ring, RingBitmap.draw(ring, tokens, ringPx(density, AGENDA_RING_DP)))
            views.setContentDescription(R.id.agenda_ring, ring.label)
        }
        views.setOnClickFillInIntent(R.id.agenda_root, WidgetIntents.openDayFillIn(item.dayIso))
        return views
    }

    /** A day with nothing on it. */
    fun empty(context: Context, item: AgendaItem.Empty, style: WidgetStyle): RemoteViews {
        val views = RemoteViews(context.packageName, R.layout.widget_agenda_empty)
        views.setTextViewText(R.id.empty_text, item.text)
        views.setTextColor(R.id.empty_text, style.theme.tokens.colors.mutedForeground.toArgb())
        views.setTextViewTextSize(R.id.empty_text, TypedValue.COMPLEX_UNIT_SP, style.textSize.secondarySp)
        views.setOnClickFillInIntent(R.id.empty_text, WidgetIntents.openDayFillIn(item.dayIso))
        return views
    }

    fun ringPx(density: Float, dp: Int): Int = (dp * density).toInt().coerceAtLeast(1)

    private const val AGENDA_RING_DP = 20
}

/** What a checkbox's tap sends: a collection item's fill-in, or (outside a collection) a pending intent. */
internal sealed interface CheckResponse {
    /** Sets the tap of the image fallback (below API 31) or of the won't-do mark. */
    fun onClick(views: RemoteViews, viewId: Int)

    /** The API 31 check response (the launcher adds the new state as `EXTRA_CHECKED`). */
    @RequiresApi(Build.VERSION_CODES.S)
    fun remote(): RemoteViews.RemoteResponse

    class FillIn(val intent: Intent) : CheckResponse {
        override fun onClick(views: RemoteViews, viewId: Int) = views.setOnClickFillInIntent(viewId, intent)

        @RequiresApi(Build.VERSION_CODES.S)
        override fun remote(): RemoteViews.RemoteResponse = RemoteViews.RemoteResponse.fromFillInIntent(intent)
    }

    class Pending(val intent: PendingIntent) : CheckResponse {
        override fun onClick(views: RemoteViews, viewId: Int) = views.setOnClickPendingIntent(viewId, intent)

        @RequiresApi(Build.VERSION_CODES.S)
        override fun remote(): RemoteViews.RemoteResponse = RemoteViews.RemoteResponse.fromPendingIntent(intent)
    }
}
