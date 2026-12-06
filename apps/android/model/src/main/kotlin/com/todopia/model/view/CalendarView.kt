// Port of web/src/lib/model/calendar-view.ts
package com.todopia.model.view

// The calendar's view state that persists per device (M3a spec §6.7, ADR 0011): Day / Week / N days, N, the time axis
// zoom (px per minute), whether the all-day lane is expanded and its collapsed height in lanes. It is UI state, not
// user data: never a mutation, never synced. Pure normalisation of what was stored (a JSON object read into a map of
// String, Number, Boolean ... values by the owner, which writes [toMap] back): garbage in, defaults out, field by field.

enum class CalendarViewKind(val stored: String) {
    DAY("day"),
    WEEK("week"),
    DAYS("days")
}

data class CalendarViewState(
    val view: CalendarViewKind,
    /** The width of the "days" view, an integer in [MIN_DAYS]..[MAX_DAYS]. */
    val days: Int = DEFAULT_DAYS,
    /** Zoom of the time axis, in [MIN_PX_PER_MIN]..[MAX_PX_PER_MIN]. */
    val pxPerMin: Double = DEFAULT_PX_PER_MIN,
    val headerExpanded: Boolean = false,
    /** The collapsed all-day lane's height in lanes, in [MIN_HEADER_LANES]..[MAX_HEADER_LANES]. */
    val headerLanes: Int = DEFAULT_HEADER_LANES,
    /** The date cells' day progress rings; on unless turned off. */
    val dayProgress: Boolean = true
) {
    /** The days the view shows: 1, 7 or [days]. */
    val span: Int get() = when (view) {
        CalendarViewKind.DAY -> 1
        CalendarViewKind.WEEK -> 7
        CalendarViewKind.DAYS -> days
    }

    /** The persisted form, [parseCalendarView]'s input. */
    fun toMap(): Map<String, Any> = mapOf(
        "view" to view.stored,
        "days" to days,
        "pxPerMin" to pxPerMin,
        "headerExpanded" to headerExpanded,
        "headerLanes" to headerLanes,
        "dayProgress" to dayProgress
    )
}

const val MIN_DAYS = 2
const val MAX_DAYS = 14
const val DEFAULT_DAYS = 3

const val MIN_PX_PER_MIN = 0.25
const val MAX_PX_PER_MIN = 4.0
const val DEFAULT_PX_PER_MIN = 1.0

const val MIN_HEADER_LANES = 1
const val MAX_HEADER_LANES = 8
const val DEFAULT_HEADER_LANES = 2

fun isValidDays(n: Int): Boolean = n in MIN_DAYS..MAX_DAYS

/** [n] rounded and limited to the lane range. */
fun clampHeaderLanes(n: Double): Int = Math.floor(n + 0.5).toInt().coerceIn(MIN_HEADER_LANES, MAX_HEADER_LANES)

/** [px] limited to the zoom range. */
fun clampPxPerMin(px: Double): Double = px.coerceIn(MIN_PX_PER_MIN, MAX_PX_PER_MIN)

/** A whole number stored as any numeric type (a JSON reader may give a Long, an Int or a Double). */
private fun wholeNumber(v: Any?): Int? {
    val n = v as? Number ?: return null
    val d = n.toDouble()
    return if (d.isFinite() && d == Math.floor(d) && d in Int.MIN_VALUE.toDouble()..Int.MAX_VALUE.toDouble()) {
        d.toInt()
    } else {
        null
    }
}

/**
 * The state [raw] stores: Week (Day when [narrow]: the first-run choice, a stored view wins), 3 days, 1 px/min,
 * collapsed header, 2 lanes, day progress on, field by field.
 */
fun parseCalendarView(raw: Map<*, *>?, narrow: Boolean): CalendarViewState {
    var state = CalendarViewState(if (narrow) CalendarViewKind.DAY else CalendarViewKind.WEEK)
    if (raw == null) return state
    CalendarViewKind.entries.firstOrNull { it.stored == raw["view"] }?.let { state = state.copy(view = it) }
    wholeNumber(raw["days"])?.takeIf(::isValidDays)?.let { state = state.copy(days = it) }
    (raw["pxPerMin"] as? Number)?.toDouble()?.takeIf { it in MIN_PX_PER_MIN..MAX_PX_PER_MIN }
        ?.let { state = state.copy(pxPerMin = it) }
    (raw["headerExpanded"] as? Boolean)?.let { state = state.copy(headerExpanded = it) }
    wholeNumber(raw["headerLanes"])?.takeIf { it in MIN_HEADER_LANES..MAX_HEADER_LANES }
        ?.let { state = state.copy(headerLanes = it) }
    (raw["dayProgress"] as? Boolean)?.let { state = state.copy(dayProgress = it) }
    return state
}
