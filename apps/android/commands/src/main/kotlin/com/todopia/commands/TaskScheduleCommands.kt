// Port of web/src/lib/commands/defs/task.ts: task.setSchedule (gestureChange, scheduleChange), task.schedulePreset
// (presetChange), task.headerMove (headerMoveStep, headerKeyUpdates), task.unscheduleTo (unscheduleStep: a calendar
// card dropped on the Tasks panel), task.setReminders (remindersChange) — the single forms. `task.shift` (keyboard
// quarter hours) is a desktop gesture, not ported.
package com.todopia.appmands

import com.todopia.model.backlog.isScheduled
import com.todopia.model.header.headerDropKeys
import com.todopia.model.header.setHeaderKey
import com.todopia.model.header.withHeaderKey
import com.todopia.model.schedule.Schedule
import com.todopia.model.schedule.preset
import com.todopia.model.schedule.sameSchedule
import com.todopia.model.schedule.scheduleOf
import com.todopia.model.schedule.setSchedule
import com.todopia.model.schedule.validSchedule
import com.todopia.model.tag.retagMutations
import com.todopia.model.task.Priority
import com.todopia.model.task.canNest
import com.todopia.model.task.isNote
import com.todopia.model.task.setPriority
import com.todopia.model.task.setReminders
import todopia.sync.v1.Mutation

object TaskScheduleCommands {
    /**
     * The date panel's schedule: one UPDATE of the schedule fields (and the status of a backlog task), so the changes
     * of a panel session coalesce into one undo step (ADR 0008); a backlog task leaving by its first date takes its
     * backlog subtree out in that step (A15). A step that also writes reminders (a first date, a kind change) masks
     * them, so it is a step of its own when the session's first step did not. With an occurrence (a calendar gesture,
     * A14) the occurrence detaches to the schedule, its own step ([Detached]).
     */
    val setSchedule = Command<TaskSchedule>(
        id = "task.setSchedule",
        title = "Set schedule",
        available = { ctx, a ->
            if (a.occurrence != null) {
                a.session.isNotEmpty() && ctx.occurrenceChange(a.id, a.occurrence) { a.schedule } != null
            } else {
                ctx.scheduleChange(a.id, a.schedule, a.session) != null
            }
        }
    ) { ctx, a ->
        if (a.occurrence != null) {
            val c = if (a.session.isEmpty()) null else ctx.occurrenceChange(a.id, a.occurrence) { a.schedule }
            c?.let { ctx.detachTo(it, a.occurrence) }
        } else {
            ctx.scheduleChange(a.id, a.schedule, a.session)?.let { t ->
                setSchedule(t, a.schedule, ctx.defaults)?.let { m ->
                    CommandResult.Data(
                        listOf(m) + leavingBacklog(ctx.reader, t, a.schedule),
                        coalesce = "sched:${a.id}:${a.session}"
                    )
                }
            }
        }
    }

    /**
     * The task and the schedule a preset gives it, when that differs and is valid. With an occurrence the preset starts
     * from that occurrence's schedule (A14; "clear" is refused there).
     */
    private fun presetChange(ctx: CommandContext, a: TaskPreset): OccurrenceChange? {
        val c = ctx.scheduleCtx
        if (a.occurrence != null) return ctx.occurrenceChange(a.id, a.occurrence) { preset(a.preset, it, c) }
        val t = ctx.liveTask(a.id)?.takeIf { !it.isNote } ?: return null
        val current = scheduleOf(t)
        val next = preset(a.preset, current, c)
        val changes = !sameSchedule(current, next) && validSchedule(next) && !ctx.dateRefused(t, next)
        return if (changes) OccurrenceChange(t, next) else null
    }

    /**
     * Today, Tomorrow, Next week, Remove date: one normal undo step per choice (no coalescing). Remove date says
     * [DateRemoved] (the phone's "Date removed" notice; the editor's "Remove from calendar" runs it).
     */
    val schedulePreset = Command<TaskPreset>(
        id = "task.schedulePreset",
        title = "Set date",
        available = { ctx, a -> presetChange(ctx, a) != null }
    ) { ctx, a ->
        val c = presetChange(ctx, a)
        if (c != null && a.occurrence != null) {
            ctx.detachTo(c, a.occurrence)
        } else {
            c?.let { setSchedule(it.t, it.next, ctx.defaults) }?.let { m ->
                CommandResult.Data(
                    listOf(m) + leavingBacklog(ctx.reader, c.t, c.next),
                    info = DateRemoved.takeIf { c.next == Schedule.None }
                )
            }
        }
    }

    /** The UPDATEs of a drop's header keys (task id -> key; every id names a live task: a group's bars). */
    private fun headerKeyUpdates(ctx: CommandContext, writes: Map<String, String>): List<Mutation> =
        writes.mapNotNull { (id, key) -> ctx.reader.tasks[id]?.let { setHeaderKey(it, key) } }

    /** A sentinel id for a copy that does not exist yet (task ids are UUIDs, never empty). */
    private const val NEW_COPY = ""

    /**
     * `task.headerMove`'s step: a detach to a copy at the place (an occurrence dragged to another day), a schedule
     * change with the moved task's key (a task dragged to another day), or the keys of a reorder in place (an
     * occurrence's reorder writes the series). Null when nothing would change.
     */
    private fun headerMoveStep(ctx: CommandContext, a: TaskHeaderMove): CommandResult? {
        val t = ctx.liveTask(a.id)
        if (t == null || t.isNote || a.session.isEmpty()) return null
        val group = ctx.headerGroup(a.day)
        if (a.schedule != null && a.occurrence != null) {
            val c = ctx.occurrenceChange(a.id, a.occurrence) { a.schedule }
            if (c != null) {
                // The copy is not in the group yet, so the drop always writes its key.
                val writes = headerDropKeys(group, NEW_COPY, a.after)?.toMutableMap() ?: return null
                val key = writes.remove(NEW_COPY).orEmpty()
                val d = ctx.detachStep(c.t, a.occurrence, c.next, key) ?: return null
                return CommandResult.Data(d.mutations + headerKeyUpdates(ctx, writes), info = Detached(d.holder))
            }
        } else if (a.schedule != null) {
            val moved = ctx.scheduleChange(a.id, a.schedule, a.session)
            // As the web: no default reminders on this path (`setSchedule` without the user's defaults).
            val m = moved?.let { setSchedule(it, a.schedule) }
            if (moved != null && m != null) {
                val writes = headerDropKeys(group, moved.id, a.after)?.toMutableMap()
                val key = writes?.remove(moved.id)
                val first = if (key == null) m else m.withHeaderKey(key)
                return CommandResult.Data(
                    listOf(first) + leavingBacklog(ctx.reader, moved, a.schedule) +
                        headerKeyUpdates(ctx, writes.orEmpty())
                )
            }
        }
        val writes = headerDropKeys(group, t.id, a.after)
        return if (writes == null || group.none { it.task == t.id }) null else stepOf(headerKeyUpdates(ctx, writes))
    }

    /** The header order (ADR 0021): one undo step, no coalescing; a detached occurrence's copy takes the place. */
    val headerMove = Command<TaskHeaderMove>(
        id = "task.headerMove",
        title = "Move in all-day row",
        available = { ctx, a -> headerMoveStep(ctx, a) != null }
    ) { ctx, a -> headerMoveStep(ctx, a) }

    /**
     * `task.unscheduleTo`'s step (calendar-to-sidebar spec): the schedule cleared (its reminders with it, M5c) and the
     * panel's target applied to the task as it was; a target that changes nothing leaves the clearing alone. Null for
     * a trashed, missing, unscheduled or repeating task (owner: unscheduling a series would delete its rule) and for a
     * refused target.
     */
    private fun unscheduleStep(ctx: CommandContext, a: TaskUnscheduleTo): List<Mutation>? {
        val t = ctx.liveTask(a.id)
        if (t == null || t.rrule.isNotEmpty()) return null
        val clear = setSchedule(t, Schedule.None) ?: return null
        val place: List<Mutation> = when (val to = a.to) {
            is TaskDropTo.Move -> {
                if (to.index < 0 || !canNest(ctx.reader, a.id, to.parentId, to.listId)) return null
                TaskPlaceCommands.moveStep(ctx, t, to.listId, to.parentId, to.index)
            }

            is TaskDropTo.Priority -> {
                if (!Priority.isValid(to.priority)) return null
                if (t.priority == to.priority) emptyList() else listOf(setPriority(t, to.priority))
            }

            is TaskDropTo.Retag -> retagMutations(ctx.reader, a.id, to.from, to.to, ctx.uuidv5) ?: return null
        }
        return listOf(clear) + place
    }

    /** "Remove date and move": one undo step that restores the date, its reminders and the place. */
    val unscheduleTo = Command<TaskUnscheduleTo>(
        id = "task.unscheduleTo",
        title = "Remove date and move",
        available = { ctx, a -> unscheduleStep(ctx, a) != null }
    ) { ctx, a -> stepOf(unscheduleStep(ctx, a)) }

    /** M5c A27: the live, scheduled task's reminders (canonical, of the schedule's kind, changed); never a note. */
    private fun remindersChange(ctx: CommandContext, a: TaskReminders): Mutation? =
        ctx.liveTask(a.id)?.takeIf { !it.isNote && it.isScheduled }?.let { setReminders(it, a.reminders) }

    /** The changes of one date-panel session coalesce into one undo step; reminders are the series' field (A26). */
    val setReminders = Command<TaskReminders>("task.setReminders", "Set reminders") { ctx, a ->
        remindersChange(ctx, a)?.let { m ->
            val key = a.session?.takeIf { it.isNotEmpty() }?.let { "remind:${a.id}:$it" }
            CommandResult.Data(listOf(m), coalesce = key)
        }
    }
}
