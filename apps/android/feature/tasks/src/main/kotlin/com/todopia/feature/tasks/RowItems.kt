// The rows of the Tasks screen: one composable per row kind of the model's flat row list (web features/sidebar/Sidebar.svelte).
package com.todopia.feature.tasks

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.text.input.TextFieldState
import androidx.compose.foundation.text.input.clearText
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.unit.dp
import com.todopia.appponents.ListRow
import com.todopia.appponents.R as ComponentsR
import com.todopia.appponents.RowField
import com.todopia.appponents.SubtaskProgress
import com.todopia.appponents.TaskRow
import com.todopia.appponents.TaskSwipe
import com.todopia.appponents.cover.RowCoverLook
import com.todopia.appponents.cover.coverPhoto
import com.todopia.appponents.listHue
import com.todopia.appponents.listIndent
import com.todopia.appponents.priorityTone
import com.todopia.appponents.scheduleText
import com.todopia.appponents.taskIndent
import com.todopia.model.cover.CoverSize
import com.todopia.model.cover.ownCover
import com.todopia.model.repeat.Series
import com.todopia.model.schedule.scheduleLabel
import com.todopia.model.schedule.scheduleOf
import com.todopia.model.settings.Preferences
import com.todopia.model.settings.SidebarCoversChoice
import com.todopia.model.sidebar.AddTarget
import com.todopia.model.sidebar.AddTaskRow as AddTaskRowData
import com.todopia.model.sidebar.DoneToggleRow as DoneToggleRowData
import com.todopia.model.sidebar.Group
import com.todopia.model.sidebar.GroupRow as GroupRowData
import com.todopia.model.sidebar.ListDraftRow as ListDraftRowData
import com.todopia.model.sidebar.ListRow as ListRowData
import com.todopia.model.sidebar.SubtaskDraftRow as SubtaskDraftRowData
import com.todopia.model.sidebar.TaskDraftRow as TaskDraftRowData
import com.todopia.model.sidebar.TaskRow as TaskRowData
import com.todopia.model.sidebar.inboxId
import com.todopia.model.store.PlannerReader
import com.todopia.model.task.MAX_DEPTH
import com.todopia.model.task.cleanTitle
import com.todopia.model.task.taskDepth
import com.todopia.ui.Icon
import com.todopia.ui.Text
import com.todopia.ui.TouchTarget
import com.todopia.ui.icons.DopeIcons
import com.todopia.ui.pressable
import com.todopia.ui.theme.Dope
import java.time.LocalDate
import java.util.Locale
import todopia.sync.v1.Task
import todopia.sync.v1.TaskStatus

/** The synced "Sidebar covers" look as a row draws it. */
internal fun rowCoverLook(prefs: Preferences): RowCoverLook =
    if (prefs.sidebarCovers == SidebarCoversChoice.THUMBNAIL) RowCoverLook.THUMBNAIL else RowCoverLook.PHOTO

/** A task's title as the row shows it: the Title case preference changes the display only, never the stored title. */
internal fun displayTitle(title: String, titleCase: Boolean): String {
    if (!titleCase || title.isEmpty()) return title
    val out = StringBuilder(title.length)
    var startOfWord = true
    for (c in title) {
        out.append(if (startOfWord && c.isLetter()) c.titlecaseChar() else c)
        startOfWord = c.isWhitespace()
    }
    return out.toString()
}

/** Done of the shown subtasks of [id] (notes and won't-do subtasks are no work); null without any (the web's `subtaskProgress`). */
internal fun subtaskProgress(reader: PlannerReader, id: String): SubtaskProgress? {
    var done = 0
    var total = 0
    for (c in reader.childrenOf(id)) {
        if (c.deleted_at != null) continue
        if (c.status == TaskStatus.TASK_STATUS_NOTE || c.status == TaskStatus.TASK_STATUS_WONT_DO) continue
        total++
        if (c.status == TaskStatus.TASK_STATUS_DONE) done++
    }
    return if (total == 0) null else SubtaskProgress(done, total)
}

@Composable
internal fun TaskItem(
    row: TaskRowData,
    task: Task,
    reader: PlannerReader,
    prefs: Preferences,
    today: LocalDate,
    zone: java.time.ZoneId,
    locale: Locale,
    host: TasksHost,
    drag: DragController
) {
    val repeats = remember(task) { task.rrule.isNotEmpty() && Series.of(task) != null }
    val label = remember(task, zone, today) { scheduleLabel(scheduleOf(task), zone, today) }
    val schedule = if (label == null) null else scheduleText(label, prefs.hour12, locale)
    val closed = row.done
    val completeLabel = stringResource(R.string.menu_complete)
    val scheduleLabelText = stringResource(R.string.menu_schedule)
    val swipe = remember(host, task, repeats, closed, completeLabel, scheduleLabelText) {
        TaskSwipe(
            completeLabel,
            { host.toggleDone(task, repeats) },
            scheduleLabelText,
            // An open task goes onto the calendar by a tap there; a closed one takes no date by a drop (its editor).
            if (closed) {
                { host.actions.scheduleTask(task.id) }
            } else {
                { host.actions.placeOnCalendar(task.id) }
            }
        )
    }
    val renaming = host.renaming == row.key
    val renameState = if (renaming) remember(row.key) { TextFieldState(task.title) } else null
    // Only the task's own cover: an inherited list cover is not repeated on its rows (list covers spec §1).
    val own = ownCover(task)
    val cover = remember(own) { coverPhoto(own, CoverSize.CARD) }
    TaskRow(
        title = displayTitle(task.title, prefs.titleCase),
        onClick = { host.actions.openTask(task.id) },
        onCheckedChange = { if (row.wontDo) host.toggleWontDo(task) else host.toggleDone(task, repeats) },
        modifier = Modifier.dragDecor(drag, row.key),
        depth = row.depth + 1,
        done = closed && !row.wontDo,
        wontDo = row.wontDo,
        note = row.note,
        priority = priorityTone(task.priority),
        celebrate = task.id in host.celebrating,
        expanded = if (row.hasChildren) !row.collapsed else null,
        onToggleExpanded = { host.toggleCollapsed(task.id) },
        repeats = repeats,
        attachments = task.description_md.contains(ATTACHMENT_MARK),
        subtasks = if (prefs.celebrations) subtaskProgress(reader, task.id) else null,
        schedule = schedule,
        renameState = renameState,
        onRenameDone = { finishRename(host, task, renameState, commit = true) },
        onRenameBlur = { if (host.renaming == row.key) finishRename(host, task, renameState, commit = true) },
        swipe = if (closed && row.wontDo) null else swipe,
        onAddSubtask = if (!closed && !row.note && taskDepth(reader, task.id) < MAX_DEPTH) {
            { host.openSubtaskDraft(task.id) }
        } else {
            null
        },
        onMore = { host.taskMenu = row.key },
        cover = cover,
        coverLook = rowCoverLook(prefs),
        menu = { if (host.taskMenu == row.key) TaskMenu(row, task, reader, host) }
    )
}

private const val ATTACHMENT_MARK = "](att:"

private fun finishRename(host: TasksHost, task: Task, state: TextFieldState?, commit: Boolean) {
    host.renaming = null
    val text = state?.text?.toString() ?: return
    if (commit && cleanTitle(text).isNotEmpty() && cleanTitle(text) != task.title) host.actions.rename(task.id, text)
}

@Composable
internal fun ListItem(
    row: ListRowData,
    reader: PlannerReader,
    prefs: Preferences,
    host: TasksHost,
    drag: DragController
) {
    val list = reader.lists[row.id]
    val cover = remember(list?.cover) { coverPhoto(list?.cover, CoverSize.CARD) }
    val name = list?.name?.ifBlank { null } ?: stringResource(R.string.group_untitled_list)
    val renaming = host.renaming == row.id
    val renameState = if (renaming) remember(row.id) { TextFieldState(list?.name.orEmpty()) } else null
    ListRow(
        name = name,
        count = row.openCount,
        hue = row.hue.listHue(),
        depth = row.depth,
        collapsed = row.collapsed,
        onToggle = { host.toggleCollapsed(row.id) },
        modifier = Modifier.dragDecor(drag, row.key),
        renameState = renameState,
        onRenameDone = { finishListRename(host, row.id, list?.name.orEmpty(), renameState) },
        onRenameBlur = {
            if (host.renaming ==
                row.id
            ) {
                finishListRename(host, row.id, list?.name.orEmpty(), renameState)
            }
        },
        onAddTask = { host.openTaskDraft(AddTarget.ByList(row.id), top = true) },
        onMore = { host.listMenu = row.id },
        cover = cover,
        coverLook = rowCoverLook(prefs),
        menu = { if (host.listMenu == row.id) ListMenu(row, reader, host) }
    )
}

private fun finishListRename(host: TasksHost, id: String, old: String, state: TextFieldState?) {
    host.renaming = null
    val text = state?.text?.toString() ?: return
    val clean = com.todopia.model.list.cleanName(text)
    if (clean.isNotEmpty() && clean != old) host.actions.renameList(id, text)
}

@Composable
internal fun GroupItem(row: GroupRowData, reader: PlannerReader, host: TasksHost) {
    val colors = Dope.colors
    val group = row.group
    val key = row.key.removePrefix("g:")
    val name = when (group) {
        is Group.ByPriority -> stringResource(priorityName(group.priority))

        is Group.ByTag ->
            if (group.tagId == null) {
                stringResource(R.string.group_no_tags)
            } else {
                reader.tags[group.tagId]?.name?.ifBlank { null }?.let { stringResource(R.string.group_tag_name, it) }
                    ?: stringResource(R.string.group_untitled_tag)
            }
    }
    val state = stringResource(
        if (row.collapsed) ComponentsR.string.row_state_collapsed else ComponentsR.string.row_state_expanded
    )
    Row(
        Modifier
            .fillMaxWidth()
            .height(TouchTarget)
            .padding(start = listIndent(1), end = 12.dp)
            .pressable({ host.toggleCollapsed(key) }, minTouch = false)
            .semantics { stateDescription = state },
        verticalAlignment = Alignment.CenterVertically
    ) {
        Box(Modifier.width(24.dp).fillMaxHeight(), contentAlignment = Alignment.Center) {
            Icon(
                if (row.collapsed) DopeIcons.ChevronRight else DopeIcons.ChevronDown,
                tint = colors.mutedForeground,
                size = 16.dp
            )
        }
        Spacer(Modifier.width(8.dp))
        Text(name, Modifier.weight(1f), style = Dope.type.bodyMedium, maxLines = 1)
        if (row.openCount > 0) {
            Text(row.openCount.toString(), style = Dope.type.figures, color = colors.mutedForeground, maxLines = 1)
        }
    }
}

internal fun priorityName(priority: Int): Int = when (priority) {
    3 -> R.string.group_priority_high
    2 -> R.string.group_priority_medium
    1 -> R.string.group_priority_low
    else -> R.string.group_priority_none
}

@Composable
internal fun DoneToggleItem(row: DoneToggleRowData, host: TasksHost) {
    val colors = Dope.colors
    val state = stringResource(
        if (row.open) ComponentsR.string.row_state_expanded else ComponentsR.string.row_state_collapsed
    )
    Row(
        Modifier
            .fillMaxWidth()
            .height(TouchTarget)
            .padding(start = (taskIndent(row.depth + 1) - 13.dp).coerceAtLeast(0.dp), end = 12.dp)
            .pressable({ host.toggleDoneOpen(row.listId) }, minTouch = false)
            .semantics { stateDescription = state },
        verticalAlignment = Alignment.CenterVertically
    ) {
        Box(Modifier.width(44.dp).fillMaxHeight(), contentAlignment = Alignment.Center) {
            Icon(
                if (row.open) DopeIcons.ChevronDown else DopeIcons.ChevronRight,
                tint = colors.mutedForeground,
                size = 16.dp
            )
        }
        Text(stringResource(R.string.completed_count, row.count), color = colors.mutedForeground, maxLines = 1)
    }
}

@Composable
internal fun AddTaskItem(row: AddTaskRowData, reader: PlannerReader, host: TasksHost) {
    val colors = Dope.colors
    val group = row.group
    val inboxZero = row.empty && group is AddTarget.ByList && group.listId == inboxId(reader)
    Row(
        Modifier
            .fillMaxWidth()
            .height(TouchTarget)
            .padding(start = (taskIndent(row.depth + 1) - 13.dp).coerceAtLeast(0.dp), end = 12.dp)
            .pressable({ host.openTaskDraft(group, top = false) }, minTouch = false),
        verticalAlignment = Alignment.CenterVertically
    ) {
        Box(Modifier.width(44.dp).fillMaxHeight(), contentAlignment = Alignment.Center) {
            Icon(DopeIcons.Plus, tint = colors.mutedForeground, size = 16.dp)
        }
        Text(stringResource(R.string.add_task), Modifier.weight(1f), color = colors.mutedForeground, maxLines = 1)
        if (inboxZero) Text(stringResource(R.string.inbox_zero), color = colors.mutedForeground, maxLines = 1)
    }
}

@Composable
internal fun TaskDraftItem(row: TaskDraftRowData, reader: PlannerReader, host: TasksHost) {
    val state = remember(row.key) { TextFieldState() }
    val top = row.key.startsWith("o:")
    fun create(): Boolean {
        val text = state.text.toString()
        if (cleanTitle(text).isEmpty()) return false
        host.actions.createTask(row.group, text, top)
        return true
    }
    Row(
        Modifier
            .fillMaxWidth()
            .height(TouchTarget)
            .padding(start = taskIndent(row.depth + 1), end = 8.dp),
        verticalAlignment = Alignment.CenterVertically
    ) {
        RowField(
            state,
            stringResource(R.string.field_new_task),
            onDone = { if (create()) state.clearText() },
            onBlur = {
                if (host.draft != null) {
                    create()
                    host.draft = null
                }
            },
            placeholder = taskHint(row.group, reader)
        )
    }
}

@Composable
internal fun SubtaskDraftItem(row: SubtaskDraftRowData, reader: PlannerReader, host: TasksHost) {
    val state = remember(row.key) { TextFieldState() }
    fun create(): Boolean {
        val text = state.text.toString()
        if (cleanTitle(text).isEmpty()) return false
        host.actions.createSubtask(row.parentId, text)
        return true
    }
    val parent = reader.tasks[row.parentId]?.title?.ifBlank { null } ?: stringResource(ComponentsR.string.task_untitled)
    Row(
        Modifier
            .fillMaxWidth()
            .height(TouchTarget)
            .padding(start = taskIndent(row.depth + 1), end = 8.dp),
        verticalAlignment = Alignment.CenterVertically
    ) {
        RowField(
            state,
            stringResource(R.string.field_new_subtask),
            // Enter adds it and keeps the field for the next one, as the list's draft does.
            onDone = { if (create()) state.clearText() },
            onBlur = {
                if (host.draft != null) {
                    create()
                    host.draft = null
                }
            },
            placeholder = stringResource(R.string.hint_subtask_of, parent)
        )
    }
}

@Composable
internal fun ListDraftItem(row: ListDraftRowData, host: TasksHost) {
    val state = remember(row.key, row.parentId) { TextFieldState() }
    fun create(): Boolean {
        val text = state.text.toString()
        if (com.todopia.model.list.cleanName(text).isEmpty()) return false
        host.actions.createList(text, row.parentId)
        return true
    }
    Row(
        Modifier
            .fillMaxWidth()
            .height(TouchTarget)
            .padding(start = listIndent(row.depth) + 24.dp + 8.dp, end = 8.dp),
        verticalAlignment = Alignment.CenterVertically
    ) {
        RowField(
            state,
            stringResource(R.string.field_new_list),
            onDone = { if (create()) host.draft = null },
            onBlur = {
                if (host.draft != null) {
                    create()
                    host.draft = null
                }
            },
            placeholder = stringResource(R.string.hint_list_name)
        )
    }
}

@Composable
internal fun NewListItem(host: TasksHost) {
    val colors = Dope.colors
    Row(
        Modifier
            .fillMaxWidth()
            .height(TouchTarget)
            .padding(start = listIndent(1), end = 12.dp)
            .pressable({ host.openListDraft(null) }, minTouch = false),
        verticalAlignment = Alignment.CenterVertically
    ) {
        Box(Modifier.width(24.dp).fillMaxHeight(), contentAlignment = Alignment.Center) {
            Icon(DopeIcons.Plus, tint = colors.mutedForeground, size = 16.dp)
        }
        Spacer(Modifier.width(8.dp))
        Text(stringResource(R.string.new_list), color = colors.mutedForeground, maxLines = 1)
    }
}

/** What the inline field of a group says it adds. */
@Composable
internal fun taskHint(group: AddTarget, reader: PlannerReader): String = when (group) {
    is AddTarget.ByList -> {
        val name = reader.lists[group.listId]?.takeIf { it.deleted_at == null }?.name?.ifBlank { null }
        stringResource(R.string.hint_task_in_list, name ?: stringResource(R.string.group_untitled_list))
    }

    is AddTarget.ByPriority -> stringResource(
        when (group.priority) {
            3 -> R.string.hint_task_high
            2 -> R.string.hint_task_medium
            1 -> R.string.hint_task_low
            else -> R.string.hint_task_no_priority
        }
    )

    is AddTarget.ByTag -> {
        val name = group.tagId?.let { reader.tags[it]?.name }
        if (name == null) {
            stringResource(R.string.hint_task_no_tags)
        } else {
            stringResource(R.string.hint_task_tagged, name)
        }
    }
}
