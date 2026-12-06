// Port of web/src/lib/model/calendar.ts (dayItems, calendarSeries, occurrenceItems)
package com.todopia.model.calendar

import com.todopia.core.epochDayOfIso
import com.todopia.core.isoOfEpochDay
import com.todopia.model.repeat.RepeatMode
import com.todopia.model.repeat.Series
import com.todopia.model.schedule.Schedule
import com.todopia.model.store.PlannerReader
import java.time.ZoneId
import todopia.sync.v1.ScheduleKind
import todopia.sync.v1.Task
import todopia.sync.v1.TaskStatus

/**
 * What a window of days shows: [grid] the timed cards (each on its [GridItem.day]; by day, start, longer first, id)
 * and [header] the bars (all-day tasks and timed tasks crossing a local midnight, each once, [headerOrder]).
 */
data class DayItems(val grid: List<GridItem>, val header: List<HeaderItem>) {
    companion object {
        val EMPTY = DayItems(emptyList(), emptyList())
    }
}

private val GRID_ORDER: Comparator<GridItem> = Comparator { a, b ->
    if (a.day != b.day) return@Comparator a.day.compareTo(b.day)
    if (a.startMin != b.startMin) return@Comparator a.startMin.compareTo(b.startMin)
    if (a.endMin != b.endMin) return@Comparator b.endMin.compareTo(a.endMin)
    a.id.compareTo(b.id)
}

/** What shows on the calendar: live, not in the backlog, never a note. Done and won't-do tasks show (flagged). */
private fun shown(t: Task): Boolean =
    t.deleted_at == null && t.status != TaskStatus.TASK_STATUS_BACKLOG && t.status != TaskStatus.TASK_STATUS_NOTE

/** A due-mode series' current occurrence (its items carry it); null for any other task. */
private fun currentOcc(t: Task): String? {
    if (t.rrule.isEmpty()) return null
    val s = Series.of(t) ?: return null
    return if (s.mode == RepeatMode.DUE) isoOfEpochDay(s.anchor) else null
}

/**
 * The live, non-backlog tasks of the local days [fromDay]..[toDay] (epoch days) of [zone], split the way the calendar
 * draws them: timed tasks inside a day are cards, all-day tasks and timed tasks that cross a local midnight are bars
 * (carrying their whole span). Tasks only: the virtual occurrences of repeating tasks are [occurrenceItems].
 */
fun dayItems(reader: PlannerReader, fromDay: Int, toDay: Int, zone: ZoneId): DayItems {
    require(fromDay <= toDay) { "empty day range $fromDay..$toDay" }
    val grid = ArrayList<GridItem>()
    val header = LinkedHashMap<String, HeaderItem>()
    val bounds = BoundsCache(zone)
    // The instants the window covers: a timed task outside them cannot meet any of its days.
    val lo = bounds.of(fromDay).start
    val hi = bounds.of(toDay).end
    for (t in reader.tasks.values) {
        if (!shown(t)) continue
        val done = t.status == TaskStatus.TASK_STATUS_DONE
        val wontDo = t.status == TaskStatus.TASK_STATUS_WONT_DO
        when (t.schedule_kind) {
            ScheduleKind.SCHEDULE_KIND_ALL_DAY -> {
                val from = epochDayOfIso(t.start_date) ?: continue
                val end = if (t.end_date.isEmpty()) null else epochDayOfIso(t.end_date)
                val to = if (end == null) from else maxOf(from, end)
                if (from > toDay || to < fromDay) continue
                header[t.id] = HeaderItem(
                    id = t.id,
                    task = t.id,
                    occ = currentOcc(t),
                    from = from,
                    to = to,
                    key = t.header_sort_key.ifEmpty { null },
                    done = done,
                    wontDo = wontDo
                )
            }

            ScheduleKind.SCHEDULE_KIND_TIMED -> {
                val startAt = t.start_at ?: continue
                val startMs = startMsOf(startAt)
                val endMs = endMsOf(t.end_at, startMs)
                if (startMs >= hi || maxOf(endMs, startMs + 1) <= lo) continue
                placeAcross(startMs, endMs, fromDay, toDay, zone, bounds) { day, p ->
                    when (p) {
                        is Placed.Card -> grid += GridItem(
                            id = t.id,
                            task = t.id,
                            occ = currentOcc(t),
                            day = day,
                            startMin = p.startMin,
                            endMin = p.endMin,
                            done = done,
                            wontDo = wontDo
                        )

                        is Placed.Bar -> header[t.id] = HeaderItem(
                            id = t.id,
                            task = t.id,
                            occ = currentOcc(t),
                            from = p.from,
                            to = p.to,
                            startMin = p.startMin,
                            key = t.header_sort_key.ifEmpty { null },
                            done = done,
                            wontDo = wontDo
                        )
                    }
                }
            }

            else -> Unit
        }
    }
    grid.sortWith(GRID_ORDER)
    return DayItems(grid, header.values.sortedWith(headerOrder))
}

/** [dayItems] of one day. */
fun dayItems(reader: PlannerReader, day: Int, zone: ZoneId): DayItems = dayItems(reader, day, day, zone)

/**
 * The items of [day] among those of a window that holds it: the same as [dayItems] of that one day (a card is placed
 * per day, a bar carries its whole span whatever the window), so one pass over the tasks serves a window's days
 * (Android: the calendar reads a week per pass instead of a pass per day).
 */
fun DayItems.on(day: Int): DayItems {
    val g = grid.filter { it.day == day }
    val h = header.filter { it.from <= day && it.to >= day }
    return if (g.isEmpty() && h.isEmpty()) DayItems.EMPTY else DayItems(g, h)
}

/** A due-mode series as the calendar expands it: the task id and header key beside its [Series]. */
class CalendarSeries(val id: String, val key: String, val series: Series)

/**
 * The series whose virtual occurrences the calendar draws: live, not closed, not in the backlog, due mode (a
 * completion-mode series has none). Build it once per revision for every rendered day ([Series.of] reads the task's
 * fields), so [occurrenceItems] reads plain objects only.
 */
fun calendarSeries(tasks: List<Task>): List<CalendarSeries> {
    val out = ArrayList<CalendarSeries>()
    for (t in tasks) {
        val s = Series.of(t) ?: continue
        if (s.mode == RepeatMode.DUE && t.status != TaskStatus.TASK_STATUS_BACKLOG) {
            out += CalendarSeries(t.id, t.header_sort_key, s)
        }
    }
    return out
}

fun calendarSeries(reader: PlannerReader): List<CalendarSeries> = calendarSeries(reader.repeatingTasks())

/**
 * The virtual occurrences touching the local days [fromDay]..[toDay] of [zone], split like [dayItems]: for every
 * series, the occurrences after its current one ([Series.futureOccurrences]: exdates, COUNT, UNTIL) whose span meets
 * the window; an all-day one on its floating dates, a timed one at its wall start minute in its `tz`, shown on the
 * device's wall clock. An all-day series draws none on a day before the calendar's today ([todayIn] of [zone]); a
 * timed series none whose last day in its own `tz` is before [todayIn] of that zone (each occurrence in its own
 * zone); an occurrence that began before today and still covers it shows. The current occurrence is the task's own
 * item ([dayItems]).
 */
fun occurrenceItems(
    series: List<CalendarSeries>,
    fromDay: Int,
    toDay: Int,
    zone: ZoneId,
    todayIn: (ZoneId) -> Int
): DayItems {
    require(fromDay <= toDay) { "empty day range $fromDay..$toDay" }
    if (series.isEmpty()) return DayItems.EMPTY
    val grid = ArrayList<GridItem>()
    val header = LinkedHashMap<String, HeaderItem>()
    var bounds: BoundsCache? = null
    for (cs in series) {
        val s = cs.series
        val timed = s.timed
        if (timed == null) {
            val first = maxOf(fromDay, todayIn(zone))
            if (first > toDay) continue
            for (d in s.futureOccurrences(first - s.spanDays, toDay)) {
                val bar = virtualBar(cs, d, d, d + s.spanDays, null)
                header[bar.id] = bar
            }
            continue
        }
        // The series' dates that can reach the window: up to two days off the shown zone's (zones are at most 26 h
        // apart). An occurrence whose last day in its own zone is before that zone's today is past.
        val dates = s.futureOccurrences(
            maxOf(fromDay - s.spanDays - NEAR, todayIn(timed.zone) - s.spanDays),
            toDay + NEAR
        )
        if (dates.isEmpty()) continue
        val cache = bounds ?: BoundsCache(zone).also { bounds = it }
        for (d in dates) {
            val o = s.occurrenceSchedule(d) as Schedule.Timed
            val startMs = startMsOf(o.startAt)
            val endMs = endMsOf(o.endAt, startMs)
            placeAcross(startMs, endMs, fromDay, toDay, zone, cache) { day, p ->
                when (p) {
                    is Placed.Card -> grid += virtualGrid(cs, d, day, p.startMin, p.endMin)

                    is Placed.Bar -> {
                        val bar = virtualBar(cs, d, p.from, p.to, p.startMin)
                        header[bar.id] = bar
                    }
                }
            }
        }
    }
    grid.sortWith(GRID_ORDER)
    return DayItems(grid, header.values.sortedWith(headerOrder))
}

private const val NEAR = 2

private fun virtualGrid(cs: CalendarSeries, date: Int, day: Int, startMin: Int, endMin: Int): GridItem {
    val occ = isoOfEpochDay(date)
    return GridItem(
        id = "${cs.id}/$occ",
        task = cs.id,
        occ = occ,
        virtual = true,
        day = day,
        startMin = startMin,
        endMin = endMin
    )
}

private fun virtualBar(cs: CalendarSeries, date: Int, from: Int, to: Int, startMin: Int?): HeaderItem {
    val occ = isoOfEpochDay(date)
    return HeaderItem(
        id = "${cs.id}/$occ",
        task = cs.id,
        occ = occ,
        virtual = true,
        from = from,
        to = to,
        startMin = startMin,
        key = cs.key.ifEmpty { null }
    )
}
