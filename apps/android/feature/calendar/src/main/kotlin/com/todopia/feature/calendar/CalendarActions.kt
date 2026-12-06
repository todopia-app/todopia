package com.todopia.feature.calendar

import com.todopia.core.toIso
import com.todopia.model.schedule.Schedule
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId

/**
 * What the calendar asks the app to do. The calendar never writes the store: the app maps each call to a command
 * (`task.toggleDone`, `task.setSchedule`, `task.headerMove`, `task.open`, the editor's draft) and the change comes
 * back through the next [com.todopia.appponents.PlannerSnapshot]. Calls arrive on the main thread, at most one
 * per gesture (root invariant 12: a drop writes once).
 *
 * [occurrenceDate] names the occurrence of a due-mode repeating task an item stands for (its current one or a later,
 * virtual one, ADR 0017); null for any other task. A change of an occurrence's schedule detaches it (the command's
 * rule); the calendar passes the occurrence and the new schedule as dropped.
 */
interface CalendarActions {
    /** A tap on a card or a bar: the compact editor. */
    fun openTask(taskId: String, occurrenceDate: LocalDate?)

    /** The checkbox: complete, or reopen a closed task. The completion moment has already played. */
    fun toggleDone(taskId: String, occurrenceDate: LocalDate?)

    /** A card or a bar moved or resized in the grid, or a bar stretched by its ends (one drop, one call). */
    fun reschedule(taskId: String, occurrenceDate: LocalDate?, schedule: Schedule)

    /**
     * A card or a bar dropped in the all-day lanes, at [place] among the bars that start on its day (ADR 0021).
     * [schedule] is the new schedule, or null for a reorder on the same day. [headerSortKey] is the key the moved task
     * (or the copy an occurrence's move detaches) takes; [HeaderPlace.otherKeys] are the keys of the group's other bars
     * the drop writes as well (the bars above it that had none, or a rebalance), from `headerDropKeys`. The app may
     * write these keys, or run the web's `task.headerMove {id, occurrence, schedule, day, after}` from [place].
     */
    fun headerMove(
        taskId: String,
        occurrenceDate: LocalDate?,
        schedule: Schedule?,
        headerSortKey: String?,
        place: HeaderPlace
    )

    /**
     * A day's progress ring closed on screen (the web's `dayClosed`, also a hidden ring's): the app may play the
     * day-closed fanfare.
     */
    fun dayClosed() {}

    /** A long press on an empty slot (and its drag), or a tap on an empty all-day cell: the editor on a new task. */
    fun createDraft(draft: DraftSchedule)

    /** The top bar's search button. */
    fun showSearch()

    /**
     * The night's range dragged by its handles on the grid (hide the night, spec 2026-11-30 §5): one call per release,
     * a valid range (`validNight`); the app runs `calendar.nightHours`. A default no-op.
     */
    fun setNightHours(start: Int, end: Int) {}

    /**
     * The calendar's view state changed and came to rest (a view switch, a scroll that settled, a zoom, the header
     * resized): the app keeps it per device and hands it back as `CalendarState` on the next start.
     */
    fun persistState(state: CalendarState)

    /**
     * Whether the account may edit now: false while editing is paused (a lapsed account reads only, billing spec), when
     * no hold lifts a card or a bar, no draw starts and no checkbox flips; a tap still opens the editor.
     */
    val canEdit: Boolean get() = true

    /** An edit was tried while [canEdit] is false: show the paused notice. */
    fun editingPaused() {}
}

/** Where a header drop lands: in the start group of [day], directly below the bar of task [after] (null: the top). */
data class HeaderPlace(val day: LocalDate, val after: String?, val otherKeys: Map<String, String>)

/** A new task's schedule, from a gesture on the calendar. */
sealed interface DraftSchedule {
    /** The schedule as the model writes it. */
    val schedule: Schedule

    /** A timed draft: [start] to [end] (inside one local day of [zone], the device zone it is written in). */
    data class Timed(val start: Instant, val end: Instant, val zone: ZoneId) : DraftSchedule {
        override val schedule: Schedule get() = Schedule.Timed(start, end, zone.id)
    }

    /** An all-day draft from [start] to [end], inclusive. */
    data class AllDay(val start: LocalDate, val end: LocalDate) : DraftSchedule {
        override val schedule: Schedule get() = Schedule.AllDay(start.toIso(), end.toIso())
    }
}
