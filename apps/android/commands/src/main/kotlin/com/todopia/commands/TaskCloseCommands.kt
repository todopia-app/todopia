// Port of web/src/lib/commands/defs/task.ts: task.toggleDone, task.toggleWontDo (donePlan, wontDoPlan, closeStep,
// reopenStep), task.delete, task.deleteRepeat (deleteSeries, deleteRepeatStep), task.toggleBacklog (backlogMove,
// backlogPlan) — the single forms (`{items}` sets are not in v1).
package com.todopia.appmands

import com.todopia.model.backlog.fromBacklog
import com.todopia.model.backlog.toBacklog
import com.todopia.model.repeat.DeleteScope
import com.todopia.model.repeat.closeOccurrenceMutations
import com.todopia.model.repeat.currentOccurrence
import com.todopia.model.repeat.deleteOccurrenceMutations
import com.todopia.model.schedule.Schedule
import com.todopia.model.schedule.scheduleOf
import com.todopia.model.store.PlannerReader
import com.todopia.model.subtasks.closeTree
import com.todopia.model.subtasks.reopenChain
import com.todopia.model.task.isClosed
import com.todopia.model.task.isNote
import com.todopia.model.task.isWontDo
import com.todopia.model.task.trashTask
import todopia.sync.v1.Task
import todopia.sync.v1.TaskStatus

object TaskCloseCommands {
    /** A task and, for a series, the occurrence it acts at (its current one when the subject names none). */
    private class Item(val t: Task, val occurrence: String?)

    /** The subject as an occurrence-acting command reads it (R4); null when its task is gone or its occurrence stale. */
    private fun item(ctx: CommandContext, s: Subject): Item? {
        val t = ctx.liveSubject(s.id, s.occurrence) ?: return null
        return Item(t, s.occurrence ?: currentOccurrence(t))
    }

    /** A note is never done (ADR 0030): no item. */
    private fun closable(ctx: CommandContext, s: Subject): Item? = item(ctx, s)?.takeIf { !it.t.isNote }

    /**
     * The closing as [status] in one step: a task with its open subtree (`closeTree`), a series' occurrence by a closed
     * copy and the series' advance or the occurrence's exdate (A16).
     */
    private fun closeStep(ctx: CommandContext, i: Item, status: TaskStatus): CommandResult? {
        val celebrates = status == TaskStatus.TASK_STATUS_DONE
        if (i.occurrence == null) {
            val celebrate = if (celebrates) listOf(i.t.id) else emptyList()
            return CommandResult.Data(closeTree(ctx.reader, i.t, status), info = Closed(status, celebrate, null, null))
        }
        val copyId = ctx.idGen()
        val r = closeOccurrenceMutations(
            ctx.reader,
            i.t,
            status,
            ctx.seriesDay(i.t),
            copyId,
            ctx.uuidv5,
            i.occurrence
        ) ?: return null
        if (r.mutations.isEmpty()) return null
        val copied = creates(r.mutations, copyId)
        val next = r.next
        // No next and no copy: the last occurrence closed the task itself.
        val notice = when {
            next != null -> OccurrenceNotice.Next(ctx.chipDay(i.t, next))
            copied -> OccurrenceNotice.CopyClosed
            else -> OccurrenceNotice.SeriesEnded
        }
        val celebrate = when {
            !celebrates -> emptyList()
            copied -> listOf(i.t.id, copyId)
            else -> listOf(i.t.id)
        }
        return CommandResult.Data(r.mutations, info = Closed(status, celebrate, notice, if (copied) copyId else null))
    }

    /**
     * The reopen of a closed task as `reopenChain` reopens it (A9, C6): under a backlog parent as backlog with its day
     * lost, otherwise to-do with its day kept; in the backlog panel (C1) an undated task as backlog.
     */
    private fun reopenStep(ctx: CommandContext, t: Task): CommandResult? {
        if (!t.isClosed) return null
        val backlog = ctx.env.panel == Panel.BACKLOG && scheduleOf(t) == Schedule.None
        return stepOf(reopenChain(ctx.reader, t, backlog))
    }

    /** `x`: complete an open task (an occurrence by a done copy), else reopen it (a won't-do task reopens, never done). */
    val toggleDone = Command<Subject>(
        id = "task.toggleDone",
        title = "Complete",
        available = { ctx, a -> closable(ctx, a) != null }
    ) { ctx, a ->
        closable(ctx, a)?.let {
            if (it.t.isClosed) reopenStep(ctx, it.t) else closeStep(ctx, it, TaskStatus.TASK_STATUS_DONE)
        }
    }

    /** `shift+x` (ADR 0035): mark won't do what is not won't do, else reopen it. Never celebrates. */
    val toggleWontDo = Command<Subject>(
        id = "task.toggleWontDo",
        title = "Won't do",
        available = { ctx, a -> closable(ctx, a) != null }
    ) { ctx, a ->
        closable(ctx, a)?.let {
            if (it.t.isWontDo) reopenStep(ctx, it.t) else closeStep(ctx, it, TaskStatus.TASK_STATUS_WONT_DO)
        }
    }

    /**
     * To the trash with its subtree, one undoable step; a repeating task asks which occurrences first ([AskDeleteScope],
     * then `task.deleteRepeat`).
     */
    val delete = Command<Subject>(
        id = "task.delete",
        title = "Delete task",
        available = { ctx, a -> item(ctx, a) != null }
    ) { ctx, a ->
        item(ctx, a)?.let {
            if (it.occurrence == null) {
                CommandResult.Data(listOf(trashTask(it.t)), info = Deleted(DeleteNotice.TaskDeleted))
            } else {
                CommandResult.Effect(AskDeleteScope(Subject(a.id, a.occurrence), it.t.title))
            }
        }
    }

    /**
     * A18: the delete question's answer at the occurrence. Only this: the occurrence skipped (an exdate, or the advance
     * of the current one), the trash at the last one; All future: the rule ends the day before it, or the trash when it
     * is the current one; All unfinished: the trash. Unavailable for a task that does not repeat.
     */
    val deleteRepeat = Command<TaskDeleteRepeat>(
        id = "task.deleteRepeat",
        title = "Delete task",
        internal = true,
        available = { ctx, a -> deleteRepeatStep(ctx, a) != null }
    ) { ctx, a -> deleteRepeatStep(ctx, a) }

    private fun deleteRepeatStep(ctx: CommandContext, a: TaskDeleteRepeat): CommandResult? {
        val i = item(ctx, Subject(a.id, a.occurrence)) ?: return null
        val date = i.occurrence ?: return null
        val step = deleteOccurrenceMutations(ctx.reader, i.t, a.scope, date, ctx.seriesDay(i.t)) ?: return null
        if (step.mutations.isEmpty()) return null
        if (!step.seriesStays) return CommandResult.Data(step.mutations, info = Deleted(DeleteNotice.TaskDeleted))
        val after = Projection(ctx.reader).apply { add(step.mutations) }.tasks.getValue(i.t.id)
        val notice = if (a.scope == DeleteScope.FUTURE) {
            DeleteNotice.RepeatEnds(ctx.chipDay(i.t, epochDayOf(date)))
        } else {
            DeleteNotice.OccurrenceDeleted
        }
        return CommandResult.Data(step.mutations, info = Deleted(notice, seriesItem(after, currentOccurrence(after))))
    }

    /** What `b` does to a task (A14): into the backlog (true), out of it (false), or nothing (null). */
    private fun backlogMove(r: PlannerReader, t: Task): Boolean? {
        // A note is never a backlog root (ADR 0030): it travels with its subtree only.
        if (t.isClosed || t.isNote) return null
        if (t.status != TaskStatus.TASK_STATUS_BACKLOG) return true
        // A backlog subtask of a backlog parent cannot come out alone: its parent moves out first.
        val parent = if (t.parent_task_id.isEmpty()) null else r.tasks[t.parent_task_id]
        return if (parent?.status == TaskStatus.TASK_STATUS_BACKLOG) null else false
    }

    /** `b` (M5a A14): the task and its subtree into the backlog (the schedules cleared on the way in), or out of it. */
    val toggleBacklog = Command<TaskRef>(
        id = "task.toggleBacklog",
        title = "Move to backlog",
        available = { ctx, a -> ctx.liveTask(a.id)?.let { backlogMove(ctx.reader, it) } != null }
    ) { ctx, a ->
        val t = ctx.liveTask(a.id)
        val into = t?.let { backlogMove(ctx.reader, it) }
        if (t == null || into == null) {
            null
        } else {
            stepOf(if (into) toBacklog(ctx.reader, t) else fromBacklog(ctx.reader, t), info = BacklogMoved(into))
        }
    }
}
