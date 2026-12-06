package com.todopia.feature.calendar

import androidx.compose.runtime.Immutable
import com.todopia.core.parseIsoDate
import com.todopia.core.toIso
import com.todopia.model.view.CalendarViewState
import com.todopia.model.view.parseCalendarView
import java.time.LocalDate

/**
 * The calendar's per-device view state (web `calendar-view.ts`, M3a §6.7; UI state, never a mutation): [view] is the
 * model's (Day / N days / Week, N, px per minute, the header's lanes and its expanded flag, the day rings), [firstDay]
 * the left visible day (null: today, or the start of today's week in Week), [scrollMinute] the wall minute at the
 * top of the time grid (null: the current time at a third of the grid's height). The app persists [toMap] (a JSON
 * object) and restores it with [fromMap]; the web opens at today on every start, so an app that wants the same
 * passes `copy(firstDay = null, scrollMinute = null)` on a cold start.
 */
@Immutable
data class CalendarState(val view: CalendarViewState, val firstDay: LocalDate? = null, val scrollMinute: Int? = null) {
    /** The persisted form: the view's fields ([CalendarViewState.toMap]) plus `firstDay` and `scrollMinute`. */
    fun toMap(): Map<String, Any> {
        val out = LinkedHashMap<String, Any>(view.toMap())
        firstDay?.let { out[FIRST_DAY] = it.toIso() }
        scrollMinute?.let { out[SCROLL_MINUTE] = it }
        return out
    }

    companion object {
        private const val FIRST_DAY = "firstDay"
        private const val SCROLL_MINUTE = "scrollMinute"
        private const val LAST_MINUTE = 1439

        /** The first-run state: Day on a narrow screen (a phone), Week otherwise, at today. */
        fun initial(narrow: Boolean = true): CalendarState = CalendarState(parseCalendarView(null, narrow))

        /** What [toMap] stored, field by field (garbage in, defaults out; [narrow] picks the first-run view). */
        fun fromMap(raw: Map<*, *>?, narrow: Boolean = true): CalendarState {
            val view = parseCalendarView(raw, narrow)
            val day = (raw?.get(FIRST_DAY) as? String)?.let(::parseIsoDate)
            val minute = (raw?.get(SCROLL_MINUTE) as? Number)?.toDouble()
                ?.takeIf { it.isFinite() && it >= 0 && it <= LAST_MINUTE }?.toInt()
            return CalendarState(view, day, minute)
        }
    }
}
