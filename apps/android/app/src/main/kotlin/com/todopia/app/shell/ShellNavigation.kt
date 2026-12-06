package com.todopia.app.shell

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.Saver
import androidx.compose.runtime.saveable.listSaver
import androidx.compose.runtime.setValue
import com.todopia.feature.account.SettingsPage
import com.todopia.feature.covers.CoverTarget
import com.todopia.model.schedule.Schedule

/** What sits above the two tabs: one full-screen overlay at a time, and the task editor above everything. */
enum class Overlay { Search, Settings, Backlog, Trash, Journal }

/** The editor's subject: an existing task (with an occurrence date for a repeating one), or a draft of a new one. */
sealed interface EditorRequest {
    data class Existing(val taskId: String, val occurrence: String?) : EditorRequest

    data class Draft(val schedule: Schedule?, val listId: String?) : EditorRequest
}

/** The shell's navigation state (a small typed back stack, ADR 0043 §8). Main thread. */
class ShellNavigation {
    var tab by mutableStateOf(Tab.Calendar)

    val overlays = mutableStateListOf<Overlay>()

    /** The settings page open under [Overlay.Settings]; null is the hub (android settings 2026-12-02). */
    var settingsPage: SettingsPage? by mutableStateOf(null)

    /** The gear and ⋯ → Settings: settings on top, at the hub. */
    fun openSettings() {
        settingsPage = null
        open(Overlay.Settings)
    }

    /** A tab tapped while settings is open: settings and whatever it opened above it (the journal) close. */
    fun closeSettings() {
        val at = overlays.indexOf(Overlay.Settings)
        if (at >= 0) overlays.removeRange(at, overlays.size)
        settingsPage = null
    }

    var editor: EditorRequest? by mutableStateOf(null)
        private set

    /** A task to show in the calendar ([showInCalendar]), until the shell has moved the calendar to it. */
    var reveal: Reveal? by mutableStateOf(null)

    /**
     * "Show in the calendar" (a search result, the editor's footer; owner 2026-11-24): the editor and the overlays
     * close and the calendar tab opens; the shell moves the calendar to the task's day ([reveal]).
     */
    fun showInCalendar(taskId: String, occurrence: String?) {
        closeEditor()
        overlays.clear()
        tab = Tab.Calendar
        reveal = Reveal(taskId, occurrence)
    }

    /** The cover picker, over everything (the editor included) while open. */
    var coverPicker: CoverTarget? by mutableStateOf(null)
        private set

    fun openCoverPicker(target: CoverTarget) {
        coverPicker = target
    }

    fun closeCoverPicker() {
        coverPicker = null
    }

    /** The tasks the editor went through to reach the open one (a subtask, a breadcrumb), the last one on top. */
    private val editorHistory = mutableStateListOf<EditorRequest>()

    /** Whether Back in the editor goes to the task it came from instead of closing. */
    val editorCanGoBack: Boolean get() = editorHistory.isNotEmpty()

    fun open(overlay: Overlay) {
        overlays.remove(overlay)
        overlays.add(overlay)
    }

    /** A task opened from outside the editor (a row, a card, a notification): the editor starts a new history. */
    fun openTask(taskId: String, occurrence: String?) {
        editorHistory.clear()
        editor = EditorRequest.Existing(taskId, occurrence)
    }

    /**
     * A task the open editor leads to (a subtask, a parent's breadcrumb): Back returns to the one open now (owner
     * 2026-11-23: Back from a subtask closed the editor). A draft is not kept: it went away with its re-target.
     */
    fun openTaskFromEditor(taskId: String, occurrence: String?) {
        val current = editor
        if (current is EditorRequest.Existing) editorHistory.add(current)
        editor = EditorRequest.Existing(taskId, occurrence)
    }

    /** Back in the editor: the task it came from; false when there is none (the editor then closes). */
    fun editorBack(): Boolean {
        if (editorHistory.isEmpty()) return false
        editor = editorHistory.removeAt(editorHistory.lastIndex)
        return true
    }

    /** A new task: nothing is created until it gets a title (the editor's draft). */
    fun openDraft(schedule: Schedule?, listId: String? = null) {
        editorHistory.clear()
        editor = EditorRequest.Draft(schedule, listId)
    }

    fun closeEditor() {
        editorHistory.clear()
        editor = null
    }

    /**
     * Back: the editor first (the task it came from, else closed), then a settings page (to the hub), then the top
     * overlay; false when nothing closes.
     */
    fun back(): Boolean = when {
        editor != null -> {
            if (!editorBack()) closeEditor()
            true
        }

        overlays.lastOrNull() == Overlay.Settings && settingsPage != null -> {
            settingsPage = null
            true
        }

        overlays.isNotEmpty() -> {
            if (overlays.removeAt(overlays.lastIndex) == Overlay.Settings) settingsPage = null
            true
        }

        else -> false
    }

    companion object {
        /**
         * Keeps the tab, the settings page and the overlays across the activity's re-creation (a new app language
         * re-creates it with Settings open on Appearance; the system reclaimed the process). The editor and a pending
         * reveal start afresh.
         */
        val Saver: Saver<ShellNavigation, Any> = listSaver(
            save = { nav -> listOf(nav.tab.name, nav.settingsPage?.name.orEmpty()) + nav.overlays.map { it.name } },
            restore = { saved ->
                ShellNavigation().apply {
                    tab = Tab.valueOf(saved[0])
                    settingsPage = saved[1].takeIf { it.isNotEmpty() }?.let(SettingsPage::valueOf)
                    overlays.addAll(saved.drop(2).map(Overlay::valueOf))
                }
            }
        )
    }
}

enum class Tab { Calendar, Tasks }

/** A task (and the occurrence, for one of a repeating task) the calendar is asked to show. */
data class Reveal(val taskId: String, val occurrence: String?)
