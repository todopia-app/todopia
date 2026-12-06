// Port of the backlog mode of web/src/lib/features/sidebar/Sidebar.svelte (M5a spec §4.1, A9-A14) as a phone screen: the
// sidebar's tree over the backlog tasks (the model's `SidebarMode.BACKLOG` rows), each with "Move to list"
// (`task.toggleBacklog`). The app sets the runner's `CommandEnvironment.panel` to `Panel.BACKLOG` while it is shown, so a
// reopened undated task stays here (C1).
package com.todopia.feature.tasks

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.runtime.Composable
import androidx.compose.runtime.State
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import com.todopia.appmands.BacklogMoved
import com.todopia.appmands.Closed
import com.todopia.appmands.RunOutcome
import com.todopia.appmands.Runner
import com.todopia.appmands.Subject
import com.todopia.appmands.TaskCloseCommands
import com.todopia.appmands.TaskRef
import com.todopia.appponents.ListRow
import com.todopia.appponents.PlannerSnapshot
import com.todopia.appponents.TaskRow
import com.todopia.appponents.TaskSwipe
import com.todopia.appponents.cover.coverPhoto
import com.todopia.appponents.listHue
import com.todopia.appponents.priorityTone
import com.todopia.appponents.scheduleText
import com.todopia.model.cover.CoverSize
import com.todopia.model.cover.ownCover
import com.todopia.model.schedule.scheduleLabel
import com.todopia.model.schedule.scheduleOf
import com.todopia.model.sidebar.ListRow as ListRowData
import com.todopia.model.sidebar.SidebarMode
import com.todopia.model.sidebar.SidebarOptions
import com.todopia.model.sidebar.TaskRow as TaskRowData
import com.todopia.model.sidebar.sidebarRows
import com.todopia.model.task.isClosed
import com.todopia.ui.COMPLETE_MS
import com.todopia.ui.IconButton
import com.todopia.ui.Menu
import com.todopia.ui.MenuItem
import com.todopia.ui.Text
import com.todopia.ui.icons.DopeIcons
import com.todopia.ui.theme.Dope
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import todopia.sync.v1.Task

/** The checkbox's moment plus a few frames, so a task closed here keeps its row until the moment ends. */
private const val LINGER_MS = COMPLETE_MS + 50L

private const val ATTACHMENT_MARK = "](att:"

/**
 * The Backlog screen. [planner] is the app's snapshot of the store (the rows are rebuilt when its revision or the
 * collapsed set changes, never per frame); "Move to list" and the checkbox run `task.toggleBacklog` and
 * `task.toggleDone` through [runner]; [actions] is everything else.
 */
@Composable
fun BacklogScreen(
    planner: State<PlannerSnapshot>,
    runner: Runner,
    actions: BacklogActions,
    modifier: Modifier = Modifier
) {
    val colors = Dope.colors
    val scope = rememberCoroutineScope()
    val snapshot = planner.value
    val reader = snapshot.reader
    val prefs = snapshot.prefs
    var collapsed by remember { mutableStateOf(emptySet<String>()) }
    var lingering by remember { mutableStateOf(emptySet<String>()) }
    var menuFor by remember { mutableStateOf<String?>(null) }
    val motionOn = Dope.motion.enabled
    val options = remember(collapsed, lingering, prefs.hideNotes, prefs.hideCompletedSubtasks, snapshot.locale) {
        SidebarOptions(
            mode = SidebarMode.BACKLOG,
            collapsed = collapsed,
            lingering = lingering,
            hideNotes = prefs.hideNotes,
            hideCompletedSubtasks = prefs.hideCompletedSubtasks,
            locale = snapshot.locale
        )
    }
    val rows = remember(snapshot.revision, options) { sidebarRows(reader, options, snapshot.now) }
    val today = remember(snapshot.now, snapshot.zone) { snapshot.now.atZone(snapshot.zone).toLocalDate() }

    fun toggleCollapsed(key: String) {
        collapsed = if (key in collapsed) collapsed - key else collapsed + key
    }

    fun toggleDone(task: Task) {
        val open = !task.isClosed
        val out = runner.execute(TaskCloseCommands.toggleDone, Subject(task.id))
        val info = (out as? RunOutcome.Ran)?.info as? Closed ?: return
        if (open && motionOn) {
            lingering += task.id
            scope.launch {
                delay(LINGER_MS)
                lingering -= task.id
            }
        }
        actions.closed(info)
    }

    fun moveToList(task: Task) {
        val out = runner.execute(TaskCloseCommands.toggleBacklog, TaskRef(task.id))
        if (((out as? RunOutcome.Ran)?.info as? BacklogMoved)?.into == false) actions.movedOut()
    }

    BackHandler { actions.back() }

    Column(modifier.fillMaxSize().background(colors.background)) {
        Row(
            Modifier.fillMaxWidth().height(56.dp).padding(start = 4.dp, end = 12.dp),
            verticalAlignment = Alignment.CenterVertically
        ) {
            IconButton(DopeIcons.ArrowLeft, stringResource(R.string.backlog_back), { actions.back() })
            Text(
                stringResource(R.string.backlog_title),
                Modifier.weight(1f).semantics { heading() },
                style = Dope.type.title,
                maxLines = 1
            )
        }
        if (rows.none { it is TaskRowData }) {
            Box(Modifier.fillMaxSize().padding(32.dp), contentAlignment = Alignment.Center) {
                Column(
                    horizontalAlignment = Alignment.CenterHorizontally,
                    verticalArrangement = Arrangement.spacedBy(4.dp)
                ) {
                    Text(stringResource(R.string.backlog_empty_state), style = Dope.type.bodyMedium)
                    Text(stringResource(R.string.backlog_empty_hint), color = colors.mutedForeground)
                }
            }
        } else {
            LazyColumn(Modifier.fillMaxSize()) {
                itemsIndexed(rows, key = { _, row -> row.key }) { _, row ->
                    when (row) {
                        is ListRowData -> {
                            val list = reader.lists[row.id]
                            ListRow(
                                name = list?.name?.ifBlank { null } ?: stringResource(R.string.group_untitled_list),
                                count = row.openCount,
                                hue = row.hue.listHue(),
                                depth = row.depth,
                                collapsed = row.collapsed,
                                onToggle = { toggleCollapsed(row.id) },
                                // The backlog is the sidebar's mode: a list's own cover in the synced look.
                                cover = remember(list?.cover) { coverPhoto(list?.cover, CoverSize.CARD) },
                                coverLook = rowCoverLook(prefs)
                            )
                        }

                        is TaskRowData -> {
                            val task = reader.tasks[row.id] ?: return@itemsIndexed
                            val label = scheduleLabel(scheduleOf(task), snapshot.zone, today)
                            val schedule = if (label ==
                                null
                            ) {
                                null
                            } else {
                                scheduleText(label, prefs.hour12, snapshot.locale)
                            }
                            val completeLabel = stringResource(R.string.menu_complete)
                            val scheduleLabelText = stringResource(R.string.menu_schedule)
                            TaskRow(
                                title = displayTitle(task.title, prefs.titleCase),
                                onClick = { actions.openTask(task.id) },
                                onCheckedChange = { toggleDone(task) },
                                depth = row.depth + 1,
                                done = row.done,
                                note = row.note,
                                priority = priorityTone(task.priority),
                                expanded = if (row.hasChildren) !row.collapsed else null,
                                onToggleExpanded = { toggleCollapsed(task.id) },
                                attachments = task.description_md.contains(ATTACHMENT_MARK),
                                subtasks = if (prefs.celebrations) subtaskProgress(reader, task.id) else null,
                                schedule = schedule,
                                swipe = TaskSwipe(
                                    completeLabel,
                                    { toggleDone(task) },
                                    scheduleLabelText,
                                    { actions.scheduleTask(task.id) }
                                ),
                                onMore = { menuFor = row.key },
                                cover = ownCover(task).let { own -> remember(own) { coverPhoto(own, CoverSize.CARD) } },
                                coverLook = rowCoverLook(prefs),
                                menu = {
                                    Menu(expanded = menuFor == row.key, onDismissRequest = { menuFor = null }) {
                                        MenuItem(
                                            stringResource(R.string.backlog_move_to_list),
                                            {
                                                menuFor = null
                                                moveToList(task)
                                            },
                                            icon = DopeIcons.Archive,
                                            enabled = runner.available(
                                                TaskCloseCommands.toggleBacklog,
                                                TaskRef(task.id)
                                            )
                                        )
                                    }
                                }
                            )
                        }

                        else -> Unit
                    }
                }
            }
        }
    }
}
