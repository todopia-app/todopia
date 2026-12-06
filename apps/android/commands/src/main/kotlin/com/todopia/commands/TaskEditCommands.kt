// Port of web/src/lib/commands/defs/task.ts: task.create (createTarget, createPlan), task.rename, task.setDescription,
// task.setPriority, task.setCover, task.removeCover, task.useListCover (list covers spec §4.4); and of
// web/src/lib/commands/convert-step.ts (task.toNote, task.toTask, one task).
package com.todopia.appmands

import com.todopia.model.cover.coversEqual
import com.todopia.model.cover.listCoverOf
import com.todopia.model.cover.removeCover
import com.todopia.model.cover.setCover
import com.todopia.model.cover.shownCover
import com.todopia.model.cover.useListCover
import com.todopia.model.note.convertToNote
import com.todopia.model.note.convertToTask
import com.todopia.model.reminders.ReminderKind
import com.todopia.model.schedule.Schedule
import com.todopia.model.schedule.validSchedule
import com.todopia.model.subtasks.reopenUnder
import com.todopia.model.tag.liveTag
import com.todopia.model.task.MAX_DEPTH
import com.todopia.model.task.NewTask
import com.todopia.model.task.Priority
import com.todopia.model.task.cleanTitle
import com.todopia.model.task.createTask
import com.todopia.model.task.endSortKey
import com.todopia.model.task.fitsDescription
import com.todopia.model.task.isNote
import com.todopia.model.task.renameTask
import com.todopia.model.task.setDescription
import com.todopia.model.task.setPriority
import com.todopia.model.task.startSortKey
import com.todopia.model.task.taskDepth
import com.todopia.model.tasktag.addTag
import todopia.sync.v1.Mutation
import todopia.sync.v1.Task
import todopia.sync.v1.TaskStatus

object TaskEditCommands {
    private class Target(val listId: String, val parent: Task?, val tagId: String?)

    /**
     * Where `task.create` puts a task: under [TaskCreate.parentId] (that live task's list, below the depth limit), else
     * [TaskCreate.listId] while that list is live, else the Inbox; a live [TaskCreate.tagId] adds its link.
     */
    private fun target(ctx: CommandContext, a: TaskCreate): Target? {
        val tag = a.tagId?.takeIf { liveTag(ctx.reader, it) != null }
        if (a.parentId != null) {
            val parent = ctx.liveTask(a.parentId) ?: return null
            return if (taskDepth(ctx.reader, parent.id) < MAX_DEPTH) Target(parent.list_id, parent, tag) else null
        }
        if (a.listId != null) {
            val l = ctx.reader.lists[a.listId]
            return if (l != null && l.deleted_at == null) Target(a.listId, null, tag) else null
        }
        return ctx.inboxId?.let { Target(it, null, tag) }
    }

    private class Plan(val target: Target, val title: String, val reopen: List<Mutation>, val backlog: Boolean)

    /**
     * What `task.create` writes besides the task: the target, the parent chain's reopen (a new open subtask under a
     * done parent reopens it, in the same step) and the status: backlog when asked (A16) or under a parent that is, or
     * reopens as, backlog (A9, C2). Null when nothing can be created: no target, an empty title, a taken id, an
     * unknown priority, a description over the limit, or a schedule that is invalid or on a backlog task.
     */
    private fun plan(ctx: CommandContext, a: TaskCreate): Plan? {
        val target = target(ctx, a) ?: return null
        val title = cleanTitle(a.title)
        // A client-made id must be new: the store holds every task it knows, trashed or done.
        if (title.isEmpty() || (a.id != null && ctx.reader.tasks.containsKey(a.id))) return null
        if (!Priority.isValid(a.priority) || !fitsDescription(a.description)) return null
        val up = target.parent?.let { reopenUnder(ctx.reader, it.id) }
        val backlog = a.backlog || up?.status == TaskStatus.TASK_STATUS_BACKLOG
        if (a.schedule != null && (backlog || !validSchedule(a.schedule))) return null
        return Plan(target, title, up?.mutations.orEmpty(), backlog)
    }

    val create = Command<TaskCreate>(
        id = "task.create",
        title = "Create task",
        available = { ctx, a -> plan(ctx, a) != null }
    ) { ctx, a ->
        plan(ctx, a)?.let { p ->
            val parent = p.target.parent
            // The whole index of the siblings (done and trashed rows included), so no key is repeated.
            val siblings = if (parent != null) ctx.reader.childrenOf(parent.id) else ctx.reader.tasksIn(p.target.listId)
            val keys = siblings.map { it.sort_key }
            val kind = when (a.schedule) {
                is Schedule.Timed -> ReminderKind.TIMED
                is Schedule.AllDay -> ReminderKind.ALL_DAY
                else -> null
            }
            val created = createTask(
                NewTask(
                    id = a.id,
                    listId = p.target.listId,
                    title = p.title,
                    sortKey = if (a.top) startSortKey(keys) else endSortKey(keys),
                    priority = a.priority,
                    parentTaskId = parent?.id.orEmpty(),
                    schedule = a.schedule,
                    status = if (p.backlog) TaskStatus.TASK_STATUS_BACKLOG else TaskStatus.TASK_STATUS_TODO,
                    descriptionMd = a.description,
                    // O3: the default of the schedule's kind (`createTask` writes it only with a schedule).
                    reminders = kind?.let { ctx.defaults.of(it) }.orEmpty()
                ),
                ctx.idGen
            )
            val link = p.target.tagId?.let { listOf(addTag(created.id, it, ctx.uuidv5)) }.orEmpty()
            CommandResult.Data(listOf(created) + link + p.reopen, info = TaskCreated(created.id))
        }
    }

    val rename = Command<TaskRename>("task.rename", "Rename task") { ctx, a ->
        val t = ctx.liveTask(a.id)
        val title = cleanTitle(a.title)
        if (t == null || title.isEmpty() || title == t.title) null else stepOf(renameTask(t, title))
    }

    private fun descriptionChange(ctx: CommandContext, a: TaskDescription): Task? =
        ctx.liveTask(a.id)?.takeIf { a.session.isNotEmpty() && a.md != it.description_md && fitsDescription(a.md) }

    /** One UPDATE of one field, so the saves of an editor session coalesce into one undo step (ADR 0008). */
    val setDescription = Command<TaskDescription>("task.setDescription", "Edit description") { ctx, a ->
        descriptionChange(ctx, a)?.let {
            CommandResult.Data(listOf(setDescription(it, a.md)), coalesce = "desc:${a.id}:${a.session}")
        }
    }

    /** Available for every live task but a note (R2): the current priority is a no-op, not an unavailable row. */
    val setPriority = Command<TaskPriority>(
        id = "task.setPriority",
        title = "Set priority",
        available = { ctx, a -> Priority.isValid(a.priority) && ctx.liveTask(a.id)?.isNote == false }
    ) { ctx, a ->
        val t = ctx.liveTask(a.id)
        if (t == null || t.isNote || !Priority.isValid(a.priority) || t.priority == a.priority) {
            null
        } else {
            stepOf(setPriority(t, a.priority))
        }
    }

    /** The picker's photo as the task's own cover (internal: the picker runs it); an equal cover is no step. */
    val setCover = Command<TaskCoverSet>(
        id = "task.setCover",
        title = "Set cover",
        internal = true,
        available = { ctx, a -> ctx.liveTask(a.id) != null }
    ) { ctx, a ->
        ctx.liveTask(a.id)?.takeIf { !coversEqual(it.cover, a.cover) }?.let { stepOf(setCover(it, a.cover)) }
    }

    /**
     * Available whenever a cover is shown (own or the list's). Under a list cover it writes `NONE` (the task then shows
     * none), else it clears the field.
     */
    val removeCover = Command<TaskRef>(
        id = "task.removeCover",
        title = "Remove cover",
        available = { ctx, a -> ctx.liveTask(a.id)?.let { shownCover(it, ctx.reader) } != null }
    ) { ctx, a -> stepOf(ctx.liveTask(a.id)?.let { removeCover(it, ctx.reader) }) }

    /** Back to the list's cover: the task's field (own or `NONE`) is cleared; only while its list has a cover. */
    val useListCover = Command<TaskRef>(
        id = "task.useListCover",
        title = "Use list cover",
        available = { ctx, a ->
            ctx.liveTask(a.id)?.let { it.cover != null && listCoverOf(it, ctx.reader) != null } ==
                true
        }
    ) { ctx, a -> stepOf(ctx.liveTask(a.id)?.let { useListCover(it, ctx.reader) }) }

    /**
     * Convert to note (ADR 0030): the task's `noteFields`, a backlog task's backlog subtree leaving the backlog with
     * it. The web's notice keys on the surface the user is on (a card or a backlog row disappears): the UI's.
     */
    val toNote = Command<TaskRef>("task.toNote", "Convert to note") { ctx, a ->
        ctx.liveTask(a.id)?.takeIf { !it.isNote }?.let { stepOf(convertToNote(ctx.reader, it)) }
    }

    /** Convert to task: the note becomes to-do, or backlog under a backlog parent (a done parent chain reopens). */
    val toTask = Command<TaskRef>("task.toTask", "Convert to task") { ctx, a ->
        ctx.liveTask(a.id)?.takeIf { it.isNote }?.let { stepOf(convertToTask(ctx.reader, it)) }
    }
}
