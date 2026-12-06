// Port of the row types of web/src/lib/model/sidebar.ts
package com.todopia.model.sidebar

/** The hues of a list's colour (web `model/list.ts` `HUES`); `""` and unknown values read as [NEUTRAL]. */
enum class Hue(val stored: String) {
    BLUE("blue"),
    GREEN("green"),
    RED("red"),
    ORANGE("orange"),
    PURPLE("purple"),
    PINK("pink"),
    AMBER("amber"),
    NEUTRAL("neutral")
}

/** The hue a stored colour renders as. */
fun hueOf(color: String): Hue = Hue.entries.firstOrNull { it.stored == color } ?: Hue.NEUTRAL

enum class GroupBy(val stored: String) {
    LIST("list"),
    PRIORITY("priority"),
    TAG("tag")
}

/** The sidebar's panel: the lists, or the backlog (the same tree over the backlog tasks). */
enum class SidebarMode { LISTS, BACKLOG }

/** Collapse key of a priority group: `p<n>`. */
fun priorityKey(priority: Int): String = "p$priority"

/** Collapse key of a Tag-mode group: `t:<tagId>`, or `t:none` for "No tags". */
fun tagGroupKey(tagId: String?): String = if (tagId == null) "t:none" else "t:$tagId"

/** What a group row stands for: a priority (Priority mode) or a tag, null = "No tags" (Tag mode). */
sealed interface Group {
    data class ByPriority(val priority: Int) : Group

    data class ByTag(val tagId: String?) : Group
}

/** What an "+ Add task" row and a task draft stand for: a list (List mode), a priority group or a tag group. */
sealed interface AddTarget {
    data class ByList(val listId: String) : AddTarget

    data class ByPriority(val priority: Int) : AddTarget

    data class ByTag(val tagId: String?) : AddTarget
}

/** The collapse key of the group an [AddTarget] belongs to: the list id, `p<n>` or `t:<tagId>` / `t:none`. */
fun AddTarget.key(): String = when (this) {
    is AddTarget.ByList -> listId
    is AddTarget.ByPriority -> priorityKey(priority)
    is AddTarget.ByTag -> tagGroupKey(tagId)
}

/** An inline input: a new list, a new task in a group (at a list's top, or replacing its add row) or a subtask. */
sealed interface Draft {
    /** "New list" at the position the list will take under [parentId] (null = top level). */
    data class NewList(val parentId: String?) : Draft

    /** "New task" in a group, replacing its add row; [top]: right after the list's row (the list row's "+"). */
    data class NewTask(val target: AddTarget, val top: Boolean = false) : Draft

    /** "New subtask" under [parentId] (List mode, after its subtasks; none when the task has no row). */
    data class NewSubtask(val parentId: String) : Draft
}

/** A row of the sidebar's flat row list; [key] is unique among the rows of one list. */
sealed interface Row {
    val key: String
}

/**
 * A list. [openCount]: its to-dos (the badge: tasks only); [topCount]: its open top-level rows, notes included
 * (what a drop index counts).
 */
data class ListRow(
    override val key: String,
    val id: String,
    val depth: Int,
    val inbox: Boolean,
    val collapsed: Boolean,
    val openCount: Int,
    val topCount: Int,
    val hue: Hue
) : Row

data class GroupRow(override val key: String, val group: Group, val collapsed: Boolean, val openCount: Int) : Row

/**
 * A task row. [parent] is the row's section: the list id (List mode, subtasks too), `p<n>` (Priority mode) or the tag
 * group key `t:<tagId>` / `t:none` (Tag mode). [depth] is the list's depth plus the subtask level (List mode), 1 in
 * the flat modes. [hasChildren]: the task has children shown under it, whether or not it is [collapsed] (List mode
 * only). Keys: `t:<id>` (List and Priority mode), `<tag group key>:<id>` (Tag mode, where a task with two tags has
 * two rows). [note]: a note (a row, never done, in no count). [done] means closed: done or won't do, out of the open
 * rows and counts, in "Completed"; [wontDo] marks a won't-do row (with [done]).
 */
data class TaskRow(
    override val key: String,
    val id: String,
    val depth: Int,
    val parent: String,
    val done: Boolean,
    val lingering: Boolean,
    val hasChildren: Boolean,
    val collapsed: Boolean,
    val note: Boolean = false,
    val wontDo: Boolean = false
) : Row

/** "Completed (N)" of a list. */
data class DoneToggleRow(
    override val key: String,
    val listId: String,
    val depth: Int,
    val count: Int,
    val open: Boolean
) : Row

data class ListDraftRow(override val key: String, val parentId: String?, val depth: Int) : Row

/** "+ Add task" at the end of an expanded group's open tasks; [empty]: the group has no open task. */
data class AddTaskRow(override val key: String, val group: AddTarget, val depth: Int, val empty: Boolean) : Row

data class TaskDraftRow(override val key: String, val group: AddTarget, val depth: Int) : Row

data class SubtaskDraftRow(override val key: String, val parentId: String, val depth: Int) : Row

data object NewListRow : Row {
    override val key: String = "new-list"
}
