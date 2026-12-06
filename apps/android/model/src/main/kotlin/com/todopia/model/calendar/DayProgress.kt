// Port of web/src/lib/features/calendar/DayProgress.svelte (the counting and the quiet rule)
package com.todopia.model.calendar

/**
 * A day's progress (UX polish 2026-11-19): the share of the day's tasks (cards and bars, virtual occurrences
 * included) that are done. A won't-do task counts in neither number; a day with no counted task has no ring; a day
 * whose every counted task is done is closed.
 */
data class DayProgress(val done: Int, val total: Int) {
    /** A ring is drawn at all. */
    val present: Boolean get() = total > 0

    val closed: Boolean get() = total > 0 && done == total

    /**
     * The ring is hidden but mounted: nothing done yet (at 0 it read as a checkbox), or, with [todayOnly] on
     * (the synced `day_progress_today_only`), a day that is not [isToday] and not yet closed.
     */
    fun quiet(isToday: Boolean, todayOnly: Boolean): Boolean = done == 0 || (todayOnly && !isToday && done < total)
}

/** The progress of [day] over the items of a window: its cards and the bars covering it. */
fun dayProgress(day: Int, grid: List<GridItem>, header: List<HeaderItem>): DayProgress {
    var done = 0
    var total = 0
    for (i in grid) {
        if (i.day != day || i.wontDo) continue
        total++
        if (i.done) done++
    }
    for (i in header) {
        if (day < i.from || day > i.to || i.wontDo) continue
        total++
        if (i.done) done++
    }
    return DayProgress(done, total)
}

/** [dayProgress] of every day of [range] in one pass, indexed from `range.from`. */
fun dayProgresses(range: DayRange, grid: List<GridItem>, header: List<HeaderItem>): List<DayProgress> {
    val done = IntArray(range.width)
    val total = IntArray(range.width)
    for (i in grid) {
        if (i.wontDo || i.day < range.from || i.day > range.to) continue
        total[i.day - range.from]++
        if (i.done) done[i.day - range.from]++
    }
    for (i in header) {
        if (i.wontDo) continue
        for (d in maxOf(i.from, range.from)..minOf(i.to, range.to)) {
            total[d - range.from]++
            if (i.done) done[d - range.from]++
        }
    }
    return List(range.width) { DayProgress(done[it], total[it]) }
}
