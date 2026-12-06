// The argument types of the commands (web/src/lib/commands/types.ts `CommandArgs`, single forms only: multi-selection
// is not in v1). A preference command takes its value itself (an Int, a Boolean, a choice); a command without
// arguments takes Unit.
package com.todopia.appmands

import com.todopia.model.reminders.Reminder
import com.todopia.model.reminders.ReminderKind
import com.todopia.model.repeat.DeleteScope
import com.todopia.model.repeat.RepeatMode
import com.todopia.model.schedule.Schedule
import com.todopia.model.schedule.SchedulePreset

/** A task by id: a series-level command reads an occurrence as its series. */
data class TaskRef(val id: String)

/** `task.setCover`: the task's own cover as a whole (the picker's photo, focal point 50 / 50). */
data class TaskCoverSet(val id: String, val cover: todopia.sync.v1.TaskCover)

/**
 * A task and, for a calendar item of a repeating task, the occurrence it names (`YYYY-MM-DD`, ADR 0017): without it
 * a series acts at its current occurrence; a stale one makes the command unavailable.
 */
data class Subject(val id: String, val occurrence: String? = null)

/**
 * `task.create`. [id]: a client-made UUIDv7 (the capture queue's, invariant 5), refused when the store already has
 * it. Where it goes: under [parentId] (that live task's list; [listId] ignored), else in [listId], else the Inbox.
 * [priority] and [tagId] (a live tag gets a link in the same step) are the web's priority and tag groups, generalised
 * to any list. [top] puts it before its siblings (the list row's "+"), else after every one. [backlog]: created in the
 * backlog (refused with a [schedule]); a task under a backlog parent is backlog anyway.
 */
data class TaskCreate(
    val title: String,
    val id: String? = null,
    val listId: String? = null,
    val parentId: String? = null,
    val schedule: Schedule? = null,
    val description: String = "",
    val priority: Int = 0,
    val tagId: String? = null,
    val top: Boolean = false,
    val backlog: Boolean = false
)

data class TaskRename(val id: String, val title: String)

/** [session] is the editor session's id: its saves coalesce into one undo step (`desc:<id>:<session>`). */
data class TaskDescription(val id: String, val md: String, val session: String)

/** The delete question's answer for a repeating task (A18). */
data class TaskDeleteRepeat(val id: String, val scope: DeleteScope, val occurrence: String? = null)

/**
 * `task.move`: under [parentId] (null = the list's top level) of [listId] at [index], which counts the parent's (or the
 * list's) open tasks the sidebar shows without this one (M2c R1); [END] or anything past them is the end.
 */
data class TaskMove(val id: String, val listId: String, val parentId: String?, val index: Int) {
    companion object {
        const val END = Int.MAX_VALUE
    }
}

/** Make subtask; [inSidebar]: the task is selected in the sidebar, so it nests under the previous sibling shown there. */
data class TaskIndent(val id: String, val inSidebar: Boolean = false)

/** 0 none, 1 low, 2 medium, 3 high. */
data class TaskPriority(val id: String, val priority: Int)

/**
 * The date panel's or a gesture's schedule. [session] is the panel session's id (`sched:<id>:<session>` coalesces its
 * changes); with [occurrence] (a calendar gesture) that occurrence detaches to [schedule], its own step.
 */
data class TaskSchedule(val id: String, val schedule: Schedule, val session: String, val occurrence: String? = null)

/** The quick buttons; with [occurrence] it detaches there ("clear" is unavailable). */
data class TaskPreset(val id: String, val preset: SchedulePreset, val occurrence: String? = null)

/**
 * The header order (ADR 0021): the task stands directly below the bar of task [after] (null: the top) in the start
 * group of epoch day [day]; with [schedule] (a drag to another day) the schedule changes in the same step, with
 * [occurrence] it detaches there and the copy takes the place.
 */
data class TaskHeaderMove(
    val id: String,
    val day: Int,
    val after: String?,
    val session: String,
    val schedule: Schedule? = null,
    val occurrence: String? = null
)

/** [rrule] "" clears; [mode] null keeps the task's own; [session] coalesces as `repeat:<id>:<session>`. */
data class TaskRepeat(val id: String, val rrule: String, val mode: RepeatMode? = null, val session: String? = null)

/** The whole list (canonical order is applied); [session] coalesces as `remind:<id>:<session>`. */
data class TaskReminders(val id: String, val reminders: List<Reminder>, val session: String? = null)

/** `task.addTag`: a known tag, or a name (a live tag of that name in any case is reused, else it is created). */
sealed interface TaskAddTag {
    val id: String

    data class ById(override val id: String, val tagId: String) : TaskAddTag

    data class ByName(override val id: String, val name: String) : TaskAddTag
}

data class TaskTagRef(val id: String, val tagId: String)

/** Where `task.unscheduleTo` puts a task dragged off the calendar: a sidebar drop's target (the web's `model/drop`). */
sealed interface TaskDropTo {
    /** `task-move`: under [parentId] (null = the top level) of [listId] at [index], as [TaskMove]'s. */
    data class Move(val listId: String, val parentId: String?, val index: Int) : TaskDropTo

    /** `task-priority`: 0 none, 1 low, 2 medium, 3 high. */
    data class Priority(val priority: Int) : TaskDropTo

    /** `task-retag`, as [TaskRetag]'s. */
    data class Retag(val from: String?, val to: String?) : TaskDropTo
}

/** `task.unscheduleTo` (calendar-to-sidebar spec): the date removed and the task put at [to], one step. */
data class TaskUnscheduleTo(val id: String, val to: TaskDropTo)

/** A Tag-mode drop: remove [from] (null = none), add [to]; [to] null removes every tag the task shows. */
data class TaskRetag(val id: String, val from: String?, val to: String?)

data class ListCreate(val name: String, val parentId: String? = null)

data class ListRename(val id: String, val name: String)

data class ListColor(val id: String, val color: com.todopia.model.list.Hue)

/** [index] counts the new parent's live lists without the Inbox and the moved list (R3). */
data class ListMove(val id: String, val parentId: String?, val index: Int)

data class ListRef(val id: String)

/** `list.setCover`: the list's cover as a whole; a `NONE` cover is refused (a list has a cover or none). */
data class ListCoverSet(val id: String, val cover: todopia.sync.v1.TaskCover)

data class TagRename(val id: String, val name: String)

data class TagColor(val id: String, val color: com.todopia.model.list.Hue)

data class TagRef(val id: String)

/** One kind's default reminders (M5c A4); [quiet]: the settings screen prompts for notifications itself. */
data class DefaultReminders(val kind: ReminderKind, val reminders: List<Reminder>, val quiet: Boolean = false)

/** `calendar.nightHours`: the night's range in minutes of the day ([com.todopia.model.view.validNight]). */
data class NightHours(val start: Int, val end: Int)
