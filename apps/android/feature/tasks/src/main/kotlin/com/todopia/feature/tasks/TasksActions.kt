package com.todopia.feature.tasks

import androidx.compose.runtime.Stable
import com.todopia.appmands.TaskDropTo
import com.todopia.model.list.Hue
import com.todopia.model.sidebar.AddTarget

/**
 * Everything the Tasks screen asks of the app. The screen writes nothing itself (invariant 3): each call is one user
 * action, which the app maps to one command (one undo step). All calls come on the main thread and return at once.
 *
 * Drops carry the target as the web's `task-move` / `list-move` do: [move]'s `index` counts the new parent's open rows
 * (the ones the sidebar shows: not done, not hidden as scheduled) without the moved task, and may be [Int.MAX_VALUE]
 * ("append": the model's `keyForDrop` clamps it); [moveList]'s counts the new parent's lists without the Inbox and the
 * moved list. The app turns them into keys with the model's `placeTask` / `moveListMutations`.
 */
@Stable
interface TasksActions {
    /** The checkbox, a right swipe and "Complete" / "Reopen": `task.toggleDone`. */
    fun toggleDone(taskId: String)

    /** "Won't do" / "Reopen" on a won't-do row and its cross: `task.toggleWontDo`. */
    fun toggleWontDo(taskId: String)

    /** A new task from the inline field of a group ([top]: at the top of its list, the list row's "+"); [title] is raw. */
    fun createTask(target: AddTarget, title: String, top: Boolean)

    /** The inline subtask draft's Enter: `task.create` under [parentId], in its list, after its subtasks. */
    fun createSubtask(parentId: String, title: String) = Unit

    fun rename(taskId: String, title: String)

    fun move(taskId: String, listId: String, parentId: String?, index: Int)

    /** 0 none, 1 low, 2 medium, 3 high. */
    fun setPriority(taskId: String, priority: Int)

    /**
     * A calendar card or bar dropped on the rows: `task.unscheduleTo` (the date removed and the task put at [to], one
     * undo step). Never for a repeating task (the screen refuses it).
     */
    fun unscheduleTo(taskId: String, to: TaskDropTo) = Unit

    fun toBacklog(taskId: String)

    fun toNote(taskId: String)

    fun toTask(taskId: String)

    fun delete(taskId: String)

    /** A tap on a task: the compact editor. */
    fun openTask(taskId: String)

    /** "Schedule" in a row's menu (and a closed row's left swipe): the task's editor, for its date panel. */
    fun scheduleTask(taskId: String)

    /**
     * An open row's left swipe (owner 2026-11-23: "I want to move the task into the calendar"): the app shows the
     * calendar with the task waiting for a tap on a time or the all-day row (landscape spec §5.1).
     */
    fun placeOnCalendar(taskId: String) = scheduleTask(taskId)

    fun createList(name: String, parentId: String?)

    fun renameList(listId: String, name: String)

    fun setListColor(listId: String, hue: Hue)

    fun moveList(listId: String, parentId: String?, index: Int)

    /** Called after the screen's confirmation when the list holds anything. */
    fun deleteList(listId: String)

    /** "Set cover…" / "Change cover…" of a list's menu: the app opens the cover picker for the list. */
    fun pickListCover(listId: String) = Unit

    /** "Remove cover" of a list's menu: `list.removeCover`. */
    fun removeListCover(listId: String) = Unit

    /** The synced `hide_completed` preference. */
    fun setHideCompleted(hide: Boolean)

    /** The synced `hide_notes` preference. */
    fun setHideNotes(hide: Boolean)

    /** The synced `hide_completed_subtasks` preference. */
    fun setHideCompletedSubtasks(hide: Boolean) = Unit

    fun openBacklog()

    fun openTrash()

    fun openSettings()

    fun openSearch()

    /** The screen's view state changed (grouping, collapse, hide scheduled): store it on this device. */
    fun persistState(state: TasksState)

    /**
     * Whether the account may edit now: false while editing is paused (a lapsed account reads only, billing spec), when
     * no draft or rename field opens, no row lifts and no checkbox or swipe starts a change.
     */
    val canEdit: Boolean get() = true

    /** An edit was tried while [canEdit] is false: show the paused notice. */
    fun editingPaused() = Unit
}

/** Does nothing: previews and tests that look at a screen without driving it. */
object NoTasksActions : TasksActions {
    override fun toggleDone(taskId: String) = Unit

    override fun toggleWontDo(taskId: String) = Unit

    override fun createTask(target: AddTarget, title: String, top: Boolean) = Unit

    override fun rename(taskId: String, title: String) = Unit

    override fun move(taskId: String, listId: String, parentId: String?, index: Int) = Unit

    override fun setPriority(taskId: String, priority: Int) = Unit

    override fun toBacklog(taskId: String) = Unit

    override fun toNote(taskId: String) = Unit

    override fun toTask(taskId: String) = Unit

    override fun delete(taskId: String) = Unit

    override fun openTask(taskId: String) = Unit

    override fun scheduleTask(taskId: String) = Unit

    override fun createList(name: String, parentId: String?) = Unit

    override fun renameList(listId: String, name: String) = Unit

    override fun setListColor(listId: String, hue: Hue) = Unit

    override fun moveList(listId: String, parentId: String?, index: Int) = Unit

    override fun deleteList(listId: String) = Unit

    override fun setHideCompleted(hide: Boolean) = Unit

    override fun setHideNotes(hide: Boolean) = Unit

    override fun openBacklog() = Unit

    override fun openTrash() = Unit

    override fun openSettings() = Unit

    override fun openSearch() = Unit

    override fun persistState(state: TasksState) = Unit
}
