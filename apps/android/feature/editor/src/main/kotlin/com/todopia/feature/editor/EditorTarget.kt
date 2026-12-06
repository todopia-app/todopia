package com.todopia.feature.editor

import com.todopia.model.schedule.Schedule

/** What the editor opens on. Keep the same target while the editor is on screen: a new one re-targets it. */
sealed interface EditorTarget {
    /**
     * An existing task. [occurrenceDate] (`YYYY-MM-DD`) is the upcoming occurrence of a repeating series the editor was
     * opened from: its line shows, the checkbox completes it, and the menu skips or detaches it. The fields edited are
     * the series'. A date that is not an upcoming occurrence now (or the current one) is the series itself.
     */
    data class Existing(val taskId: String, val occurrenceDate: String? = null) : EditorTarget

    /**
     * A task that does not exist yet. Nothing is created until the first non-empty title commit; that is exactly one
     * `task.create` with [schedule] (a draw on the calendar), in [listId] (the Inbox when null) or under [parentId]
     * (a subtask: its parent's list). Closing without a title creates nothing.
     */
    data class Draft(val schedule: Schedule? = null, val listId: String? = null, val parentId: String? = null) :
        EditorTarget
}

/** What the editor asks of the screen that hosts it. */
interface EditorActions {
    /** The editor is done (dismissed by a drag, back, the scrim, a delete, "Close"): remove it. */
    fun close()

    /** Re-target the editor to another task (a subtask, a parent in the breadcrumbs, a copy): show it with this target. */
    fun openTask(taskId: String, occurrenceDate: String? = null)

    /**
     * Whether Back returns to a task the editor came from (the host's history of [openTask]s) instead of closing the
     * sheet; read in composition, so the host keeps it in a snapshot state. Back then calls [back].
     */
    val canGoBack: Boolean get() = false

    /** Back to the task the editor came from ([canGoBack]). */
    fun back() {}

    /** A task was completed: play the completion moment's sound (ids of the tasks that celebrate). */
    fun celebrate(taskIds: List<String>) {}

    /**
     * A command the editor ran returned this ([com.todopia.appmands.Closed], `Deleted`, `Skipped`, `Detached`,
     * `BacklogMoved` of `:commands`' `Info.kt`): show its notice (with Undo).
     */
    fun reported(info: Any) {}

    /** A reminder was added: ask for the notifications permission (and exact alarms) if they are not granted yet. */
    fun reminderAdded() {}

    /** "Set cover…" / "Change cover…": open the cover picker for the task (the app hosts it over the editor). */
    fun pickCover(taskId: String) {}

    /**
     * The footer's calendar button (a task with a date): the editor closes and the calendar shows the task's day, or
     * [occurrenceDate]'s for an occurrence (owner 2026-11-24).
     */
    fun showInCalendar(taskId: String, occurrenceDate: String?) {}

    /**
     * Whether the account may edit now: false while editing is paused (a lapsed account reads only, billing spec), when
     * the title, description and subtasks are read-only and the pickers do not open. Read in composition, so the host
     * keeps it in a snapshot state.
     */
    val canEdit: Boolean get() = true

    /** An edit was tried while [canEdit] is false: show the paused notice. */
    fun editingPaused() {}
}
