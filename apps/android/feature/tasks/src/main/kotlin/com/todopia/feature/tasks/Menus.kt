// The menus of the Tasks screen: a task row's, a list row's and the panel's (web widgets/TaskRow.svelte `taskMenuEntries`,
// ListRow.svelte `entries`, features/sidebar/Sidebar.svelte's panel menu). Each entry is one callback of [TasksActions].
package com.todopia.feature.tasks

import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import com.todopia.appponents.listHue
import com.todopia.model.list.Hue
import com.todopia.model.list.canMoveList
import com.todopia.model.list.customList
import com.todopia.model.list.hueOf
import com.todopia.model.list.trashCounts
import com.todopia.model.sidebar.GroupBy
import com.todopia.model.sidebar.ListRow as ListRowData
import com.todopia.model.sidebar.TaskRow as TaskRowData
import com.todopia.model.sidebar.listTreeOrder
import com.todopia.model.store.PlannerReader
import com.todopia.model.task.canNest
import com.todopia.ui.Menu
import com.todopia.ui.MenuDivider
import com.todopia.ui.MenuHeader
import com.todopia.ui.MenuItem
import com.todopia.ui.icons.DopeIcons
import com.todopia.ui.theme.Dope
import com.todopia.ui.theme.ListHue
import todopia.sync.v1.Task
import todopia.sync.v1.TaskStatus

private val PRIORITIES = intArrayOf(3, 2, 1, 0)

/** The priority menu entries' names: High, Medium, Low and None. */
private fun priorityLabel(priority: Int): Int = when (priority) {
    3 -> R.string.group_priority_high
    2 -> R.string.group_priority_medium
    1 -> R.string.group_priority_low
    else -> R.string.group_priority_none
}

@Composable
internal fun TaskMenu(row: TaskRowData, task: Task, reader: PlannerReader, host: TasksHost) {
    val actions = host.actions
    val note = task.status == TaskStatus.TASK_STATUS_NOTE
    val wontDo = task.status == TaskStatus.TASK_STATUS_WONT_DO
    val done = task.status == TaskStatus.TASK_STATUS_DONE
    val repeats = task.rrule.isNotEmpty()
    fun act(block: () -> Unit): () -> Unit = {
        host.closeMenus()
        block()
    }
    Menu(expanded = true, onDismissRequest = host::closeMenus) {
        if (host.movePicker) {
            MoveTaskTo(task, reader, host)
            return@Menu
        }
        MenuItem(stringResource(R.string.menu_rename), act { host.rename(row.key) }, icon = DopeIcons.Edit2)
        if (!wontDo && !note) {
            MenuItem(
                stringResource(if (done) R.string.menu_reopen else R.string.menu_complete),
                act { host.toggleDone(task, repeats) },
                icon = DopeIcons.Check
            )
        }
        if (!note) {
            MenuItem(
                stringResource(if (wontDo) R.string.menu_reopen else R.string.menu_wont_do),
                act { host.toggleWontDo(task) },
                icon = DopeIcons.X
            )
            MenuItem(
                stringResource(R.string.menu_schedule),
                act {
                    actions.scheduleTask(task.id)
                },
                icon = DopeIcons.Calendar
            )
        }
        MenuItem(stringResource(R.string.menu_move_to), host::openMovePicker, icon = DopeIcons.List)
        MenuItem(stringResource(R.string.menu_to_backlog), act { actions.toBacklog(task.id) }, icon = DopeIcons.Archive)
        if (note) {
            MenuItem(stringResource(R.string.menu_to_task), act { actions.toTask(task.id) }, icon = DopeIcons.Check)
        } else {
            MenuItem(stringResource(R.string.menu_to_note), act { actions.toNote(task.id) }, icon = DopeIcons.Edit2)
        }
        MenuItem(
            stringResource(R.string.menu_delete),
            act { actions.delete(task.id) },
            icon = DopeIcons.Trash2,
            destructive = true
        )
        if (!note) {
            MenuDivider()
            MenuHeader(stringResource(R.string.menu_priority))
            for (p in PRIORITIES) {
                MenuItem(
                    stringResource(priorityLabel(p)),
                    act { actions.setPriority(task.id, p) },
                    hint = if (task.priority == p) stringResource(R.string.menu_selected) else null
                )
            }
        }
    }
}

/** The "Move to" step of a task's menu: every list, as the tree shows them; the task lands at the end of its top level. */
@Composable
private fun ColumnScope.MoveTaskTo(task: Task, reader: PlannerReader, host: TasksHost) {
    MenuHeader(stringResource(R.string.menu_move_to_header))
    for (id in listTreeOrder(reader)) {
        val list = reader.lists[id] ?: continue
        if (list.deleted_at != null || !canNest(reader, task.id, null, id)) continue
        val untitled = stringResource(R.string.group_untitled_list)
        MenuItem(
            list.name.ifBlank { untitled },
            {
                host.closeMenus()
                host.actions.move(task.id, id, null, END_INDEX)
            },
            Modifier.padding(start = (12 * (depthOf(reader, id) - 1).coerceAtLeast(0)).dp),
            dot = Dope.colors.hue(hueOf(list.color).theme()).ink,
            hint = if (list.id == task.list_id &&
                task.parent_task_id.isEmpty()
            ) {
                stringResource(R.string.menu_selected)
            } else {
                null
            }
        )
    }
}

private fun depthOf(reader: PlannerReader, id: String): Int = com.todopia.model.list.listDepth(reader, id)

private fun Hue.theme(): ListHue = ListHue.fromKey(id)

@Composable
internal fun ListMenu(row: ListRowData, reader: PlannerReader, host: TasksHost) {
    val actions = host.actions
    val list = reader.lists[row.id]
    val custom = customList(reader, row.id) != null
    fun act(block: () -> Unit): () -> Unit = {
        host.closeMenus()
        block()
    }
    Menu(expanded = true, onDismissRequest = host::closeMenus) {
        if (host.movePicker) {
            MoveListTo(row.id, reader, host)
            return@Menu
        }
        if (custom) {
            MenuItem(
                stringResource(R.string.menu_new_sublist),
                act {
                    host.openListDraft(row.id)
                },
                icon = DopeIcons.Plus
            )
            MenuItem(stringResource(R.string.menu_rename), act { host.rename(row.id) }, icon = DopeIcons.Edit2)
            MenuItem(stringResource(R.string.menu_move_to), host::openMovePicker, icon = DopeIcons.List)
            CoverItems(row.id, list?.cover != null, host)
            MenuItem(
                stringResource(R.string.menu_delete),
                act {
                    val counts = trashCounts(reader, row.id)
                    if (counts.lists + counts.tasks == 0) {
                        actions.deleteList(row.id)
                    } else {
                        host.pendingDelete = PendingListDelete(row.id, list?.name.orEmpty(), counts)
                    }
                },
                icon = DopeIcons.Trash2,
                destructive = true
            )
            MenuDivider()
        } else {
            // The Inbox may have a cover, like its colour (list covers spec §4.2).
            CoverItems(row.id, list?.cover != null, host)
            MenuDivider()
        }
        MenuHeader(stringResource(R.string.menu_colour))
        for (hue in Hue.entries) {
            MenuItem(
                stringResource(hueName(hue)),
                act { actions.setListColor(row.id, hue) },
                dot = Dope.colors.hue(hue.theme()).ink,
                hint = if (hueOf(list?.color.orEmpty()) == hue) stringResource(R.string.menu_selected) else null
            )
        }
    }
}

/** A list's "Set cover…" / "Change cover…" (the picker) and, while it has one, "Remove cover". */
@Composable
private fun CoverItems(listId: String, hasCover: Boolean, host: TasksHost) {
    MenuItem(stringResource(if (hasCover) R.string.menu_change_cover else R.string.menu_set_cover), {
        host.closeMenus()
        if (host.editOrSayPaused()) host.actions.pickListCover(listId)
    })
    if (hasCover) {
        MenuItem(stringResource(R.string.menu_remove_cover), {
            host.closeMenus()
            host.actions.removeListCover(listId)
        })
    }
}

/** The "Move to" step of a list's menu: the top level and every list it may be nested under. */
@Composable
private fun ColumnScope.MoveListTo(id: String, reader: PlannerReader, host: TasksHost) {
    MenuHeader(stringResource(R.string.menu_move_to_header))
    val current = reader.lists[id]?.parent_id?.ifEmpty { null }
    if (canMoveList(reader, id, null)) {
        MenuItem(
            stringResource(R.string.menu_top_level),
            {
                host.closeMenus()
                host.actions.moveList(id, null, END_INDEX)
            },
            hint = if (current == null) stringResource(R.string.menu_selected) else null
        )
    }
    for (target in listTreeOrder(reader)) {
        val list = reader.lists[target] ?: continue
        if (list.deleted_at != null || target == id || !canMoveList(reader, id, target)) continue
        val untitled = stringResource(R.string.group_untitled_list)
        MenuItem(
            list.name.ifBlank { untitled },
            {
                host.closeMenus()
                host.actions.moveList(id, target, END_INDEX)
            },
            Modifier.padding(start = (12 * (depthOf(reader, target) - 1).coerceAtLeast(0)).dp),
            dot = Dope.colors.hue(hueOf(list.color).theme()).ink,
            hint = if (current == target) stringResource(R.string.menu_selected) else null
        )
    }
}

private fun hueName(hue: Hue): Int = when (hue) {
    Hue.BLUE -> R.string.hue_blue
    Hue.GREEN -> R.string.hue_green
    Hue.RED -> R.string.hue_red
    Hue.ORANGE -> R.string.hue_orange
    Hue.PURPLE -> R.string.hue_purple
    Hue.PINK -> R.string.hue_pink
    Hue.AMBER -> R.string.hue_amber
    Hue.NEUTRAL -> R.string.hue_neutral
}

/** The panel's "⋯": Settings, grouping, the filters, a new list and the other screens. */
@Composable
internal fun PanelMenu(host: TasksHost, hideCompleted: Boolean, hideNotes: Boolean, hideCompletedSubtasks: Boolean) {
    val actions = host.actions
    val view = host.view
    fun act(block: () -> Unit): () -> Unit = {
        host.closeMenus()
        block()
    }
    Menu(expanded = true, onDismissRequest = host::closeMenus) {
        // First, so it shows without scrolling the menu (android settings 2026-12-02; the wide layout's only way in).
        MenuItem(stringResource(R.string.panel_settings), act { actions.openSettings() }, icon = DopeIcons.Settings)
        MenuDivider()
        MenuHeader(stringResource(R.string.panel_group_by))
        for ((by, label) in GROUPINGS) {
            MenuItem(
                stringResource(label),
                act { host.changeView(view.copy(groupBy = by)) },
                hint = if (view.groupBy == by) stringResource(R.string.menu_selected) else null
            )
        }
        MenuDivider()
        MenuItem(
            stringResource(if (view.hideScheduled) R.string.panel_show_scheduled else R.string.panel_hide_scheduled),
            act { host.changeView(view.copy(hideScheduled = !view.hideScheduled)) }
        )
        MenuItem(
            stringResource(if (hideCompleted) R.string.panel_show_completed else R.string.panel_hide_completed),
            act { actions.setHideCompleted(!hideCompleted) }
        )
        MenuItem(
            stringResource(
                if (hideCompletedSubtasks) {
                    R.string.panel_show_completed_subtasks
                } else {
                    R.string.panel_hide_completed_subtasks
                }
            ),
            act { actions.setHideCompletedSubtasks(!hideCompletedSubtasks) }
        )
        MenuItem(
            stringResource(if (hideNotes) R.string.panel_show_notes else R.string.panel_hide_notes),
            act { actions.setHideNotes(!hideNotes) }
        )
        MenuDivider()
        MenuItem(stringResource(R.string.panel_new_list), act { host.openListDraft(null) }, icon = DopeIcons.Plus)
        MenuItem(stringResource(R.string.panel_backlog), act { actions.openBacklog() }, icon = DopeIcons.Archive)
        MenuItem(stringResource(R.string.panel_trash), act { actions.openTrash() }, icon = DopeIcons.Trash2)
    }
}

private val GROUPINGS = listOf(
    GroupBy.LIST to R.string.panel_group_list,
    GroupBy.PRIORITY to R.string.panel_group_priority,
    GroupBy.TAG to R.string.panel_group_tag
)
