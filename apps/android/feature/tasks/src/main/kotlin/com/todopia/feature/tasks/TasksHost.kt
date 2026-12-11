package com.todopia.feature.tasks

import androidx.compose.runtime.Stable
import androidx.compose.runtime.State
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import com.todopia.model.list.TrashCounts
import com.todopia.model.repeat.Series
import com.todopia.model.sidebar.AddTarget
import com.todopia.model.sidebar.Draft
import com.todopia.model.sidebar.allGroupsCollapsed
import com.todopia.model.sidebar.foldGroups
import com.todopia.ui.COMPLETE_MS
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import todopia.sync.v1.Task
import todopia.sync.v1.TaskStatus

/** A list the user asked to delete that holds [counts]: the confirmation shows until answered. */
internal class PendingListDelete(val listId: String, val name: String, val counts: TrashCounts)

/**
 * The screen's transient state and the operations on it: the persisted [view] (written through
 * [TasksActions.persistState]), the session's open "Completed" blocks, the rows that linger or celebrate after a
 * completion, the inline draft, the row being renamed and the open menus. Main thread only.
 */
@Stable
internal class TasksHost(
    private val actionsState: State<TasksActions>,
    initial: TasksState,
    private val scope: CoroutineScope
) {
    val actions: TasksActions get() = actionsState.value

    /** The view state as the screen shows it. */
    var view by mutableStateOf(initial)
        private set

    /** The last state this screen reported through `persistState`: the app echoing it back is no news. */
    private var reported: TasksState = initial

    /** False while the system's animations are off: a completion then moves its row at once. */
    var motionOn: Boolean = true

    var doneOpen by mutableStateOf<Set<String>>(emptySet())
        private set
    var lingering by mutableStateOf<Set<String>>(emptySet())
        private set
    var celebrating by mutableStateOf<Set<String>>(emptySet())
        private set
    var draft by mutableStateOf<Draft?>(null)

    /** The key of the task row, or the id of the list, being renamed. */
    var renaming by mutableStateOf<String?>(null)

    /** The key of the task row whose menu is open. */
    var taskMenu by mutableStateOf<String?>(null)

    /** The id of the list whose menu is open. */
    var listMenu by mutableStateOf<String?>(null)
    var panelMenu by mutableStateOf(false)

    /** The open menu shows its "Move to" destinations. */
    var movePicker by mutableStateOf(false)
    var pendingDelete by mutableStateOf<PendingListDelete?>(null)

    private val timers = HashMap<String, Job>()

    val hasTransient: Boolean
        get() = draft != null || renaming != null || taskMenu != null || listMenu != null || panelMenu ||
            pendingDelete != null

    fun changeView(next: TasksState) {
        view = next
        reported = next
        actions.persistState(next)
    }

    /** The app's stored state changed (another source, or the echo of ours): adopt it unless it is our own report. */
    fun adopt(stored: TasksState) {
        if (stored != reported && stored != view) view = stored
        reported = stored
    }

    fun toggleCollapsed(key: String) {
        val c = view.collapsed
        changeView(view.copy(collapsed = if (key in c) c - key else c + key))
    }

    /**
     * The top bar's "Collapse all" / "Expand all" (owner 2026-11-25): every one of [groups] (`groupKeys`: every task
     * with subtasks and every list or group) folds, or opens when all of them are folded already.
     */
    fun toggleAllGroups(groups: List<String>) {
        val fold = !allGroupsCollapsed(view.collapsed, groups)
        changeView(view.copy(collapsed = foldGroups(view.collapsed, groups, fold)))
    }

    fun expand(key: String) {
        if (key in view.collapsed) changeView(view.copy(collapsed = view.collapsed - key))
    }

    fun toggleDoneOpen(listId: String) {
        doneOpen = if (listId in doneOpen) doneOpen - listId else doneOpen + listId
    }

    /**
     * True when the account can edit; otherwise the paused notice shows and the caller opens no field and starts no
     * gesture (billing spec: a lapsed account reads only).
     */
    fun editOrSayPaused(): Boolean {
        if (actions.canEdit) return true
        actions.editingPaused()
        return false
    }

    /** A menu's "Move to": its destinations; paused, the notice instead and the menu closes. */
    fun openMovePicker() {
        if (editOrSayPaused()) movePicker = true else closeMenus()
    }

    /** A row's or a list's inline rename ([renaming] is the task row's key or the list's id). */
    fun rename(key: String) {
        if (editOrSayPaused()) renaming = key
    }

    /**
     * The checkbox, the swipe and "Complete": the task keeps its row while the moment plays. Only a real series plays
     * the repeat moment (its box stays unchecked: the series advances); a task whose rule makes no series (a closed one,
     * a rule the client cannot read) completes as a plain task.
     */
    fun toggleDone(task: Task) {
        if (!editOrSayPaused()) return
        if (Series.of(task) != null) {
            celebrate(task.id)
        } else if (task.status == TaskStatus.TASK_STATUS_TODO && motionOn) {
            linger(task.id)
        }
        actions.toggleDone(task.id)
    }

    /** "Won't do": the row stays in place showing the cross for the same while, with no moment. */
    fun toggleWontDo(task: Task) {
        if (!editOrSayPaused()) return
        if (task.status == TaskStatus.TASK_STATUS_TODO && motionOn) linger(task.id)
        actions.toggleWontDo(task.id)
    }

    private fun linger(id: String) {
        lingering += id
        timers.remove(id)?.cancel()
        timers[id] = scope.launch {
            delay(LINGER_MS)
            lingering -= id
            timers.remove(id)
        }
    }

    private fun celebrate(id: String) {
        celebrating += id
        timers.remove("c:$id")?.cancel()
        timers["c:$id"] = scope.launch {
            delay(LINGER_MS)
            celebrating -= id
            timers.remove("c:$id")
        }
    }

    fun openTaskDraft(target: AddTarget, top: Boolean) {
        if (!editOrSayPaused()) return
        if (top) expand((target as? AddTarget.ByList)?.listId.orEmpty())
        closeMenus()
        draft = Draft.NewTask(target, top)
    }

    /** A task's "+": its subtasks show and a draft opens after them (the web's `openSubtaskDraft`). */
    fun openSubtaskDraft(parentId: String) {
        if (!editOrSayPaused()) return
        expand(parentId)
        closeMenus()
        draft = Draft.NewSubtask(parentId)
    }

    fun openListDraft(parentId: String?) {
        if (!editOrSayPaused()) return
        if (parentId != null) expand(parentId)
        closeMenus()
        draft = Draft.NewList(parentId)
    }

    fun closeMenus() {
        taskMenu = null
        listMenu = null
        panelMenu = false
        movePicker = false
    }

    /** The back press: the innermost transient thing closes without committing. */
    fun cancelTransient() {
        when {
            pendingDelete != null -> pendingDelete = null
            movePicker -> movePicker = false
            taskMenu != null || listMenu != null || panelMenu -> closeMenus()
            renaming != null -> renaming = null
            draft != null -> draft = null
        }
    }

    private companion object {
        /** The checkbox's moment plus a few frames so it ends before the row moves (the web's `LINGER_MS`). */
        const val LINGER_MS = COMPLETE_MS + 50L
    }
}
