// The reads the command definitions share. Port of the helpers at the top of web/src/lib/commands/defs/task.ts
// (liveTask, liveSubject, seriesDay, deviceToday, shown, placeable, creates, seriesItem, chip's day) and of `row`
// (defs/settings.ts).
package com.todopia.appmands

import com.todopia.core.epochDayOfIso
import com.todopia.core.toIso
import com.todopia.model.repeat.Series
import com.todopia.model.repeat.isOccurrence
import com.todopia.model.repeat.seriesToday
import com.todopia.model.sidebar.shownOpen
import com.todopia.model.sidebar.underNote
import com.todopia.model.task.isClosed
import todopia.sync.v1.Mutation
import todopia.sync.v1.Op
import todopia.sync.v1.RepeatMode
import todopia.sync.v1.Task
import todopia.sync.v1.UserSettings

/** The live (not trashed) task, if any. */
internal fun CommandContext.liveTask(id: String): Task? = reader.tasks[id]?.takeIf { it.deleted_at == null }

/** The live task when [occurrence], if given, is one of its occurrences now (a stale one is unavailable, A12). */
internal fun CommandContext.liveSubject(id: String, occurrence: String?): Task? =
    liveTask(id)?.takeIf { occurrence == null || isOccurrence(it, occurrence) }

/** A series' "today" for its steps (A9): the device's date for an all-day series, the date in `tz` for a timed one. */
internal fun CommandContext.seriesDay(t: Task): Int = seriesToday(t, now, zone)

/** The device's date, `YYYY-MM-DD` (A8: a repeat on an undated task dates it today). */
internal fun CommandContext.deviceToday(): String = today.toIso()

/** An occurrence date already checked by `isOccurrence`. */
internal fun epochDayOf(iso: String): Int = checkNotNull(epochDayOfIso(iso)) { "not a date: $iso" }

/** The day the occurrence of series [t] on [day] shows on the device's clock (a timed one's start there): a notice's chip. */
internal fun CommandContext.chipDay(t: Task, day: Int): Int = Series.of(t)?.occurrenceDayIn(day, zone) ?: day

/** `model/sidebar` `shownOpen` under the view's "hide scheduled" and the synced "hide notes". */
internal fun CommandContext.shown(except: String? = null): (Task) -> Boolean =
    shownOpen(reader, env.hideScheduled, except, prefs.hideNotes)

/**
 * The siblings a position counts under [parentId] (null = a list's top level): the [shown] open ones and, under a
 * parent, the closed subtasks the Tasks screen shows (the synced "hide completed subtasks" off, owner 2026-11-24), so
 * an index is a place among the rows the user sees (the drop model counts the same rows). A closed subtask has a row
 * whenever its parent has one ("hide scheduled" never hides a closed task), so only "hide notes" leaves one out.
 */
internal fun CommandContext.placeable(parentId: String?, except: String? = null): (Task) -> Boolean {
    val open = shown(except)
    if (parentId == null || prefs.hideCompletedSubtasks) return open
    val hideNotes = prefs.hideNotes
    return { t -> open(t) || (t.isClosed && !(hideNotes && underNote(reader, t))) }
}

/** Whether the step creates the task [id] (a copy: the last occurrence has none, A14 / A16). */
internal fun creates(mutations: List<Mutation>, id: String): Boolean =
    mutations.any { it.op == Op.OP_CREATE && it.id == id }

/**
 * C9: where a selection on a removed occurrence goes — the series' current card after the step, with its occurrence
 * in due mode; completion-mode cards carry none, and a series with no current occurrence left is the task.
 */
internal fun seriesItem(t: Task, current: String?): Subject =
    if (current != null && t.repeat_mode != RepeatMode.REPEAT_MODE_COMPLETION) Subject(t.id, current) else Subject(t.id)

/** The signed-in user's settings row, if it has arrived. */
internal val CommandContext.row: UserSettings? get() = reader.settings

/** A data step of [m] alone, or null when the builder had nothing to do. */
internal fun stepOf(m: Mutation?, undo: Boolean = true, info: Any? = null): CommandResult? =
    m?.let { CommandResult.Data(listOf(it), undo = undo, info = info) }

/** A data step of [ms], or null when there is none. */
internal fun stepOf(ms: List<Mutation>?, info: Any? = null, coalesce: String? = null): CommandResult? =
    if (ms.isNullOrEmpty()) null else CommandResult.Data(ms, coalesce = coalesce, info = info)
