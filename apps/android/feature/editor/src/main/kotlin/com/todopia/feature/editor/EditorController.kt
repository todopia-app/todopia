// What the editor does, apart from how it looks (the web's TaskEditor.svelte script): every control is one command of
// the runner; the editor holds only transient state (the title and description being typed, an open panel, a
// question). Decisions about a task use its id and the runner's own reads, never the published snapshot, which lags the
// store by a frame (a draft that was just created has no row there yet).
package com.todopia.feature.editor

import androidx.compose.foundation.text.input.TextFieldState
import androidx.compose.runtime.Stable
import androidx.compose.runtime.State
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import com.todopia.appmands.AskDeleteScope
import com.todopia.appmands.BacklogMoved
import com.todopia.appmands.Closed
import com.todopia.appmands.Command
import com.todopia.appmands.Detached
import com.todopia.appmands.RunOutcome
import com.todopia.appmands.Runner
import com.todopia.appmands.Skipped
import com.todopia.appmands.Subject
import com.todopia.appmands.TagCommands
import com.todopia.appmands.TaskAddTag
import com.todopia.appmands.TaskCloseCommands
import com.todopia.appmands.TaskCreate
import com.todopia.appmands.TaskDeleteRepeat
import com.todopia.appmands.TaskDescription
import com.todopia.appmands.TaskEditCommands
import com.todopia.appmands.TaskMove
import com.todopia.appmands.TaskPlaceCommands
import com.todopia.appmands.TaskPreset
import com.todopia.appmands.TaskPriority
import com.todopia.appmands.TaskRef
import com.todopia.appmands.TaskReminders
import com.todopia.appmands.TaskRename
import com.todopia.appmands.TaskRepeat
import com.todopia.appmands.TaskRepeatCommands
import com.todopia.appmands.TaskSchedule
import com.todopia.appmands.TaskScheduleCommands
import com.todopia.appmands.TaskTagRef
import com.todopia.appponents.PlannerSnapshot
import com.todopia.core.Ids
import com.todopia.model.cover.ownCover
import com.todopia.model.cover.shownCover
import com.todopia.model.list.liveList
import com.todopia.model.reminders.Reminder
import com.todopia.model.repeat.DeleteScope
import com.todopia.model.repeat.RepeatMode
import com.todopia.model.repeat.Series
import com.todopia.model.repeat.currentOccurrence
import com.todopia.model.repeat.isOccurrence
import com.todopia.model.schedule.Schedule
import com.todopia.model.schedule.ScheduleCtx
import com.todopia.model.schedule.SchedulePreset
import com.todopia.model.schedule.scheduleOf
import com.todopia.model.schedule.validSchedule
import com.todopia.model.task.cleanTitle
import com.todopia.model.task.fitsDescription
import com.todopia.model.task.isClosed
import com.todopia.model.task.isNote
import com.todopia.model.task.isWontDo
import todopia.sync.v1.List as PbList
import todopia.sync.v1.ListKind
import todopia.sync.v1.Task
import todopia.sync.v1.TaskCover

/** The actions of the ⋯ menu, in its order (the cover's three before Delete, which stays last on a phone). */
internal enum class MoreAction {
    WONT_DO,
    SKIP,
    DETACH,
    UNSCHEDULE,
    BACKLOG,
    TO_NOTE,
    TO_TASK,
    PICK_COVER,
    REMOVE_COVER,
    USE_LIST_COVER,
    DELETE
}

@Stable
internal class EditorController(
    val runner: Runner,
    private val planner: State<PlannerSnapshot>,
    target: EditorTarget,
    private val actions: EditorActions,
    private val ids: () -> String = Ids::uuidv7,
    /** This device's folded headings of descriptions (a view, never a command). */
    val folds: HeadingFolds = MemoryHeadingFolds()
) {
    private val draftTarget = target as? EditorTarget.Draft
    private val requestedOccurrence = (target as? EditorTarget.Existing)?.occurrenceDate

    /** The task the editor is on; null for a draft that has not been given a title yet. */
    var taskId: String? by mutableStateOf((target as? EditorTarget.Existing)?.taskId)
        private set

    val isDraft: Boolean get() = taskId == null

    val snapshot: PlannerSnapshot get() = planner.value

    /** The live task's row as last published (a frame behind a command just run). */
    val task: Task? get() = taskId?.let { snapshot.reader.tasks[it] }?.takeIf { it.deleted_at == null }

    // What a draft holds until it is created (and what shows for the frame after, before the row is published).
    var draftSchedule: Schedule by mutableStateOf(draftTarget?.schedule ?: Schedule.None)
        private set
    var draftPriority: Int by mutableIntStateOf(0)
        private set
    var draftListId: String? by mutableStateOf(draftTarget?.listId)
        private set

    val title = TextFieldState(taskId?.let { snapshot.reader.tasks[it]?.title }.orEmpty())
    val description = TextFieldState(taskId?.let { snapshot.reader.tasks[it]?.description_md }.orEmpty())

    /** The stored text each field last showed: a field differs from it exactly when the user edited it. */
    private var syncedTitle = title.text.toString()
    private var syncedDescription = description.text.toString()
    private val descriptionSession = ids()

    var descriptionTooLong by mutableStateOf(false)
        private set

    /** The question "which occurrences?" a delete of a repeating task asks. */
    var question: AskDeleteScope? by mutableStateOf(null)
        private set

    /** The editor was asked to close from inside (a delete, "Close"): the sheet animates out, then calls `close()`. */
    var closing by mutableStateOf(false)
        private set

    /** Saves what was typed, then closes the editor. */
    fun requestClose() {
        flushAll()
        closing = true
    }

    /** Closes without saving (the task is gone). */
    fun finish() {
        closing = true
    }

    /** A repeating series' completion: the checkbox plays its moment although the series stays open. */
    var celebrating by mutableStateOf(false)

    var scheduleOpen by mutableStateOf(false)
        private set
    var listPickerOpen by mutableStateOf(false)
    var scheduleSession: String = ids()
        private set

    // ---- reads -------------------------------------------------------------------------------------------------

    val scheduleCtx: ScheduleCtx
        get() = snapshot.prefs.let { ScheduleCtx(snapshot.zone, snapshot.now, it.defaultDurationMin, it.weekStart) }

    val schedule: Schedule get() = task?.let(::scheduleOf) ?: draftSchedule

    val priority: Int get() = task?.priority ?: draftPriority

    val isNote: Boolean get() = task?.isNote == true

    val isClosed: Boolean get() = task?.isClosed == true

    val isWontDo: Boolean get() = task?.isWontDo == true

    val series: Series? get() = task?.let { Series.of(it) }

    /** The upcoming occurrence the editor stands at (a stale or the current one is the series). */
    val occurrence: String?
        get() {
            val t = task ?: return null
            val o = requestedOccurrence ?: return null
            return o.takeIf { it != currentOccurrence(t) && isOccurrence(t, it) }
        }

    /** The list the task lives in (the Inbox for a draft without one; a subtask draft: its parent's). */
    val list: PbList?
        get() {
            val r = snapshot.reader
            val id = task?.list_id ?: draftListId ?: draftTarget?.parentId?.let { r.tasks[it]?.list_id }
            return id?.let { liveList(r, it) } ?: r.lists.values.firstOrNull {
                it.kind == ListKind.LIST_KIND_INBOX && it.deleted_at == null
            }
        }

    /** The live ancestors, root first (cycle-safe). */
    val ancestors: List<Task>
        get() {
            val r = snapshot.reader
            val out = ArrayList<Task>()
            val own = taskId
            var p = (task?.parent_task_id ?: draftTarget?.parentId).orEmpty()
            while (p.isNotEmpty() && p != own && out.none { it.id == p }) {
                val t = r.tasks[p]?.takeIf { it.deleted_at == null } ?: break
                out.add(0, t)
                p = t.parent_task_id
            }
            return out
        }

    // ---- title and description ---------------------------------------------------------------------------------

    /** The title is the user's edit when it differs from what the store shows (a remote rename never overwrites it). */
    private val titleEdited: Boolean get() = title.text.toString() != syncedTitle

    /** Shows the stored [stored] title unless the user is editing it. */
    fun followTitle(stored: String) {
        if (!titleEdited) setText(title, stored)
        syncedTitle = stored
    }

    fun followDescription(stored: String) {
        if (description.text.toString() == syncedDescription) setText(description, stored)
        syncedDescription = stored
    }

    /** Sets [text] only when it differs: replacing the same text would move the caret to the end. */
    private fun setText(field: TextFieldState, text: String) {
        if (field.text.toString() != text) field.edit { replace(0, length, text) }
    }

    /**
     * Commits the title: a draft with a non-empty title becomes a task (`task.create`); an edited title of a task is a
     * `task.rename`; an emptied one is dropped and the stored title shows again.
     */
    fun commitTitle(saved: Boolean = false) {
        val text = cleanTitle(title.text.toString())
        val id = taskId
        if (id == null) {
            if (text.isNotEmpty()) create(text, saved)
            return
        }
        if (!titleEdited) return
        if (text.isEmpty()) {
            setText(title, syncedTitle)
            return
        }
        exec(saved, TaskEditCommands.rename, TaskRename(id, text))
        setText(title, text)
    }

    /** Runs a save: [saved] skips the runner's refusal for the account's access ([saveTypedAtAccessEnd]). */
    private fun <A> exec(saved: Boolean, command: Command<A>, args: A): RunOutcome =
        if (saved) runner.executeSaved(command, args) else runner.execute(command, args)

    private fun create(text: String, saved: Boolean = false) {
        val id = ids()
        val md = description.text.toString()
        val stored = if (fitsDescription(md)) md else ""
        val out = exec(
            saved,
            TaskEditCommands.create,
            TaskCreate(
                title = text,
                id = id,
                listId = draftListId,
                parentId = draftTarget?.parentId,
                schedule = draftSchedule.takeIf { it != Schedule.None },
                description = stored,
                priority = draftPriority
            )
        )
        if (out is RunOutcome.Ran) {
            taskId = id
            syncedTitle = text
            setText(title, text)
            // What was stored, not what is typed: a too-long text is not saved, and says so like a later edit would.
            syncedDescription = stored
            descriptionTooLong = stored != md
        }
    }

    /**
     * Saves the description when the user edited it (as `task.setDescription` of this editor's session, so a typing
     * session is one undo step); above the limit it shows the error instead. A draft keeps it until it is created.
     */
    fun flushDescription(saved: Boolean = false) {
        val id = taskId ?: return
        val md = description.text.toString()
        if (md == syncedDescription) return
        descriptionTooLong = !fitsDescription(md)
        if (descriptionTooLong) return
        // A refused save (editing paused) keeps the text pending: a later save, or the access-end save, takes it.
        if (exec(
                saved,
                TaskEditCommands.setDescription,
                TaskDescription(id, md, descriptionSession)
            ) is RunOutcome.Ran
        ) {
            syncedDescription = md
        }
    }

    /** Replaces the description by [md] at once (a toggled task item in the rendered view) and saves it. */
    fun replaceDescription(md: String) {
        setText(description, md)
        flushDescription()
    }

    /** Everything the user typed is saved: the title, then the description. Never call it inside a running command. */
    fun flushAll() {
        commitTitle()
        flushDescription()
    }

    /**
     * Access ended while the editor was open (billing spec §5.4; the host's exact timer at its end): what was typed
     * before it — the title, a draft's title, the description — is saved without the runner's refusal, held by the
     * server until access returns, so nothing typed is lost; then the fields read only.
     */
    fun saveTypedAtAccessEnd() {
        commitTitle(saved = true)
        flushDescription(saved = true)
    }

    // ---- editing paused ----------------------------------------------------------------------------------------

    /** Whether the account may edit now (the host's [EditorActions.canEdit]); read in composition. */
    val canEdit: Boolean get() = actions.canEdit

    /** True when editing is allowed; otherwise shows the paused notice and returns false (a picker does not open). */
    fun editOrSayPaused(): Boolean {
        if (canEdit) return true
        actions.editingPaused()
        return false
    }

    // ---- the bar -----------------------------------------------------------------------------------------------

    fun setPriority(p: Int) {
        val id = taskId
        if (id == null) {
            draftPriority = p
        } else {
            runner.run(TaskEditCommands.setPriority, TaskPriority(id, p))
        }
    }

    fun toggleDone() {
        val id = taskId ?: return
        if (!editOrSayPaused()) return
        val series = series != null
        val out = runner.execute(TaskCloseCommands.toggleDone, Subject(id, occurrence))
        val closed = (out as? RunOutcome.Ran)?.info as? Closed ?: return
        if (closed.celebrate.isNotEmpty()) {
            actions.celebrate(closed.celebrate)
            if (series) celebrating = true
        }
        actions.reported(closed)
    }

    // ---- the schedule panel ------------------------------------------------------------------------------------

    fun openSchedule() {
        if (!editOrSayPaused()) return
        scheduleSession = ids()
        scheduleOpen = true
    }

    fun closeSchedule() {
        scheduleOpen = false
    }

    private fun scheduleArgs(next: Schedule, id: String) = TaskSchedule(id, next, scheduleSession)

    /** Whether the planner takes [next] for this task now (a backlog subtask of a backlog parent refuses every date). */
    fun canSchedule(next: Schedule): Boolean {
        val id = taskId ?: return validSchedule(next)
        return validSchedule(next) &&
            runner.available(TaskScheduleCommands.setSchedule, scheduleArgs(next, id))
    }

    /** Runs the change when the schedule is one the planner accepts; true when it was applied. */
    fun applySchedule(next: Schedule): Boolean {
        if (!validSchedule(next)) return false
        val id = taskId
        if (id == null) {
            draftSchedule = next
            return true
        }
        return runner.run(TaskScheduleCommands.setSchedule, scheduleArgs(next, id))
    }

    fun setRepeat(rrule: String, mode: RepeatMode): Boolean {
        val id = taskId ?: return false
        return runner.run(TaskRepeatCommands.setRepeat, TaskRepeat(id, rrule, mode, scheduleSession))
    }

    /** Returns true when the list was applied; a new reminder asks the host for the notifications permission. */
    fun setReminders(next: List<Reminder>, added: Boolean): Boolean {
        val id = taskId ?: return false
        val ran = runner.run(TaskScheduleCommands.setReminders, TaskReminders(id, next, scheduleSession))
        if (ran && added) actions.reminderAdded()
        return ran
    }

    // ---- the footer --------------------------------------------------------------------------------------------

    /** "Move to list…": a draft picks at once; a task asks the command first (a note moves too). */
    fun pickList() {
        if (!editOrSayPaused()) return
        val id = taskId
        if (id == null) {
            if (draftTarget?.parentId == null) listPickerOpen = true
        } else if (runner.execute(TaskPlaceCommands.pickList, TaskRef(id)) is RunOutcome.Effect) {
            listPickerOpen = true
        }
    }

    fun moveToList(listId: String) {
        listPickerOpen = false
        val id = taskId
        if (id == null) {
            draftListId = listId
        } else {
            runner.run(TaskPlaceCommands.move, TaskMove(id, listId, null, TaskMove.END))
        }
    }

    fun addTag(tagId: String) {
        taskId?.let { runner.run(TagCommands.addTag, TaskAddTag.ById(it, tagId)) }
    }

    fun createTag(name: String) {
        taskId?.let { runner.run(TagCommands.addTag, TaskAddTag.ByName(it, name)) }
    }

    fun removeTag(tagId: String) {
        taskId?.let { runner.run(TagCommands.removeTag, TaskTagRef(it, tagId)) }
    }

    // ---- subtasks ----------------------------------------------------------------------------------------------

    fun addSubtask(title: String): Boolean {
        val id = taskId ?: return false
        return runner.run(TaskEditCommands.create, TaskCreate(title = title, parentId = id))
    }

    fun toggleSubtask(id: String) {
        if (!editOrSayPaused()) return
        val out = runner.execute(TaskCloseCommands.toggleDone, Subject(id))
        (out as? RunOutcome.Ran)?.info?.let { info ->
            (info as? Closed)?.takeIf { it.celebrate.isNotEmpty() }?.let { actions.celebrate(it.celebrate) }
            actions.reported(info)
        }
    }

    fun moveSubtask(id: String, index: Int) {
        val parent = taskId ?: return
        val listId = snapshot.reader.tasks[parent]?.list_id ?: return
        runner.run(TaskPlaceCommands.move, TaskMove(id, listId, parent, index))
    }

    fun openTask(id: String, occurrenceDate: String? = null) {
        flushAll()
        actions.openTask(id, occurrenceDate)
    }

    // ---- the cover (list covers spec §4.3) ------------------------------------------------------------------------

    /** The cover the strip shows: the task's own, else its list's (the cards' rule); null for a draft or none. */
    val cover: TaskCover? get() = task?.let { shownCover(it, snapshot.reader) }

    /** The shown cover is the list's (the strip offers Change, not the list's photo as the task's own). */
    val coverInherited: Boolean get() = task?.let { ownCover(it) == null } == true && cover != null

    /** "Use list cover" is offered: the task's field is set (own or `NONE`) and its list has a cover. */
    val canUseListCover: Boolean get() = taskId?.let { runner.available(TaskEditCommands.useListCover, TaskRef(it)) } ==
        true

    /** The cover picker (the strip's "Change cover", the ⋯ menu's "Set cover…"); paused, the notice instead. */
    fun pickCover() {
        val id = taskId ?: return
        if (editOrSayPaused()) actions.pickCover(id)
    }

    /** The calendar button shows: a saved task with a date (a note has none). */
    val canShowInCalendar: Boolean get() = task != null && !isNote && schedule != Schedule.None

    fun showInCalendar() {
        taskId?.let { actions.showInCalendar(it, occurrence) }
    }

    fun useListCover() {
        taskId?.let { runner.run(TaskEditCommands.useListCover, TaskRef(it)) }
    }

    // ---- the ⋯ menu --------------------------------------------------------------------------------------------

    /** The entries the ⋯ menu offers now, in order. */
    fun moreEntries(): List<MoreAction> {
        val id = taskId ?: return emptyList()
        val t = task ?: return emptyList()
        val subject = Subject(id, occurrence)
        val out = ArrayList<MoreAction>()
        if (!t.isNote && runner.available(TaskCloseCommands.toggleWontDo, subject)) out.add(MoreAction.WONT_DO)
        if (series != null && runner.available(TaskRepeatCommands.skipOccurrence, subject)) out.add(MoreAction.SKIP)
        if (occurrence != null && runner.available(TaskRepeatCommands.detachOccurrence, subject)) {
            out.add(MoreAction.DETACH)
        }
        if (canUnschedule(id, t)) out.add(MoreAction.UNSCHEDULE)
        if (runner.available(TaskCloseCommands.toggleBacklog, TaskRef(id))) out.add(MoreAction.BACKLOG)
        if (t.isNote) {
            if (runner.available(TaskEditCommands.toTask, TaskRef(id))) out.add(MoreAction.TO_TASK)
        } else if (runner.available(TaskEditCommands.toNote, TaskRef(id))) {
            out.add(MoreAction.TO_NOTE)
        }
        out.add(MoreAction.PICK_COVER)
        if (runner.available(TaskEditCommands.removeCover, TaskRef(id))) out.add(MoreAction.REMOVE_COVER)
        if (runner.available(TaskEditCommands.useListCover, TaskRef(id))) out.add(MoreAction.USE_LIST_COVER)
        out.add(MoreAction.DELETE)
        return out
    }

    /**
     * "Remove from calendar" (owner 2026-11-23: a task thrown back to its list, a subtask under its parent): the web's
     * "Remove date" (`task.schedulePreset` clear), offered for a dated task that is not a series (owner: unscheduling a
     * series deletes its rule, the drag onto the Tasks panel refuses it too; the date panel still clears one) and never
     * on an occurrence (the preset refuses it there).
     */
    private fun canUnschedule(id: String, t: Task): Boolean = occurrence == null && t.rrule.isEmpty() &&
        runner.available(TaskScheduleCommands.schedulePreset, TaskPreset(id, SchedulePreset.CLEAR))

    fun run(action: MoreAction) {
        val id = taskId ?: return
        val subject = Subject(id, occurrence)
        val onOccurrence = occurrence != null
        when (action) {
            MoreAction.WONT_DO -> report(runner.execute(TaskCloseCommands.toggleWontDo, subject))

            MoreAction.SKIP -> {
                val out = runner.execute(TaskRepeatCommands.skipOccurrence, subject)
                report(out)
                val next = ((out as? RunOutcome.Ran)?.info as? Skipped)?.select
                if (onOccurrence && next != null) actions.openTask(next.id, next.occurrence)
            }

            MoreAction.DETACH -> {
                val out = runner.execute(TaskRepeatCommands.detachOccurrence, subject)
                report(out)
                ((out as? RunOutcome.Ran)?.info as? Detached)?.let { actions.openTask(it.holder, null) }
            }

            MoreAction.UNSCHEDULE ->
                report(runner.execute(TaskScheduleCommands.schedulePreset, TaskPreset(id, SchedulePreset.CLEAR)))

            MoreAction.BACKLOG -> report(runner.execute(TaskCloseCommands.toggleBacklog, TaskRef(id)))

            MoreAction.TO_NOTE -> report(runner.execute(TaskEditCommands.toNote, TaskRef(id)))

            MoreAction.TO_TASK -> report(runner.execute(TaskEditCommands.toTask, TaskRef(id)))

            MoreAction.PICK_COVER -> pickCover()

            MoreAction.REMOVE_COVER -> runner.run(TaskEditCommands.removeCover, TaskRef(id))

            MoreAction.USE_LIST_COVER -> runner.run(TaskEditCommands.useListCover, TaskRef(id))

            MoreAction.DELETE -> {
                // What was typed is saved first, so Undo of the delete brings the task back as it was.
                flushAll()
                when (val out = runner.execute(TaskCloseCommands.delete, subject)) {
                    is RunOutcome.Effect -> question = out.value as? AskDeleteScope

                    is RunOutcome.Ran -> {
                        report(out)
                        closing = true
                    }

                    // A failure was reported and the shell says so; the editor stays open.
                    RunOutcome.Unavailable, RunOutcome.Paywall, is RunOutcome.Failed -> Unit
                }
            }
        }
    }

    /** The delete question's answer; null (Cancel) just closes the question. */
    fun answer(scope: DeleteScope?) {
        val q = question ?: return
        question = null
        if (scope == null) return
        val out = runner.execute(
            TaskCloseCommands.deleteRepeat,
            TaskDeleteRepeat(q.subject.id, scope, q.subject.occurrence)
        )
        if (out is RunOutcome.Ran) {
            report(out)
            closing = true
        }
    }

    private fun report(out: RunOutcome) {
        (out as? RunOutcome.Ran)?.info?.let(actions::reported)
    }

    /** True for a status that shows the won't-do cross. */
    val showsCross: Boolean get() = isWontDo && occurrence == null

    val isDone: Boolean get() = isClosed && occurrence == null
}
