// Port of web/src/lib/model/header-order.ts `startGroup`, `groupAt` (ADR 0021): the header bars that start on one day,
// the task's own and the virtual occurrences of series, in the header's order — what a header reorder rewrites.
package com.todopia.appmands

import com.todopia.core.wallClock
import com.todopia.model.calendar.calendarSeries
import com.todopia.model.calendar.dayItems
import com.todopia.model.calendar.headerOrder
import com.todopia.model.calendar.occurrenceItems
import com.todopia.model.header.HeaderBar

/** The start group of epoch day [day] on the device's clock, as the bars `headerDropKeys` reads. */
internal fun CommandContext.headerGroup(day: Int): List<HeaderBar> {
    val own = dayItems(reader, day, zone).header
    val virtual = occurrenceItems(calendarSeries(reader), day, day, zone) { tz -> wallClock(now, tz).day }.header
    return (own + virtual).filter { it.from == day }.sortedWith(headerOrder).map { HeaderBar(it.task, it.key) }
}
