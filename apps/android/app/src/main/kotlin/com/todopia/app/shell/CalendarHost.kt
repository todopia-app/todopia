package com.todopia.app.shell

import com.todopia.appmands.NightHours
import com.todopia.appmands.SettingsCommands
import com.todopia.appmands.Subject
import com.todopia.appmands.TaskCloseCommands
import com.todopia.appmands.TaskHeaderMove
import com.todopia.appmands.TaskSchedule
import com.todopia.appmands.TaskScheduleCommands
import com.todopia.core.Ids
import com.todopia.core.toIso
import com.todopia.feature.calendar.CalendarActions
import com.todopia.feature.calendar.CalendarState
import com.todopia.feature.calendar.DraftSchedule
import com.todopia.feature.calendar.HeaderPlace
import com.todopia.model.schedule.Schedule
import java.time.LocalDate

/**
 * The calendar's intents as commands: a gesture is one command (a fresh session, so two drags are two undo steps),
 * the web's `task.headerMove` for a drop among the all-day bars, `calendar.nightHours` for the night's handles.
 */
class CalendarHost(
    private val host: CommandHost,
    private val nav: ShellNavigation,
    private val persist: (CalendarState) -> Unit
) : CalendarActions {
    override fun openTask(taskId: String, occurrenceDate: LocalDate?) = nav.openTask(taskId, occurrenceDate?.toIso())

    override fun toggleDone(taskId: String, occurrenceDate: LocalDate?) =
        host.run(TaskCloseCommands.toggleDone, Subject(taskId, occurrenceDate?.toIso()))

    override fun dayClosed() = host.dayClosed()

    override fun reschedule(taskId: String, occurrenceDate: LocalDate?, schedule: Schedule) = host.run(
        TaskScheduleCommands.setSchedule,
        TaskSchedule(taskId, schedule, session = Ids.uuidv7(), occurrence = occurrenceDate?.toIso())
    )

    override fun headerMove(
        taskId: String,
        occurrenceDate: LocalDate?,
        schedule: Schedule?,
        headerSortKey: String?,
        place: HeaderPlace
    ) = host.run(
        TaskScheduleCommands.headerMove,
        TaskHeaderMove(
            id = taskId,
            day = place.day.toEpochDay().toInt(),
            after = place.after,
            session = Ids.uuidv7(),
            schedule = schedule,
            occurrence = occurrenceDate?.toIso()
        )
    )

    // Billing spec §5.4: no draft to type into while editing is paused; the notice says why.
    override fun createDraft(draft: DraftSchedule) {
        if (host.editOrSayPaused()) nav.openDraft(draft.schedule)
    }

    override fun showSearch() = nav.open(Overlay.Search)

    override fun setNightHours(start: Int, end: Int) = host.run(SettingsCommands.nightHours, NightHours(start, end))

    override fun persistState(state: CalendarState) = persist(state)

    override val canEdit: Boolean get() = host.editable

    override fun editingPaused() {
        host.editOrSayPaused()
    }
}
