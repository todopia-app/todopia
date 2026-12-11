// Port of web/src/lib/commands/defs/task.ts: task.setRepeat (repeatChange), task.skipOccurrence (currentAfterSkip),
// task.detachOccurrence (M5b, ADR 0017).
package com.todopia.appmands

import com.todopia.core.isoOfEpochDay
import com.todopia.model.backlog.fromBacklog
import com.todopia.model.repeat.Series
import com.todopia.model.repeat.currentOccurrence
import com.todopia.model.repeat.repeatModeOf
import com.todopia.model.repeat.setRepeatMutation
import com.todopia.model.repeat.skipOccurrenceMutations
import com.todopia.model.schedule.Schedule
import com.todopia.model.schedule.scheduleOf
import com.todopia.model.task.isClosed
import com.todopia.model.task.isNote
import todopia.sync.v1.Mutation
import todopia.sync.v1.Task
import todopia.sync.v1.TaskStatus

object TaskRepeatCommands {
    /**
     * A7 / A8 / A23: the repeat UPDATE for a live, open task (never a note; a subtask too, ADR 0068); no mode keeps the
     * task's own. A rule dates an undated task today (A8), so a backlog subtask of a backlog parent takes none (C4).
     */
    private fun repeatChange(ctx: CommandContext, a: TaskRepeat): Pair<Task, Mutation>? {
        val t = ctx.liveTask(a.id)
        if (t == null || t.isClosed || t.isNote) return null
        val today = ctx.deviceToday()
        val dates = a.rrule.isNotEmpty() && scheduleOf(t) == Schedule.None
        if (dates && ctx.dateRefused(t, Schedule.AllDay(today, today))) return null
        val m = setRepeatMutation(t, a.rrule, a.mode ?: repeatModeOf(t), today, ctx.defaults) ?: return null
        return t to m
    }

    /**
     * Set or clear the repeat. A backlog task is undated: the repeat dates it, so it leaves the backlog with its
     * backlog subtree (A8, M5a A15). A date panel session's repeat changes coalesce among themselves (A27).
     */
    val setRepeat = Command<TaskRepeat>("task.setRepeat", "Repeat") { ctx, a ->
        repeatChange(ctx, a)?.let { (t, m) ->
            val backlog = t.status == TaskStatus.TASK_STATUS_BACKLOG
            val out = if (backlog) fromBacklog(ctx.reader, t, includeSelf = false) else emptyList()
            val key = a.session?.takeIf { it.isNotEmpty() }?.let { "repeat:${a.id}:$it" }
            CommandResult.Data(listOf(m) + out, coalesce = key)
        }
    }

    /** The series' current occurrence after skipping [date] ([next] = the skip's next start). */
    private fun currentAfterSkip(t: Task, date: String, next: Int?): String? =
        if (date == currentOccurrence(t)) next?.let(::isoOfEpochDay) else currentOccurrence(t)

    /**
     * A19: an exdate, or the series' advance at its current occurrence; unavailable at the last one. The skipped item is
     * gone: a selection on it moves to the series' current one ([Skipped.select], A21, C9).
     */
    val skipOccurrence = Command<Subject>("task.skipOccurrence", "Skip this occurrence") { ctx, a ->
        val t = ctx.liveSubject(a.id, a.occurrence)
        val r = t?.let { skipOccurrenceMutations(ctx.reader, it, ctx.seriesDay(it), a.occurrence) }
        if (t == null || r == null || r.mutations.isEmpty()) {
            null
        } else {
            val date = a.occurrence ?: currentOccurrence(t).orEmpty()
            val next = r.next
            CommandResult.Data(
                r.mutations,
                info = Skipped(next?.let { ctx.chipDay(t, it) }, seriesItem(t, currentAfterSkip(t, date, next)))
            )
        }
    }

    /** A14 / A15: a to-do copy of the occurrence, which the UI opens and selects ([Detached]). */
    val detachOccurrence = Command<Subject>(
        id = "task.detachOccurrence",
        title = "Edit this occurrence separately",
        available = { ctx, a -> ctx.liveSubject(a.id, a.occurrence)?.let { Series.of(it) } != null }
    ) { ctx, a ->
        ctx.liveSubject(a.id, a.occurrence)?.let { t ->
            ctx.detachStep(t, a.occurrence)?.let { CommandResult.Data(it.mutations, info = Detached(it.holder)) }
        }
    }
}
