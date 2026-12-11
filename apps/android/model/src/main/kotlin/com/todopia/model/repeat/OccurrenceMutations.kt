// Port of the mutation-building half of web/src/lib/model/repeat.ts (copyOf, exdate, reopenClosed, and the closeOccurrence,
// skipOccurrence, detachOccurrence, endBefore, setRepeat builders) and of deleteSeries (web/src/lib/commands/defs/task.ts).
// The value results of `Occurrences.kt` (what an operation does) become masked patches here: the order of a step's
// mutations is the web's, so the optimistic view and the undo of one step match.
package com.todopia.model.repeat

import com.todopia.model.mutation.updateTask
import com.todopia.model.reminders.NO_DEFAULTS
import com.todopia.model.reminders.ReminderDefaults
import com.todopia.model.reminders.toPb
import com.todopia.model.schedule.Schedule
import com.todopia.model.schedule.noRepeat
import com.todopia.model.schedule.schedule
import com.todopia.model.store.PlannerReader
import com.todopia.model.subtasks.closeTree
import com.todopia.model.tag.liveTagsOf
import com.todopia.model.task.NewTask
import com.todopia.model.task.createTask
import com.todopia.model.task.endSortKey
import com.todopia.model.task.isClosed
import com.todopia.model.task.setDone
import com.todopia.model.task.trashTask
import com.todopia.model.tasktag.UuidV5
import com.todopia.model.tasktag.addTag
import todopia.sync.v1.Mutation
import todopia.sync.v1.RepeatMode as PbRepeatMode
import todopia.sync.v1.Task
import todopia.sync.v1.TaskStatus

/** A step's mutations and [next], the series' next occurrence (epoch day; null when it ends, or when none follows a virtual one). */
class OccurrenceStep(val mutations: List<Mutation>, val next: Int?)

private val RepeatMode.pb: PbRepeatMode
    get() = if (this == RepeatMode.COMPLETION) PbRepeatMode.REPEAT_MODE_COMPLETION else PbRepeatMode.REPEAT_MODE_DUE

/**
 * The one UPDATE of the series that [u] describes. Mask paths in the order the web writes them: the six schedule
 * fields, `status`, the cleared repeat (`rrule`, `repeat_mode`, `exdates`), `reminders`, `rrule` and `repeat_mode`
 * together (so field-level LWW keeps a rule with its mode across devices), `exdates`, `header_sort_key`.
 */
fun seriesUpdateMutation(t: Task, u: SeriesUpdate): Mutation = updateTask(t) {
    u.schedule?.let { schedule(it) }
    u.status?.let { s -> set("status") { copy(status = s) } }
    if (u.clearRepeat) noRepeat()
    u.reminders?.let { list -> set("reminders") { copy(reminders = toPb(list)) } }
    u.rule?.let { w -> set("rrule", "repeat_mode") { copy(rrule = w.rrule, repeat_mode = w.mode.pb) } }
    u.exdates?.let { x -> set("exdates") { copy(exdates = x) } }
    u.headerSortKey?.let { k -> set("header_sort_key") { copy(header_sort_key = k) } }
}

/**
 * A copy of the occurrence: a new task beside the series — at the end of its list, or for a repeating subtask at the
 * end of its parent's subtasks (ADR 0068) — with its fields (cover included) and live tags, no subtasks, no rule. A
 * closed copy has no reminders (a closed task never fires); a detached copy keeps the series' reminders, converted when
 * its schedule is of the other kind.
 */
private fun copyMutations(r: PlannerReader, t: Task, id: String, c: OccurrenceCopy, uuidv5: UuidV5): List<Mutation> {
    val parent = t.parent_task_id
    val siblings = if (parent.isEmpty()) r.tasksIn(t.list_id) else r.childrenOf(parent)
    val create = createTask(
        NewTask(
            id = id,
            listId = t.list_id,
            parentTaskId = parent,
            title = t.title,
            descriptionMd = t.description_md,
            priority = t.priority,
            cover = t.cover,
            sortKey = endSortKey(siblings.map { it.sort_key }),
            schedule = c.schedule,
            headerSortKey = c.headerSortKey,
            status = c.status,
            reminders = c.reminders
        )
    ) { id }
    return listOf(create) + liveTagsOf(r, t.id).map { addTag(id, it.id, uuidv5) }
}

/** One reopen per closed (done or won't do) live descendant, parents first; a trashed subtree is skipped (the occurrence's checklist starts again). */
private fun reopenClosed(r: PlannerReader, t: Task): List<Mutation> {
    val out = ArrayList<Mutation>()
    val seen = hashSetOf(t.id)
    fun walk(id: String) {
        for (c in r.childrenOf(id)) {
            if (c.deleted_at != null || !seen.add(c.id)) continue
            if (c.isClosed) out.add(setDone(c, false))
            walk(c.id)
        }
    }
    walk(t.id)
    return out
}

/**
 * Close the occurrence [date] (the current one when null) as [status] (DONE or WONT_DO); [copyId] is the client-made id
 * of the closed copy and [today] the closing day (epoch day). The current one: the closed copy with its tag links, the
 * series' advance and its closed subtasks reopened; at the last occurrence the task's own closing (`closeTree`); a
 * virtual one: the closed copy and its exdate. Null when [date] is not an occurrence or [t] is no series.
 */
fun closeOccurrenceMutations(
    r: PlannerReader,
    t: Task,
    status: TaskStatus,
    today: Int,
    copyId: String,
    uuidv5: UuidV5,
    date: String? = null
): OccurrenceStep? {
    val o = closeOccurrence(t, status, today, date) ?: return null
    return OccurrenceStep(outcomeMutations(r, t, o, copyId, uuidv5), o.next)
}

/** Skip the occurrence (an exdate, or the advance of the current one and its subtasks' reopen). Null at the last occurrence or for a stale date. */
fun skipOccurrenceMutations(r: PlannerReader, t: Task, today: Int, date: String? = null): OccurrenceStep? {
    val o = skipOccurrence(t, today, date) ?: return null
    return OccurrenceStep(outcomeMutations(r, t, o, "", { _, _ -> error("a skip makes no link") }), o.next)
}

private fun outcomeMutations(
    r: PlannerReader,
    t: Task,
    o: OccurrenceOutcome,
    copyId: String,
    uuidv5: UuidV5
): List<Mutation> {
    val out = ArrayList<Mutation>()
    o.copy?.let { out.addAll(copyMutations(r, t, copyId, it, uuidv5)) }
    o.update?.let { out.add(seriesUpdateMutation(t, it)) }
    o.closeSeriesAs?.let { out.addAll(closeTree(r, t, it)) }
    if (o.reopensClosedSubtasks) out.addAll(reopenClosed(r, t))
    return out
}

/**
 * Detach the occurrence [date] into a to-do copy [copyId] with [schedule] (default: the occurrence's own), plus its
 * exdate (virtual) or the series' advance (current); the last occurrence takes the change itself and drops its repeat
 * (one UPDATE). The copy keeps the series' reminders, converted with the user's [defaults] when [schedule] changes their
 * kind (the last occurrence's own UPDATE likewise). Null when [date] is not an occurrence or the schedule is none (the
 * caller checks `validSchedule`). [headerSortKey]: the holder's header key (a drop at a place in the header), written on
 * the copy or on the last occurrence's UPDATE. The holder of the occurrence afterwards is the copy when one of the
 * mutations creates [copyId], else [t] itself.
 */
fun detachOccurrenceMutations(
    r: PlannerReader,
    t: Task,
    today: Int,
    copyId: String,
    uuidv5: UuidV5,
    date: String? = null,
    schedule: Schedule? = null,
    defaults: ReminderDefaults = NO_DEFAULTS,
    headerSortKey: String = ""
): List<Mutation>? {
    val o = detachOccurrence(t, today, date, schedule, defaults, headerSortKey) ?: return null
    return outcomeMutations(r, t, o, copyId, uuidv5)
}

/** "All future" at a virtual occurrence: the rule ends the day before [date]. Null at the current occurrence or a date that is not one. */
fun endBeforeMutation(t: Task, date: String): Mutation? = endBefore(t, date)?.let { seriesUpdateMutation(t, it) }

/**
 * Set (or with [rrule] "" clear) the repeat; see [setRepeat] for what it writes and when it refuses. Null when
 * unchanged or invalid.
 */
fun setRepeatMutation(
    t: Task,
    rrule: String,
    mode: RepeatMode,
    today: String,
    defaults: ReminderDefaults = NO_DEFAULTS
): Mutation? = setRepeat(t, rrule, mode, today, defaults)?.let { seriesUpdateMutation(t, it) }

/** Which occurrences a delete of a repeating task takes (the delete question's answers). */
enum class DeleteScope { THIS, FUTURE, UNFINISHED }

/** A delete's mutations; [seriesStays] when the series survives (a selection on a removed occurrence then moves to its current card). */
class DeleteStep(val mutations: List<Mutation>, val seriesStays: Boolean)

/**
 * `task.deleteRepeat` for one occurrence [date] of the series [t] (one series' step; a set of occurrences of one series
 * composes these on a projection, latest first). THIS: the occurrence skipped (an exdate, or the advance of the current
 * one), the trash at the last one; FUTURE: the rule ends the day before [date], or the trash when that is the current
 * occurrence (with several occurrences pass the earliest); UNFINISHED: the trash (the subtree goes with it). Null when
 * nothing would change.
 */
fun deleteOccurrenceMutations(r: PlannerReader, t: Task, scope: DeleteScope, date: String, today: Int): DeleteStep? {
    val trash = DeleteStep(listOf(trashTask(t)), false)
    return when (scope) {
        DeleteScope.UNFINISHED -> trash

        DeleteScope.FUTURE -> if (date == currentOccurrence(t)) {
            trash
        } else {
            endBeforeMutation(t, date)?.let { DeleteStep(listOf(it), true) }
        }

        DeleteScope.THIS -> skipOccurrenceMutations(r, t, today, date)?.let { DeleteStep(it.mutations, true) } ?: trash
    }
}
