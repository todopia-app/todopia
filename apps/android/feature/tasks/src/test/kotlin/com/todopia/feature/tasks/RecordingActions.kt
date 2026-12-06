package com.todopia.feature.tasks

import com.todopia.appmands.TaskDropTo
import com.todopia.model.list.Hue
import com.todopia.model.sidebar.AddTarget

/** Records every call as a short string (`toggleDone:t-milk`) and the persisted view states. */
internal class RecordingActions : TasksActions {
    val calls = mutableListOf<String>()
    val persisted = mutableListOf<TasksState>()

    fun calls(prefix: String): List<String> = calls.filter { it.startsWith(prefix) }

    override fun toggleDone(taskId: String) {
        calls += "toggleDone:$taskId"
    }

    override fun toggleWontDo(taskId: String) {
        calls += "toggleWontDo:$taskId"
    }

    override fun createTask(target: AddTarget, title: String, top: Boolean) {
        calls += "createTask:$target:$title:$top"
    }

    override fun createSubtask(parentId: String, title: String) {
        calls += "createSubtask:$parentId:$title"
    }

    override fun rename(taskId: String, title: String) {
        calls += "rename:$taskId:$title"
    }

    override fun move(taskId: String, listId: String, parentId: String?, index: Int) {
        calls += "move:$taskId:$listId:$parentId:$index"
    }

    override fun setPriority(taskId: String, priority: Int) {
        calls += "setPriority:$taskId:$priority"
    }

    override fun unscheduleTo(taskId: String, to: TaskDropTo) {
        calls += "unscheduleTo:$taskId:$to"
    }

    override fun toBacklog(taskId: String) {
        calls += "toBacklog:$taskId"
    }

    override fun toNote(taskId: String) {
        calls += "toNote:$taskId"
    }

    override fun toTask(taskId: String) {
        calls += "toTask:$taskId"
    }

    override fun delete(taskId: String) {
        calls += "delete:$taskId"
    }

    override fun openTask(taskId: String) {
        calls += "openTask:$taskId"
    }

    override fun scheduleTask(taskId: String) {
        calls += "scheduleTask:$taskId"
    }

    override fun placeOnCalendar(taskId: String) {
        calls += "placeOnCalendar:$taskId"
    }

    override fun createList(name: String, parentId: String?) {
        calls += "createList:$name:$parentId"
    }

    override fun renameList(listId: String, name: String) {
        calls += "renameList:$listId:$name"
    }

    override fun setListColor(listId: String, hue: Hue) {
        calls += "setListColor:$listId:${hue.id}"
    }

    override fun moveList(listId: String, parentId: String?, index: Int) {
        calls += "moveList:$listId:$parentId:$index"
    }

    override fun deleteList(listId: String) {
        calls += "deleteList:$listId"
    }

    override fun pickListCover(listId: String) {
        calls += "pickListCover:$listId"
    }

    override fun removeListCover(listId: String) {
        calls += "removeListCover:$listId"
    }

    override fun setHideCompleted(hide: Boolean) {
        calls += "setHideCompleted:$hide"
    }

    override fun setHideNotes(hide: Boolean) {
        calls += "setHideNotes:$hide"
    }

    override fun setHideCompletedSubtasks(hide: Boolean) {
        calls += "setHideCompletedSubtasks:$hide"
    }

    override fun openBacklog() {
        calls += "openBacklog"
    }

    override fun openTrash() {
        calls += "openTrash"
    }

    override fun openSettings() {
        calls += "openSettings"
    }

    override fun openSearch() {
        calls += "openSearch"
    }

    override fun persistState(state: TasksState) {
        persisted += state
    }

    /** False: editing is paused (a lapsed account); every attempt records `editingPaused`. */
    var editable = true

    override val canEdit: Boolean get() = editable

    override fun editingPaused() {
        calls += "editingPaused"
    }
}
