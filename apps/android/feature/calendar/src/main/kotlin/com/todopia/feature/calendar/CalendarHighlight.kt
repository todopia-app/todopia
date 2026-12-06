package com.todopia.feature.calendar

import androidx.compose.runtime.Immutable

/**
 * A task the calendar points out once it shows its day ("Show in the calendar", owner 2026-11-24): its cards and bars
 * (only [occurrence]'s, an ISO date, for one occurrence of a repeating task) pulse with the theme's selection ring a
 * moment. A new [nonce] plays it again for the same task.
 */
@Immutable
data class CalendarHighlight(val taskId: String, val occurrence: String?, val nonce: Long)
