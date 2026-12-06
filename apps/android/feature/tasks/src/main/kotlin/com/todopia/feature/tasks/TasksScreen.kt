// Port of web/src/lib/features/sidebar/Sidebar.svelte as a phone screen (spec §8.3): the model's flat rows (Inbox, nested
// coloured lists with their tasks inline, "Completed (N)", "+ Add task") as one lazy list, grouping and filters from the ⋯
// menu, row actions through [TasksActions], a long-press drag to reorder, move and nest, and to carry a task onto another
// surface's drop zone (the calendar); a card dragged in from the calendar drops here as the sidebar's outside zone does.
package com.todopia.feature.tasks

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.scrollBy
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.State
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalViewConfiguration
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import com.todopia.appmands.TaskDropTo
import com.todopia.appponents.PlannerSnapshot
import com.todopia.appponents.drag.CrossDrag
import com.todopia.appponents.drag.DragSurface
import com.todopia.appponents.drag.DragTask
import com.todopia.appponents.drag.DropZone
import com.todopia.appponents.drag.DropZones
import com.todopia.appponents.drag.dropZone
import com.todopia.model.list.canMoveList
import com.todopia.model.sidebar.AddTaskRow as AddTaskRowData
import com.todopia.model.sidebar.DoneToggleRow as DoneToggleRowData
import com.todopia.model.sidebar.Draft
import com.todopia.model.sidebar.GroupBy
import com.todopia.model.sidebar.GroupRow as GroupRowData
import com.todopia.model.sidebar.ListDraftRow as ListDraftRowData
import com.todopia.model.sidebar.ListRow as ListRowData
import com.todopia.model.sidebar.NewListRow as NewListRowData
import com.todopia.model.sidebar.Row
import com.todopia.model.sidebar.SidebarMode
import com.todopia.model.sidebar.SubtaskDraftRow as SubtaskDraftRowData
import com.todopia.model.sidebar.TaskDraftRow as TaskDraftRowData
import com.todopia.model.sidebar.TaskRow as TaskRowData
import com.todopia.model.sidebar.allGroupsCollapsed
import com.todopia.model.sidebar.groupKeys
import com.todopia.model.sidebar.hiddenInSidebar
import com.todopia.model.sidebar.sidebarRows
import com.todopia.model.sidebar.underNote
import com.todopia.model.store.PlannerReader
import com.todopia.model.task.Priority
import com.todopia.model.task.canNest
import com.todopia.model.task.isClosed
import com.todopia.model.task.isNote
import com.todopia.model.task.isOpen
import com.todopia.ui.IconButton
import com.todopia.ui.Text
import com.todopia.ui.icons.DopeIcons
import com.todopia.ui.lazyListScrollbar
import com.todopia.ui.rememberHaptics
import com.todopia.ui.rememberLatest
import com.todopia.ui.theme.Dope
import java.time.LocalDate

private val EdgeZone = 72.dp

/** A row's height (components' rows are 44 dp): the ghost of a task dragged in from the calendar. */
private val RowHeight = 44.dp

/** The edge auto-scroll's top speed, per second (16 dp a frame at 60 Hz). */
private val EdgeSpeed = 960.dp

/** The longest frame the auto-scroll steps over at once (a hitch does not jump the list). */
private const val MAX_FRAME_S = 0.05f

/**
 * The Tasks screen. [planner] is the app's snapshot of the store (the rows are rebuilt when its revision or the view
 * changes, never per frame), [state] the persisted view state (the screen keeps its own copy and reports every change
 * through [TasksActions.persistState], so the UI never waits for the app), [actions] what the user's gestures ask for.
 * With [zones] a lifted task row can be carried onto another surface's zone (the calendar), and a task dragged here from
 * the calendar drops on the rows (`TasksActions.unscheduleTo`). [showSearch]: the top bar's Search button (the wide layout
 * has the calendar's).
 */
@Composable
fun TasksScreen(
    planner: State<PlannerSnapshot>,
    state: TasksState,
    actions: TasksActions,
    modifier: Modifier = Modifier,
    zones: DropZones? = null,
    showSearch: Boolean = true
) {
    val colors = Dope.colors
    val scope = rememberCoroutineScope()
    val actionsNow = rememberUpdatedState(actions)
    val host = remember { TasksHost(actionsNow, state, scope) }
    LaunchedEffect(state) { host.adopt(state) }
    host.motionOn = Dope.motion.enabled

    val snapshot = planner.value
    val reader = snapshot.reader
    val prefs = snapshot.prefs
    val view = host.view
    val options =
        remember(
            view,
            prefs.hideCompleted,
            prefs.hideNotes,
            prefs.hideCompletedSubtasks,
            host.doneOpen,
            host.lingering,
            host.draft,
            snapshot.locale
        ) {
            view.toView()
                .options(
                    prefs.hideCompleted,
                    prefs.hideNotes,
                    prefs.hideCompletedSubtasks,
                    SidebarMode.LISTS,
                    host.doneOpen,
                    host.lingering,
                    host.draft
                )
                .copy(locale = snapshot.locale)
        }
    val rows = remember(snapshot.revision, options) { sidebarRows(reader, options, snapshot.now) }
    val groups = remember(snapshot.revision, view.groupBy) { groupKeys(reader, view.groupBy) }
    val today = remember(snapshot.now, snapshot.zone) { snapshot.now.atZone(snapshot.zone).toLocalDate() }

    val listState = rememberLazyListState()
    val drag = remember { DragController() }
    val geometry = remember(listState) { LazyGeometry(listState) }
    val haptics = rememberHaptics()
    val density = LocalDensity.current

    val groupBy = view.groupBy
    val rules = remember(reader, view.hideScheduled, prefs.hideNotes, prefs.hideCompletedSubtasks) {
        StoreDropRules(reader, view.hideScheduled, prefs.hideNotes, !prefs.hideCompletedSubtasks)
    }
    val zone = remember { PanelZone() }
    val cross = remember(zones) { zones?.let { CrossDrag(it, zone) } }

    val edge = with(density) { EdgeZone.toPx() }
    val speed = with(density) { EdgeSpeed.toPx() }
    val slop = LocalViewConfiguration.current.touchSlop

    /** A closed subtask's row drags while closed subtasks are shown (List mode; web `drag.source`'s `enabled`). */
    fun closedSubtaskDrags(row: TaskRowData): Boolean {
        if (prefs.hideCompletedSubtasks || groupBy != GroupBy.LIST) return false
        return reader.tasks[row.id]?.parent_task_id?.isNotEmpty() == true
    }

    /** What a long press on row [i] lifts, with the ghost's title; null for a row that does not lift. */
    fun liftable(i: Int): Pair<DragItem, String>? = when (val row = rows.getOrNull(i)) {
        is TaskRowData -> {
            val title = reader.tasks[row.id]?.title.orEmpty()
            // Tag mode has no drop in the list; with a zone to carry it to, the row lifts all the same. A closed row
            // does not lift, but a closed subtask while closed subtasks are shown: it reorders among its siblings.
            if ((row.done && !closedSubtaskDrags(row)) || (groupBy == GroupBy.TAG && zones == null)) {
                null
            } else {
                DragItem.Task(row.id, row.key) to title
            }
        }

        is ListRowData -> {
            val name = reader.lists[row.id]?.name.orEmpty()
            if (row.inbox || groupBy != GroupBy.LIST) null else DragItem.ListItem(row.id) to name
        }

        else -> null
    }

    /** Fades the dragged row and its visible subtree in [rows]; false when the dragged row is gone from them. */
    fun liftOut(item: DragItem): Boolean {
        val range = liftedRange(rows, item) ?: return false
        val row = rows[range.first]
        // Closed elsewhere: nothing left to drop (but a closed subtask, which drags while closed subtasks are shown).
        if (row is TaskRowData && row.done && !closedSubtaskDrags(row)) return false
        drag.liftOut(range.mapTo(HashSet()) { rows[it].key }, rows)
        return true
    }

    /** What a task row lifted here carries to another surface; null for a list. */
    fun crossItem(item: DragItem): DragTask? {
        if (item !is DragItem.Task || item.offCalendar) return null
        // A closed subtask drags only among its siblings here: it is carried to no other surface.
        val t = reader.tasks[item.id]?.takeIf { !it.isClosed } ?: return null
        return DragTask(item.id, null, t.title, t.rrule.isNotEmpty(), DragSurface.TASKS)
    }

    /**
     * The pointer is at [at]: the drop it would make shows. [carry] false (the release, after the cross drag has ended)
     * leaves the other surfaces alone: moving it again would start a cross drag no one ends, and the bar's trash would
     * stay in place of New task (2026-11-25).
     */
    fun update(at: Offset, carry: Boolean = true) {
        val y = at.y
        drag.moveTo(y, geometry.viewportHeight, at.x)
        val item = drag.item ?: return
        // The rows changed under the drag (a store change, a completion): read the lifted rows again; a dragged row that
        // left them (trashed, moved or closed on another device) ends the drag, as on the web.
        if (!drag.external && drag.liftedFrom !== rows && !liftOut(item)) {
            cross?.cancel()
            drag.end()
            return
        }
        // Over another surface's zone, that zone shows the drop (and draws the task when it says so).
        val away = if (drag.external || !carry) null else crossItem(item)?.let { cross?.move(it, at) }
        drag.ghostHidden = away == true
        if (away != null) {
            drag.show(DropResult.NONE, null, null)
            return
        }
        if (drag.external && (item as DragItem.Task).let { reader.tasks[it.id]?.rrule?.isNotEmpty() == true }) {
            // A repeating task is not taken off the calendar: unscheduling a series would delete its rule (owner).
            drag.show(DropResult.BLOCKED, null, null)
            return
        }
        val onList = at.x >= 0f && at.x < geometry.viewportWidth
        val hit = if (onList) geometry.hit(y) else null
        val row = if (hit == null) -1 else rowIndexOf(rows, hit.key, hit.index)
        val result = if (hit == null || row < 0) {
            DropResult.NONE
        } else {
            resolveDrop(rows, item, row, ((y - hit.top) / hit.height).coerceIn(0f, 1f), groupBy, rules)
        }
        val line = (result.indicator as? DropIndicator.Line)?.let { geometry.lineY(rows, it.beforeRow) }
        val inside = (result.indicator as? DropIndicator.Inside)?.let { rows.getOrNull(it.row)?.key }
        if (result.target != drag.result.target && result.target != DropTarget.None) haptics.tick()
        drag.show(result, line, inside)
    }

    fun lift(position: Offset): Boolean {
        val hit = geometry.hit(position.y) ?: return false
        val (item, title) = liftable(rowIndexOf(rows, hit.key, hit.index)) ?: return false
        // Editing paused: no row lifts (its drop could not land); the notice says why.
        if (!host.editOrSayPaused()) return false
        host.closeMenus()
        drag.lift(item, title, hit, position.y, geometry.viewportHeight, edge, slop)
        if (!liftOut(item)) {
            drag.end()
            return false
        }
        haptics.lift()
        update(position)
        return true
    }

    fun drop() {
        val item = drag.item ?: return
        val at = Offset(drag.pointerX, drag.pointerY)
        // Released over another surface's zone: that zone runs its one call.
        val carried = crossItem(item)
        if (!drag.external && carried != null && cross?.drop(carried, at) == true) {
            drag.end()
            return
        }
        // Released over this list: its cross drag (if any) ended in `cross.drop` above.
        update(at, carry = false)
        if (!drag.active) return // the dragged row left the rows: nothing to drop
        val result = drag.result
        val external = drag.external
        drag.end()
        val id = (item as? DragItem.Task)?.id
        when (val target = result.target) {
            is DropTarget.TaskMove -> {
                haptics.confirm()
                if (external) {
                    host.actions.unscheduleTo(
                        checkNotNull(id),
                        TaskDropTo.Move(target.listId, target.parentTaskId, target.index)
                    )
                } else {
                    host.actions.move(checkNotNull(id), target.listId, target.parentTaskId, target.index)
                }
            }

            is DropTarget.TaskPriority -> {
                haptics.confirm()
                if (external) {
                    host.actions.unscheduleTo(checkNotNull(id), TaskDropTo.Priority(target.priority))
                } else {
                    host.actions.setPriority(checkNotNull(id), target.priority)
                }
            }

            is DropTarget.ListMove -> {
                haptics.confirm()
                host.actions.moveList((item as DragItem.ListItem).id, target.parentId, target.index)
            }

            DropTarget.None -> if (result.indicator is DropIndicator.Blocked) haptics.reject()
        }
    }

    fun cancelDrag() {
        if (!drag.external) cross?.cancel()
        drag.end()
    }

    // A task dragged in from another surface (a calendar card): it shows as a row under the finger and drops as an
    // outside drag (its place from the store, its own place a target).
    fun enter(item: DragTask, local: Offset): Boolean {
        if (drag.active && !drag.external) return false // a drag of this list's own (not expected: one finger)
        if (!drag.active) {
            host.closeMenus()
            val rowHeight = with(density) { RowHeight.toPx() }
            drag.enter(DragItem.Task(item.taskId, "", offCalendar = true), item.title, rowHeight, local.y, edge, slop)
        }
        update(local)
        return true
    }

    fun leave() {
        if (drag.external) drag.end()
    }

    fun dropIn(local: Offset) {
        if (!drag.external) return
        drag.moveTo(local.y, geometry.viewportHeight, local.x)
        drop()
    }
    SideEffect {
        zone.onOver = ::enter
        zone.onLeave = ::leave
        zone.onDrop = ::dropIn
    }

    // The effects below outlive the composition they start in: they call the latest [update], which reads the latest
    // rows (a stale one would resolve the target on an old row list). By identity: see [rememberLatest].
    val updateNow by rememberLatest<(Offset) -> Unit> { update(it) }

    // The frame loop of the edge auto-scroll runs only while the pointer rests in an armed edge band the list can still
    // scroll towards: a lifted row held mid-screen asks for no frames. The speed is per second, the same at any refresh
    // rate.
    fun edgeSpeed(): Float {
        // Not while the finger is beside the list or over another surface's zone (the calendar scrolls itself).
        if (cross?.over != null || drag.pointerX < 0f || drag.pointerX >= geometry.viewportWidth) return 0f
        val v = drag.edgeSpeed(geometry.viewportHeight, speed)
        return if ((v < 0f && listState.canScrollBackward) || (v > 0f && listState.canScrollForward)) v else 0f
    }
    val scrolling by remember(speed) { derivedStateOf { edgeSpeed() != 0f } }
    LaunchedEffect(scrolling) {
        var last = -1L
        while (scrolling) {
            val now = withFrameNanos { it }
            val seconds = if (last < 0L) 0f else ((now - last) / 1e9f).coerceAtMost(MAX_FRAME_S)
            last = now
            val dy = edgeSpeed() * seconds
            if (dy != 0f) {
                listState.scrollBy(dy)
                updateNow(Offset(drag.pointerX, drag.pointerY))
            }
        }
    }
    // A new row list under a drag: once it is laid out, the target, the line and the faded rows follow it.
    LaunchedEffect(rows) {
        if (!drag.active) return@LaunchedEffect
        withFrameNanos { }
        if (drag.active) updateNow(Offset(drag.pointerX, drag.pointerY))
    }
    LaunchedEffect(host.draft) {
        val draft = host.draft ?: return@LaunchedEffect
        val at = rows.indexOfFirst { it is TaskDraftRowData || it is ListDraftRowData || it is SubtaskDraftRowData }
        // A subtask draft the rows have no place for (Priority or Tag grouping, a hidden scheduled task) opens the
        // task's editor instead, whose subtask list adds subtasks (the web's `openSubtaskDraft`).
        if (at < 0 && draft is Draft.NewSubtask) {
            host.draft = null
            host.actions.openTask(draft.parentId)
            return@LaunchedEffect
        }
        val visible = listState.layoutInfo.visibleItemsInfo
        if (at >= 0 && visible.none { it.index == at }) listState.animateScrollToItem(at)
    }
    BackHandler(enabled = host.hasTransient) { host.cancelTransient() }

    Column(modifier.fillMaxSize().background(colors.background)) {
        TopBar(
            host,
            prefs.hideCompleted,
            prefs.hideNotes,
            prefs.hideCompletedSubtasks,
            showSearch,
            allGroupsCollapsed(view.collapsed, groups)
        ) { host.toggleAllGroups(groups) }
        Box(
            Modifier
                .weight(1f)
                .fillMaxWidth()
                .dropZone(zones, zone)
                .reorderGesture(::lift, ::update, ::drop, ::cancelDrag)
                .lazyListScrollbar(listState)
        ) {
            LazyColumn(Modifier.fillMaxSize(), state = listState, contentPadding = PaddingValues(bottom = 96.dp)) {
                items(rows, key = { row -> row.key }, contentType = { row -> row::class }) { row ->
                    RowContent(row, reader, prefs, today, snapshot, host, drag)
                }
            }
            DragOverlay(drag)
        }
    }
    host.pendingDelete?.let { pending ->
        ConfirmDeleteList(
            pending,
            onConfirm = {
                host.pendingDelete = null
                host.actions.deleteList(pending.listId)
            },
            onDismiss = { host.pendingDelete = null }
        )
    }
}

@Composable
private fun TopBar(
    host: TasksHost,
    hideCompleted: Boolean,
    hideNotes: Boolean,
    hideCompletedSubtasks: Boolean,
    showSearch: Boolean,
    allCollapsed: Boolean,
    onToggleAll: () -> Unit
) {
    Row(
        Modifier.fillMaxWidth().height(56.dp).padding(start = 16.dp, end = 4.dp),
        verticalAlignment = Alignment.CenterVertically
    ) {
        Text(
            stringResource(R.string.tasks_title),
            Modifier.weight(1f).semantics { heading() },
            style = Dope.type.title,
            maxLines = 1
        )
        // Every list (or group) folds at once, or opens when all are folded (owner 2026-11-25).
        IconButton(
            if (allCollapsed) DopeIcons.ChevronsUpDown else DopeIcons.ChevronsDownUp,
            stringResource(if (allCollapsed) R.string.tasks_expand_all else R.string.tasks_collapse_all),
            onToggleAll
        )
        if (showSearch) {
            IconButton(DopeIcons.Search, stringResource(R.string.tasks_search), {
                host.actions.openSearch()
            })
        }
        Box {
            IconButton(DopeIcons.MoreHorizontal, stringResource(R.string.tasks_more), { host.panelMenu = true })
            if (host.panelMenu) PanelMenu(host, hideCompleted, hideNotes, hideCompletedSubtasks)
        }
    }
}

@Composable
private fun RowContent(
    row: Row,
    reader: PlannerReader,
    prefs: com.todopia.model.settings.Preferences,
    today: LocalDate,
    snapshot: PlannerSnapshot,
    host: TasksHost,
    drag: DragController
) {
    when (row) {
        is ListRowData -> ListItem(row, reader, prefs, host, drag)

        is TaskRowData -> {
            val task = reader.tasks[row.id] ?: return
            TaskItem(row, task, reader, prefs, today, snapshot.zone, snapshot.locale, host, drag)
        }

        is GroupRowData -> GroupItem(row, reader, host)

        is DoneToggleRowData -> DoneToggleItem(row, host)

        is AddTaskRowData -> AddTaskItem(row, reader, host)

        is TaskDraftRowData -> TaskDraftItem(row, reader, host)

        is ListDraftRowData -> ListDraftItem(row, host)

        is SubtaskDraftRowData -> SubtaskDraftItem(row, reader, host)

        NewListRowData -> NewListItem(host)
    }
}

/**
 * The tree rules a drop is checked against, over the store; [hideScheduled] / [hideNotes] are the screen's,
 * [shownDoneSubtasks] the synced "hide completed subtasks" off.
 */
private class StoreDropRules(
    private val reader: PlannerReader,
    private val hideScheduled: Boolean,
    private val hideNotes: Boolean,
    private val shownDoneSubtasks: Boolean
) : DropRules {
    override fun doneSubtasks(): Boolean = shownDoneSubtasks

    override fun canMoveList(id: String, parentId: String?): Boolean = canMoveList(reader, id, parentId)

    override fun canNest(id: String, parentTaskId: String?, listId: String): Boolean =
        canNest(reader, id, parentTaskId, listId)

    /** Web `taskPlace`: a live open task's place (a note's too) as this screen shows or hides it. */
    override fun source(id: String): TaskPlace? {
        val t = reader.tasks[id]?.takeIf { it.deleted_at == null && it.isOpen } ?: return null
        val note = t.isNote
        return TaskPlace(
            listId = t.list_id,
            parentTaskId = t.parent_task_id.ifEmpty { null },
            priority = if (note || !Priority.isValid(t.priority)) 0 else t.priority,
            hidden = (hideScheduled && hiddenInSidebar(reader, t)) || (hideNotes && underNote(reader, t)),
            note = note
        )
    }
}

/** This screen's drop zone: a task dragged here from the calendar (the handlers are the latest composition's). */
private class PanelZone : DropZone() {
    var onOver: (DragTask, Offset) -> Boolean = { _, _ -> false }
    var onLeave: () -> Unit = {}
    var onDrop: (Offset) -> Unit = {}

    override fun accepts(item: DragTask): Boolean = item.from == DragSurface.CALENDAR

    override fun over(item: DragTask, local: Offset): Boolean = onOver(item, local)

    override fun leave() = onLeave()

    override fun drop(item: DragTask, local: Offset) = onDrop(local)
}
