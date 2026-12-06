// What the web's commands tell the UI through `ctx.ui` (notify, select, completed, ask, confirm, pickList), as values:
// a data step's `info` or an effect's `value`. The UI localises the texts; the web's wording is in each comment.
package com.todopia.appmands

import com.todopia.model.settings.CompletionSoundChoice
import com.todopia.model.trash.TrashKind
import com.todopia.model.trash.TrashRoot
import todopia.sync.v1.TaskStatus

/** `task.create`: the task it made (the editor or the draft focuses it). */
data class TaskCreated(val id: String)

/**
 * `task.toggleDone` / `task.toggleWontDo` closing a task: [celebrate] the ids a completion moment celebrates (empty
 * for won't do, which never celebrates; the closed copy of an occurrence with its series); [notice] for an occurrence
 * (the web shows it with Undo); [select] the closed copy a selection on that occurrence moves to (A21).
 */
data class Closed(
    val status: TaskStatus,
    val celebrate: List<String>,
    val notice: OccurrenceNotice?,
    val select: String?
)

/** What closing an occurrence says ("Completed · next Mon 23 Nov", "Completed", "Completed · the series ended"). */
sealed interface OccurrenceNotice {
    /** The series goes on: its next occurrence's day (epoch day on the device's clock). */
    data class Next(val day: Int) : OccurrenceNotice

    /** A virtual occurrence closed by a copy; no next is known. */
    data object CopyClosed : OccurrenceNotice

    /** The last occurrence closed the task itself. */
    data object SeriesEnded : OccurrenceNotice
}

/** A delete's notice (with Undo) and, when the series stays, the item a selection on the removed occurrence moves to (C9). */
data class Deleted(val notice: DeleteNotice, val select: Subject? = null)

sealed interface DeleteNotice {
    /** "Task deleted". */
    data object TaskDeleted : DeleteNotice

    /** "Occurrence deleted". */
    data object OccurrenceDeleted : DeleteNotice

    /** "Repeat ends before Mon 23 Nov": the day (epoch day on the device's clock) of the first occurrence gone. */
    data class RepeatEnds(val beforeDay: Int) : DeleteNotice
}

/** Effect of `task.delete` on a repeating task: ask which occurrences (A18), then run `task.deleteRepeat`. */
data class AskDeleteScope(val subject: Subject, val title: String)

/** `task.toggleBacklog`: "Moved to backlog" / "Moved out of backlog" (the rows leave the view). */
data class BacklogMoved(val into: Boolean)

/** `task.schedulePreset` clear ("Remove date"): the task left the calendar ("Date removed", with Undo). */
data object DateRemoved

/** An occurrence detached (A14, A15): [holder] holds it now (the copy, or the series at its last occurrence). */
data class Detached(val holder: String)

/** `task.skipOccurrence`: "Skipped · next Mon 23 Nov" ([nextDay] on the device's clock) and where a selection goes. */
data class Skipped(val nextDay: Int?, val select: Subject)

/** Effect of `task.pickList`: pick a list, then run `task.move` to its top level at [TaskMove.END]. */
data class PickList(val id: String)

/** Effect of `list.delete` on a list that holds something: confirm, then run `list.trash`. */
data class ConfirmListDelete(val id: String, val lists: Int, val tasks: Int)

/** "List deleted" (with Undo). */
data object ListDeleted

/** Effect of `tag.delete` on a tag tasks carry: confirm, then run `tag.trash`. */
data class ConfirmTagDelete(val id: String, val tasks: Int)

/** "Tag deleted" (with Undo). */
data object TagDeleted

/** "List / Task / Tag restored" (with Undo). */
data class Restored(val kind: TrashKind)

/** Effect of `trash.purge`: confirm ([nested]: "and what was deleted from it before"), then run `trash.purgeNow`. */
data class ConfirmPurge(val root: TrashRoot, val nested: Boolean)

/** Effect of `trash.empty`: confirm, then run `trash.emptyNow`. */
data class ConfirmEmpty(val entries: Int)

/** `settings.completionSound`: play the chosen sound (even the current one). */
data class PreviewSound(val sound: CompletionSoundChoice)

/** `settings.defaultReminders` with reminders, not quiet: "Default reminder set" with a "Turn on notifications" action. */
data object DefaultReminderSet

/** `settings.showMotto` hiding it outside Settings: "Motto hidden. Show it again in Settings." (with Undo). */
data object MottoHidden
