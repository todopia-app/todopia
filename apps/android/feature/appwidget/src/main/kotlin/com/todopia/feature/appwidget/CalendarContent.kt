// No web twin: what the Calendar widget shows, as plain data (spec 2026-11-25 §3): every place is a fraction of its column or
// minutes of its band, never a dp of the widget's width (the launcher's reported sizes are approximate).
package com.todopia.feature.appwidget

/** The Calendar widget: the header, the date row, the all-day lanes, then the grid's bands. */
internal data class CalendarContent(
    override val style: WidgetStyle,
    val header: CalendarHeader,
    val days: List<DayHead>,
    /** The all-day lanes, top first; each holds its slots left to right, none overlapping. */
    val lanes: List<List<LaneSlot>>,
    /** The row above the first band when the list does not start at 0:00. */
    val earlier: EarlierRow?,
    val bands: List<Band>,
    val gutterDp: Int,
    val hourDp: Int
) : WidgetContent {
    override val kind: WidgetKind get() = WidgetKind.CALENDAR
}

/**
 * The header: [title] (the months shown, or the first day's date when [compact]); [paged] when the first day is not today
 * (the Today button shows); [daysLabel] the day count's chip ("3d"); [dayCount] the shown days (the paging step).
 */
internal data class CalendarHeader(
    val title: String,
    val firstDayIso: String,
    val paged: Boolean,
    val daysLabel: String,
    val dayCount: Int,
    val compact: Boolean
)

/** A day of the date row; [weekend] when the synced "Highlight weekends" tints it; [label] its accessible name. */
internal data class DayHead(
    val dayIso: String,
    val weekday: String,
    val number: String,
    val today: Boolean,
    val weekend: Boolean,
    val label: String
)

/** A slot of an all-day lane: [col] is its first shown day (0-based) and [span] the days it covers. */
internal sealed interface LaneSlot {
    val col: Int
    val span: Int

    /** A bar (an all-day task, or a timed one over several days). */
    data class Bar(val row: RowContent, override val col: Int, override val span: Int) : LaneSlot

    /** The bars of a day that did not fit: "+N", opening the app on that day. */
    data class More(override val col: Int, val count: Int, val text: String, val dayIso: String) : LaneSlot {
        override val span: Int get() = 1
    }
}

/** "⌃ Earlier · 2": the hours above the first band, folded. */
internal data class EarlierRow(val text: String)

/** One item of the grid: [hours] whole hours from [startHour], with an hour label each and a column per shown day. */
internal data class Band(val startHour: Int, val hours: Int, val labels: List<String>, val columns: List<BandColumn>) {
    val minutes: Int get() = hours * MINUTES_PER_HOUR
}

/** A day's part of a band: its cards in drawing order (later cascade columns on top) and the now line's minute. */
internal data class BandColumn(
    val dayIso: String,
    val cards: List<CardSlot>,
    /** Minutes from the band's start to the now line; null when now is not in this day and band. */
    val nowMin: Int?,
    val weekend: Boolean
)

/**
 * A timed card placed in its band: [topMin] and [heightMin] from the band's start, [left] the fraction of the column where it
 * starts (it runs to the right edge: the cascade); [lines] the text lines that fit (CardFit); [startMin] / [endMin] its
 * wall minutes of [dayIso] (what the sheet opens on).
 */
internal data class CardSlot(
    val row: RowContent,
    val topMin: Int,
    val heightMin: Int,
    val left: Float,
    val lines: Int,
    val dayIso: String,
    val startMin: Int,
    val endMin: Int
)
