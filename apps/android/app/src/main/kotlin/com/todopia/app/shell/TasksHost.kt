package com.todopia.app.shell

import com.todopia.appmands.ListColor
import com.todopia.appmands.ListCommands
import com.todopia.appmands.ListCreate
import com.todopia.appmands.ListMove
import com.todopia.appmands.ListRef
import com.todopia.appmands.ListRename
import com.todopia.appmands.SettingsCommands
import com.todopia.appmands.Subject
import com.todopia.appmands.TaskCloseCommands
import com.todopia.appmands.TaskCreate
import com.todopia.appmands.TaskDropTo
import com.todopia.appmands.TaskEditCommands
import com.todopia.appmands.TaskMove
import com.todopia.appmands.TaskPlaceCommands
import com.todopia.appmands.TaskPriority
import com.todopia.appmands.TaskRef
import com.todopia.appmands.TaskRename
import com.todopia.appmands.TaskScheduleCommands
import com.todopia.appmands.TaskUnscheduleTo
import com.todopia.appponents.PlannerSnapshot
import com.todopia.appponents.drag.DragSurface
import com.todopia.appponents.drag.DragTask
import com.todopia.appponents.drag.DropZones
import com.todopia.feature.covers.CoverTarget
import com.todopia.feature.tasks.TasksActions
import com.todopia.feature.tasks.TasksState
import com.todopia.model.list.Hue
import com.todopia.model.sidebar.AddTarget

/**
 * The Tasks screen's intents as commands (apps/android/AGENTS.md invariant 3) and navigation; with [zones], a row's
 * left swipe puts its task on the calendar by a tap there (`DropZones.placing`, landscape spec §5.1).
 */
class TasksHost(
    private val host: CommandHost,
    private val snapshot: () -> PlannerSnapshot,
    private val nav: ShellNavigation,
    private val zones: DropZones? = null,
    private val persist: (TasksState) -> Unit
) : TasksActions {
    override fun toggleDone(taskId: String) = host.run(TaskCloseCommands.toggleDone, Subject(taskId))

    override fun toggleWontDo(taskId: String) = host.run(TaskCloseCommands.toggleWontDo, Subject(taskId))

    override fun createTask(target: AddTarget, title: String, top: Boolean) {
        val args = when (target) {
            is AddTarget.ByList -> TaskCreate(title = title, listId = target.listId, top = top)
            is AddTarget.ByPriority -> TaskCreate(title = title, priority = target.priority, top = top)
            is AddTarget.ByTag -> TaskCreate(title = title, tagId = target.tagId, top = top)
        }
        host.run(TaskEditCommands.create, args)
    }

    override fun createSubtask(parentId: String, title: String) {
        val listId = snapshot().reader.tasks[parentId]?.list_id ?: return
        host.run(TaskEditCommands.create, TaskCreate(title = title, listId = listId, parentId = parentId))
    }

    override fun rename(taskId: String, title: String) = host.run(TaskEditCommands.rename, TaskRename(taskId, title))

    override fun move(taskId: String, listId: String, parentId: String?, index: Int) =
        host.run(TaskPlaceCommands.move, TaskMove(taskId, listId, parentId, index))

    override fun setPriority(taskId: String, priority: Int) =
        host.run(TaskEditCommands.setPriority, TaskPriority(taskId, priority))

    override fun unscheduleTo(taskId: String, to: TaskDropTo) =
        host.run(TaskScheduleCommands.unscheduleTo, TaskUnscheduleTo(taskId, to))

    override fun toBacklog(taskId: String) = host.run(TaskCloseCommands.toggleBacklog, TaskRef(taskId))

    override fun toNote(taskId: String) = host.run(TaskEditCommands.toNote, TaskRef(taskId))

    override fun toTask(taskId: String) = host.run(TaskEditCommands.toTask, TaskRef(taskId))

    override fun delete(taskId: String) = host.run(TaskCloseCommands.delete, Subject(taskId))

    override fun openTask(taskId: String) = nav.openTask(taskId, null)

    override fun scheduleTask(taskId: String) = nav.openTask(taskId, null)

    /** The calendar shows (a narrow window's tab) with the task waiting for a tap; the calendar's drop is the command. */
    override fun placeOnCalendar(taskId: String) {
        // Editing paused: the calendar's drop could not land; the notice instead of the tab switch.
        if (!host.editOrSayPaused()) return
        val z = zones ?: return scheduleTask(taskId)
        val t = snapshot().reader.tasks[taskId]?.takeIf { it.deleted_at == null } ?: return
        z.startPlacing(DragTask(taskId, null, t.title, t.rrule.isNotEmpty(), DragSurface.TASKS))
        nav.tab = Tab.Calendar
    }

    override fun createList(name: String, parentId: String?) = host.run(ListCommands.create, ListCreate(name, parentId))

    override fun renameList(listId: String, name: String) = host.run(ListCommands.rename, ListRename(listId, name))

    override fun setListColor(listId: String, hue: Hue) = host.run(ListCommands.setColor, ListColor(listId, hue))

    override fun moveList(listId: String, parentId: String?, index: Int) =
        host.run(ListCommands.move, ListMove(listId, parentId, index))

    override fun deleteList(listId: String) = host.run(ListCommands.delete, ListRef(listId))

    override fun pickListCover(listId: String) {
        if (host.editOrSayPaused()) nav.openCoverPicker(CoverTarget.List(listId))
    }

    override fun removeListCover(listId: String) = host.run(ListCommands.removeCover, ListRef(listId))

    override fun setHideCompleted(hide: Boolean) {
        if (snapshot().prefs.hideCompleted != hide) host.run(SettingsCommands.toggleCompleted, Unit)
    }

    override fun setHideNotes(hide: Boolean) {
        if (snapshot().prefs.hideNotes != hide) host.run(SettingsCommands.toggleNotes, Unit)
    }

    override fun setHideCompletedSubtasks(hide: Boolean) {
        if (snapshot().prefs.hideCompletedSubtasks != hide) host.run(SettingsCommands.toggleCompletedSubtasks, Unit)
    }

    override fun openBacklog() = nav.open(Overlay.Backlog)

    override fun openTrash() = nav.open(Overlay.Trash)

    override fun openSettings() = nav.openSettings()

    override fun openSearch() = nav.open(Overlay.Search)

    override fun persistState(state: TasksState) = persist(state)

    override val canEdit: Boolean get() = host.editable

    override fun editingPaused() {
        host.editOrSayPaused()
    }
}
