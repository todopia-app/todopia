// The calendar items of the days the widgets show: model/calendar (dayItems, occurrenceItems, mergeHeader) over one
// window shared by every widget of an update pass. Ports web/src/lib/features/calendar/calendar-state.svelte.ts's merge of a
// day's own items with its virtual occurrences.
package com.todopia.feature.appwidget

import com.todopia.core.wallClock
import com.todopia.model.calendar.CalendarItem
import com.todopia.model.calendar.GridItem
import com.todopia.model.calendar.HeaderItem
import com.todopia.model.calendar.calendarSeries
import com.todopia.model.calendar.dayItems
import com.todopia.model.calendar.mergeHeader
import com.todopia.model.calendar.occurrenceItems
import com.todopia.model.store.PlannerReader
import java.time.Instant
import java.time.ZoneId

/** The items of the local days [fromDay]..[toDay] (epoch days): timed cards and header bars, occurrences included. */
internal class WidgetWindow(val fromDay: Int, val toDay: Int, val grid: List<GridItem>, val header: List<HeaderItem>) {
    private val byDay = HashMap<Int, List<CalendarItem>>()

    /**
     * What a day's agenda lists, in order: the all-day bars (the header's order), then the timed items by start (a timed
     * bar, a task that crosses a midnight, starts at 0:00 on the days after its first), longer first, then id.
     */
    fun entries(day: Int): List<CalendarItem> = byDay.getOrPut(day) {
        val allDay = ArrayList<CalendarItem>()
        val timed = ArrayList<CalendarItem>()
        for (bar in header) {
            if (day < bar.from || day > bar.to) continue
            if (bar.startMin == null) allDay += bar else timed += bar
        }
        for (card in grid) if (card.day == day) timed += card
        timed.sortWith(TimedOrder(day))
        allDay + timed
    }

    private class TimedOrder(private val day: Int) : Comparator<CalendarItem> {
        override fun compare(a: CalendarItem, b: CalendarItem): Int {
            val byStart = startOf(a).compareTo(startOf(b))
            if (byStart != 0) return byStart
            val byEnd = endOf(b).compareTo(endOf(a))
            return if (byEnd != 0) byEnd else a.id.compareTo(b.id)
        }

        private fun startOf(i: CalendarItem): Int = when (i) {
            is GridItem -> i.startMin
            is HeaderItem -> if (day == i.from) i.startMin ?: 0 else 0
        }

        // A bar runs past the day's end, so it is the longest.
        private fun endOf(i: CalendarItem): Int = if (i is GridItem) i.endMin else MINUTES_PER_DAY
    }

    companion object {
        private const val MINUTES_PER_DAY = 1440

        /** The window over [reader]; [now] decides which occurrences are past (the calendar's "C1" rule). */
        fun of(reader: PlannerReader, fromDay: Int, toDay: Int, zone: ZoneId, now: Instant): WidgetWindow {
            val own = dayItems(reader, fromDay, toDay, zone)
            val virtual = occurrenceItems(calendarSeries(reader), fromDay, toDay, zone) { z -> wallClock(now, z).day }
            return WidgetWindow(
                fromDay,
                toDay,
                own.grid + virtual.grid,
                mergeHeader(listOf(own.header, virtual.header))
            )
        }
    }
}
