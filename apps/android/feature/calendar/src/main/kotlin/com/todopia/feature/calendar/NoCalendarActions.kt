package com.todopia.feature.calendar

import com.todopia.model.schedule.Schedule
import java.time.LocalDate

/** Actions that do nothing (previews, a read-only demo). */
internal object NoCalendarActions : CalendarActions {
    override fun openTask(taskId: String, occurrenceDate: LocalDate?) = Unit

    override fun toggleDone(taskId: String, occurrenceDate: LocalDate?) = Unit

    override fun reschedule(taskId: String, occurrenceDate: LocalDate?, schedule: Schedule) = Unit

    override fun headerMove(
        taskId: String,
        occurrenceDate: LocalDate?,
        schedule: Schedule?,
        headerSortKey: String?,
        place: HeaderPlace
    ) = Unit

    override fun createDraft(draft: DraftSchedule) = Unit

    override fun showSearch() = Unit

    override fun persistState(state: CalendarState) = Unit
}
