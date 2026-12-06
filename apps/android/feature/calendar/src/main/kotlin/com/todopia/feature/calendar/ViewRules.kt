// The views a window has room for (docs/specs/2026-11-23-android-landscape-design.md §3; an Android rule: the web keeps
// every view on every width). The phone picks a number of days, mapped onto the model's Day / N days / Week.
package com.todopia.feature.calendar

import com.todopia.model.view.CalendarViewKind
import com.todopia.model.view.CalendarViewState

/** The most days a narrow (compact) window shows: 1–3 (owner 2026-11-23, portrait). */
internal const val COMPACT_MAX_DAYS = 3

/** The most days a wide window shows: 1–7 (owner 2026-11-23, landscape). */
internal const val WIDE_MAX_DAYS = 7

/** The day counts the switch offers on a [compact] window or a wide one. */
internal fun dayCounts(compact: Boolean): IntRange = 1..(if (compact) COMPACT_MAX_DAYS else WIDE_MAX_DAYS)

/** The model's view for [n] days: 1 is Day, 7 is Week (aligned on the week's start), 2–6 are N days. */
internal fun kindOfCount(n: Int): CalendarViewKind = when (n) {
    1 -> CalendarViewKind.DAY
    WIDE_MAX_DAYS -> CalendarViewKind.WEEK
    else -> CalendarViewKind.DAYS
}

/**
 * The days a stored view shows on a [compact] window or a wide one: its span, at most the window's most. The stored
 * view is kept (a rotation is not a choice), so a larger count shows again on a wider window.
 */
internal fun CalendarViewState.shownSpan(compact: Boolean): Int = span.coerceIn(1, dayCounts(compact).last)

/** The view the ribbon shows for a stored view ([shownSpan]'s kind: a stored Week shows as 3 days on a narrow window). */
internal fun CalendarViewState.shownKind(compact: Boolean): CalendarViewKind = kindOfCount(shownSpan(compact))

/** The stored view after [n] days were chosen: Day, Week, or N days at [n] (Day and Week keep the stored N). */
internal fun CalendarViewState.withCount(n: Int): CalendarViewState = when (val kind = kindOfCount(n)) {
    CalendarViewKind.DAYS -> copy(view = kind, days = n)
    else -> copy(view = kind)
}
