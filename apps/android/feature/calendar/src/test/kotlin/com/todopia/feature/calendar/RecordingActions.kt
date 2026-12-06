package com.todopia.feature.calendar

import com.todopia.model.schedule.Schedule
import java.time.LocalDate

/** [CalendarActions] that record every call. */
class RecordingActions : CalendarActions {
    data class Open(val task: String, val occurrence: LocalDate?)

    data class Toggle(val task: String, val occurrence: LocalDate?)

    data class Reschedule(val task: String, val occurrence: LocalDate?, val schedule: Schedule)

    data class HeaderMove(
        val task: String,
        val occurrence: LocalDate?,
        val schedule: Schedule?,
        val key: String?,
        val place: HeaderPlace
    )

    val opened = mutableListOf<Open>()
    val toggled = mutableListOf<Toggle>()
    val rescheduled = mutableListOf<Reschedule>()
    val headerMoves = mutableListOf<HeaderMove>()
    val drafts = mutableListOf<DraftSchedule>()
    val states = mutableListOf<CalendarState>()
    var searches = 0

    override fun openTask(taskId: String, occurrenceDate: LocalDate?) {
        opened += Open(taskId, occurrenceDate)
    }

    override fun toggleDone(taskId: String, occurrenceDate: LocalDate?) {
        toggled += Toggle(taskId, occurrenceDate)
    }

    override fun reschedule(taskId: String, occurrenceDate: LocalDate?, schedule: Schedule) {
        rescheduled += Reschedule(taskId, occurrenceDate, schedule)
    }

    override fun headerMove(
        taskId: String,
        occurrenceDate: LocalDate?,
        schedule: Schedule?,
        headerSortKey: String?,
        place: HeaderPlace
    ) {
        headerMoves += HeaderMove(taskId, occurrenceDate, schedule, headerSortKey, place)
    }

    override fun createDraft(draft: DraftSchedule) {
        drafts += draft
    }

    override fun showSearch() {
        searches++
    }

    override fun persistState(state: CalendarState) {
        states += state
    }

    /** The night's ranges the handles set (start, end). */
    val nightHours = mutableListOf<Pair<Int, Int>>()

    override fun setNightHours(start: Int, end: Int) {
        nightHours += start to end
    }

    /** False: editing is paused (a lapsed account); [pausedNotices] counts the notices asked for. */
    var editable = true
    var pausedNotices = 0

    override val canEdit: Boolean get() = editable

    override fun editingPaused() {
        pausedNotices++
    }

    /** Every write the calendar asked for (a gesture must make at most one). */
    val writes: Int get() = toggled.size + rescheduled.size + headerMoves.size + drafts.size
}
