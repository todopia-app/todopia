// No web twin: what a widget shows, as plain data (rows, words, colours) the renderer turns into RemoteViews.
package com.todopia.feature.appwidget

import com.todopia.ui.theme.ListHue
import com.todopia.ui.theme.Priority
import com.todopia.ui.theme.ThemeId

/** The look a widget wears: the theme tokens it reads, the text size and the background's opacity (0-100). */
internal data class WidgetStyle(val theme: ThemeId, val textSize: WidgetTextSize, val opacity: Int)

/** What a row's checkbox shows (a note never reaches the widgets: the calendar views drop it). */
internal enum class RowMark { OPEN, DONE, WONT_DO }

/** A day's progress ring: [done] of [total], drawn closed (filled with a check) when every counted task is done. */
internal data class RingContent(val done: Int, val total: Int, val label: String) {
    val closed: Boolean get() = total > 0 && done == total
}

/**
 * One task (or occurrence) of an agenda. Colours are the theme's: [hue] (the list's) gives the edge, [priority] the open
 * box's border; [fade] is the opacity of the whole row.
 */
internal data class RowContent(
    /** A stable id for the collection (the day and the item key). */
    val key: Long,
    val taskId: String,
    /** The occurrence date (`YYYY-MM-DD`) a repeating task's row stands for, null for a plain task. */
    val occurrence: String?,
    val title: String,
    /** "2:00-10:15 AM" for a timed card, the start for a bar that began today, null for an all-day row. */
    val time: String?,
    val mark: RowMark,
    val hue: ListHue,
    val priority: Priority,
    val fade: Float,
    val checkLabel: String,
    val description: String
) {
    /** The state a tap on the checkbox asks for: an open row completes, a done or won't-do row reopens. */
    val toggleTo: Boolean get() = mark == RowMark.OPEN
}

/** The top of the Day and Days widgets: two lines and, when it has something to say, the day's ring. */
internal data class WidgetHeader(val title: String, val subtitle: String, val dayIso: String, val ring: RingContent?)

/** The widgets' content, one shape per kind. */
internal sealed interface WidgetContent {
    val style: WidgetStyle
    val kind: WidgetKind
}

/** The Day widget: a header, then all-day rows, then timed rows; [empty] says what to show when there are none. */
internal data class DayContent(
    override val style: WidgetStyle,
    val header: WidgetHeader,
    val rows: List<RowContent>,
    val empty: String
) : WidgetContent {
    override val kind: WidgetKind get() = WidgetKind.DAY
}

/** An entry of the Days agenda: a day header, a row or a day's empty line. */
internal sealed interface AgendaItem {
    data class Day(val dayIso: String, val title: String, val subtitle: String, val ring: RingContent?) : AgendaItem

    data class Row(val row: RowContent) : AgendaItem

    data class Empty(val dayIso: String, val text: String) : AgendaItem
}

/** The Days widget: the agenda of 2-7 days as one list under day headers. */
internal data class DaysContent(
    override val style: WidgetStyle,
    val header: WidgetHeader,
    val items: List<AgendaItem>
) : WidgetContent {
    override val kind: WidgetKind get() = WidgetKind.DAYS
}

/** A week column's chip: the task's time and title on its list's card fill ([hue]) with its ink for the edge. */
internal data class WeekChip(
    val taskId: String,
    val title: String,
    val time: String?,
    val hue: ListHue,
    val mark: RowMark,
    val fade: Float
) {
    /** The text lines the chip takes: a timed chip shows its time and its title (two), an all-day chip its title (one). */
    val lines: Int get() = if (time == null) 1 else 2
}

/** One day of the Week widget: [more] is how many chips did not fit under it. */
internal data class WeekColumn(
    val dayIso: String,
    val weekday: String,
    val number: String,
    val today: Boolean,
    val chips: List<WeekChip>,
    val more: Int,
    val moreText: String
)

/** The Week widget: [columns] days side by side. */
internal data class WeekContent(override val style: WidgetStyle, val columns: List<WeekColumn>) : WidgetContent {
    override val kind: WidgetKind get() = WidgetKind.WEEK
}
