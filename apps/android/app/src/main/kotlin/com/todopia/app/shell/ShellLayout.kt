package com.todopia.app.shell

import androidx.compose.animation.Crossfade
import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.Spring
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.snap
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsPressedAsState
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.width
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalWindowInfo
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.zIndex
import com.todopia.app.R
import com.todopia.appponents.drag.DragSurface
import com.todopia.appponents.drag.DragTask
import com.todopia.appponents.drag.DropZone
import com.todopia.appponents.drag.DropZones
import com.todopia.appponents.drag.dropZone
import com.todopia.sync.Access
import com.todopia.ui.Divider
import com.todopia.ui.Haptics
import com.todopia.ui.Icon
import com.todopia.ui.icons.DopeIcons
import com.todopia.ui.rememberHaptics
import com.todopia.ui.theme.Dope
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/** A window at least this wide shows the two-pane layout (Android's "medium" width class; landscape spec §2). */
internal const val WIDE_MIN_DP = 600

/** The window's width in dp (the window's container, as Compose lays it out; not the stale `Configuration`'s). */
@Composable
internal fun windowWidthDp(): Int =
    with(LocalDensity.current) { LocalWindowInfo.current.containerSize.width.toDp().value.toInt() }

/** Whether a window [widthDp] wide shows the calendar and the Tasks panel side by side. */
internal fun isWide(widthDp: Int): Boolean = widthDp >= WIDE_MIN_DP

/** How long a lifted item rests on a tab before the tab opens under it (landscape spec §5). */
internal const val TAB_HOVER_MS = 400L

/** The surface a tab shows. */
private val Tab.surface: DragSurface get() = if (this == Tab.Calendar) DragSurface.CALENDAR else DragSurface.TASKS

/**
 * The shell's panes (landscape spec §2). [wide]: the calendar fills the left and the Tasks panel (when [panelVisible],
 * [panelWidth] wide) the right, no bottom bar; the grip on the hairline resizes or hides the panel and the grip at the
 * screen's edge pulls a hidden one out ([onPanelDrop], [onPanelShow]; [windowDp] bounds the width). Narrow: the [tab]
 * fills the screen above the bottom bar (Calendar, Tasks, Settings, New task; [settingsOpen] puts the bar's pill on the
 * gear, [onSettings] is its tap); while a cross drag is under way ([zones]' session)
 * the tab it started on stays composed under the other, because its gesture owns the pointer, and a lifted item resting
 * on a tab opens it ([onTab]). A task waiting to be placed ([zones]' `placing`) shows its banner over the calendar.
 * [calendar] and [tasks] are the caller's movable contents: a switch of layout moves them with their state. While the
 * account cannot edit ([access], billing spec §5.4) the [AccessStrip] comes first, across both panes, with the
 * [heldChanges] and [heldCaptures] waiting on this phone.
 */
@Composable
internal fun ShellLayout(
    wide: Boolean,
    tab: Tab,
    onTab: (Tab) -> Unit,
    onNewTask: () -> Unit,
    panelVisible: Boolean,
    panelWidth: Dp,
    zones: DropZones,
    calendar: @Composable () -> Unit,
    tasks: @Composable () -> Unit,
    modifier: Modifier = Modifier,
    windowDp: Int = WIDE_MIN_DP,
    onPanelDrop: (PanelDrop) -> Unit = {},
    onPanelShow: () -> Unit = {},
    onTrash: (DragTask) -> Unit = {},
    settingsOpen: Boolean = false,
    onSettings: () -> Unit = {},
    access: Access? = null,
    heldChanges: Int = 0,
    heldCaptures: Int = 0
) {
    Column(modifier.fillMaxSize()) {
        AccessStrip(access, heldChanges, heldCaptures)
        if (wide) {
            WidePanes(panelVisible, panelWidth, zones, calendar, tasks, windowDp, onPanelDrop, onPanelShow)
        } else {
            Box(Modifier.weight(1f).fillMaxWidth()) {
                val kept = zones.session?.from
                if (tab == Tab.Calendar || kept == DragSurface.CALENDAR) {
                    Box(Modifier.fillMaxSize().zIndex(if (tab == Tab.Calendar) 1f else 0f).testTag(TAG_CALENDAR)) {
                        calendar()
                        PlacingBanner(zones, Modifier.align(Alignment.BottomCenter))
                    }
                }
                if (tab == Tab.Tasks || kept == DragSurface.TASKS) {
                    Box(Modifier.fillMaxSize().zIndex(if (tab == Tab.Tasks) 1f else 0f).testTag(TAG_TASKS)) { tasks() }
                }
            }
            Divider()
            BottomBar(tab, settingsOpen, onTab, onSettings, onNewTask, zones, onTrash)
        }
    }
}

/** The wide layout's panes under the strip: the calendar, the Tasks panel and the grips of its edge. */
@Composable
private fun ColumnScope.WidePanes(
    panelVisible: Boolean,
    panelWidth: Dp,
    zones: DropZones,
    calendar: @Composable () -> Unit,
    tasks: @Composable () -> Unit,
    windowDp: Int,
    onPanelDrop: (PanelDrop) -> Unit,
    onPanelShow: () -> Unit
) {
    val haptics = rememberHaptics()
    val drag = remember { PanelEdgeDrag() }
    Box(Modifier.weight(1f).fillMaxWidth()) {
        Row(Modifier.fillMaxSize()) {
            Box(Modifier.weight(1f).fillMaxHeight().testTag(TAG_CALENDAR)) {
                calendar()
                PlacingBanner(zones, Modifier.align(Alignment.BottomCenter))
            }
            if (panelVisible) {
                val line = Dope.colors.border
                Box(
                    Modifier
                        .width(panelWidth)
                        .fillMaxHeight()
                        .drawWithContent {
                            // Over the screen's own ground: the hairline between the panes.
                            drawContent()
                            drawLine(line, Offset(0.5f, 0f), Offset(0.5f, size.height), 1f)
                        }
                        .testTag(TAG_TASKS)
                ) { tasks() }
            }
        }
        if (drag.active) PanelPreview(drag, if (panelVisible) panelWidth.value else 0f, windowDp)
        if (panelVisible) {
            PanelGrip(
                drag,
                panelWidth.value,
                windowDp,
                haptics,
                onPanelDrop,
                Modifier.align(Alignment.CenterEnd).atPanelEdge(panelWidth)
            )
        } else {
            PanelPull(drag, windowDp, haptics, onPanelDrop, onPanelShow, Modifier.align(Alignment.CenterEnd))
        }
    }
}

@Composable
private fun BottomBar(
    tab: Tab,
    settingsOpen: Boolean,
    onTab: (Tab) -> Unit,
    onSettings: () -> Unit,
    onNewTask: () -> Unit,
    zones: DropZones,
    onTrash: (DragTask) -> Unit
) {
    val scope = rememberCoroutineScope()
    val haptics = rememberHaptics()
    val onTabNow = rememberUpdatedState(onTab)
    val tabNow = rememberUpdatedState(tab)
    val calendarZone = remember { TabZone(Tab.Calendar, scope, haptics, { tabNow.value }) { onTabNow.value(it) } }
    val tasksZone = remember { TabZone(Tab.Tasks, scope, haptics, { tabNow.value }) { onTabNow.value(it) } }
    val motion = Dope.motion
    // The selection's pill slides between the tabs and the gear: one pill, one size (owner 2026-11-24: no jump, smooth).
    val at by animateFloatAsState(
        when {
            settingsOpen -> 2f
            tab == Tab.Calendar -> 0f
            else -> 1f
        },
        if (motion.enabled) TAB_SLIDE else snap(),
        label = "tab-pill"
    )
    val pill = Dope.colors.muted
    val corner = Dope.shapes.radiusControl
    Row(
        Modifier
            .fillMaxWidth()
            .height(BAR_HEIGHT)
            .drawBehind {
                val cell = size.width / BAR_CELLS
                drawPill(pill, cell * (at + 0.5f), corner.toPx())
            },
        verticalAlignment = Alignment.CenterVertically
    ) {
        val calendarOn = tab == Tab.Calendar && !settingsOpen
        val tasksOn = tab == Tab.Tasks && !settingsOpen
        BarCell(calendarZone, zones, DopeIcons.Calendar, stringResource(R.string.tab_calendar), calendarOn) {
            onTab(Tab.Calendar)
        }
        BarCell(tasksZone, zones, DopeIcons.List, stringResource(R.string.tab_tasks), tasksOn) {
            onTab(Tab.Tasks)
        }
        // Settings (android settings 2026-12-02): no drop zone, a carried task over it opens nothing.
        BarCell(null, zones, DopeIcons.Settings, stringResource(R.string.tab_settings), settingsOpen) {
            if (!settingsOpen) onSettings()
        }
        TrashOrNewTask(zones, haptics, onNewTask, onTrash)
    }
}

/** The bottom bar's height (the divider above it is 1 dp more); an overlay above the bar stops there. */
internal val BAR_HEIGHT = 56.dp

/** The bar's cells: Calendar, Tasks, Settings, New task (the trash while a task is carried). */
private const val BAR_CELLS = 4

/** The pill every state of a cell shows (selected, pressed, a carried task resting on it, the trash lit). */
private val PILL_W = 64.dp
private val PILL_H = 32.dp

private val TAB_SLIDE = spring<Float>(dampingRatio = 0.8f, stiffness = Spring.StiffnessMediumLow)
private val PILL_FADE = spring<Float>(stiffness = Spring.StiffnessMedium)
private val ICON_PRESS = spring<Float>(dampingRatio = 0.6f, stiffness = Spring.StiffnessMedium)
private const val ICON_PRESSED_SCALE = 0.88f
private const val ICON_HOT_SCALE = 1.18f
private const val TRASH_HOT_ALPHA = 0.18f

/** The pill centred on [cx] across this area's height. */
private fun DrawScope.drawPill(color: Color, cx: Float, corner: Float) {
    val w = PILL_W.toPx()
    val h = PILL_H.toPx()
    drawRoundRect(color, Offset(cx - w / 2, (size.height - h) / 2), Size(w, h), CornerRadius(minOf(corner, h / 2)))
}

/**
 * A tab's cell: its icon (the text's ink when [selected], else the muted one, faded between), a press that sinks the
 * icon and lights the pill under it, and a drop zone that opens the tab under a task carried there and resting
 * ([TabZone], the pill lit while it waits); the gear has no [zone].
 */
@Composable
private fun RowScope.BarCell(
    zone: TabZone?,
    zones: DropZones,
    icon: ImageVector,
    label: String,
    selected: Boolean,
    onClick: () -> Unit
) {
    val colors = Dope.colors
    val source = remember { MutableInteractionSource() }
    val pressed by source.collectIsPressedAsState()
    val lit by animateFloatAsState(
        if ((pressed && !selected) || zone?.waiting == true) 1f else 0f,
        PILL_FADE,
        label = "cell-pill"
    )
    val scale by animateFloatAsState(if (pressed) ICON_PRESSED_SCALE else 1f, ICON_PRESS, label = "cell-icon")
    val ink by animateColorAsState(if (selected) colors.foreground else colors.mutedForeground, label = "cell-ink")
    val accent = colors.accent
    val corner = Dope.shapes.radiusControl
    Box(
        Modifier
            .weight(1f)
            .fillMaxHeight()
            .let { if (zone != null) it.dropZone(zones, zone) else it }
            .drawBehind {
                if (lit > 0f) drawPill(accent.copy(alpha = accent.alpha * lit), size.width / 2, corner.toPx())
            }
            .clickable(source, indication = null, role = Role.Tab, onClick = onClick)
            .semantics {
                contentDescription = label
                this.selected = selected
            },
        contentAlignment = Alignment.Center
    ) {
        Icon(
            icon,
            Modifier.graphicsLayer {
                scaleX = scale
                scaleY = scale
            },
            tint = ink
        )
    }
}

/**
 * The bar's last cell: New task, and while a task is carried (a calendar card or bar, a Tasks row: [DropZones.dragging])
 * the trash, faded in: the task dropped here goes to the trash like the menu's Delete (one undo step, the Undo notice; a
 * repeating task's occurrence asks which). Owner 2026-11-24: delete from a long press, without a × that gets in the way.
 * A task over it lights the pill in the destructive colour and the can grows.
 */
@Composable
private fun RowScope.TrashOrNewTask(
    zones: DropZones,
    haptics: Haptics,
    onNewTask: () -> Unit,
    onTrash: (DragTask) -> Unit
) {
    val onTrashNow = rememberUpdatedState(onTrash)
    val trash = remember {
        TrashZone(haptics) {
            haptics.confirm()
            onTrashNow.value(it)
        }
    }
    val colors = Dope.colors
    val hotInk = colors.destructive
    val accent = colors.accent
    val corner = Dope.shapes.radiusControl
    val source = remember { MutableInteractionSource() }
    val pressed by source.collectIsPressedAsState()
    val carrying = zones.dragging != null
    val hot by animateFloatAsState(if (trash.hot) 1f else 0f, PILL_FADE, label = "trash-pill")
    val lit by animateFloatAsState(if (pressed && !carrying) 1f else 0f, PILL_FADE, label = "new-pill")
    val scale by animateFloatAsState(
        when {
            trash.hot -> ICON_HOT_SCALE
            pressed -> ICON_PRESSED_SCALE
            else -> 1f
        },
        ICON_PRESS,
        label = "third-icon"
    )
    val ink by animateColorAsState(if (trash.hot) hotInk else colors.mutedForeground, label = "third-ink")
    Box(
        Modifier
            .weight(1f)
            .fillMaxHeight()
            .dropZone(zones, trash)
            .drawBehind {
                val r = corner.toPx()
                if (lit > 0f) drawPill(accent.copy(alpha = accent.alpha * lit), size.width / 2, r)
                if (hot > 0f) drawPill(hotInk.copy(alpha = TRASH_HOT_ALPHA * hot), size.width / 2, r)
            }
            .clickable(source, indication = null, enabled = !carrying, role = Role.Button, onClick = onNewTask),
        contentAlignment = Alignment.Center
    ) {
        val iconScale = Modifier.graphicsLayer {
            scaleX = scale
            scaleY = scale
        }
        Crossfade(carrying, animationSpec = tween(Dope.motion.fastMs), label = "third") { trashing ->
            if (trashing) {
                Icon(
                    DopeIcons.Trash2,
                    iconScale.testTag(TAG_TRASH),
                    contentDescription = stringResource(R.string.drop_to_trash),
                    tint = ink
                )
            } else {
                Icon(
                    DopeIcons.Plus,
                    iconScale,
                    contentDescription = stringResource(R.string.new_task),
                    tint = colors.mutedForeground
                )
            }
        }
    }
}

/** The trash zone: lit while a carried task is over it (a tick as it lights); the drop runs [delete]. */
private class TrashZone(private val haptics: Haptics, private val delete: (DragTask) -> Unit) : DropZone() {
    /** A task is over it (read in the draw phase and by the icon). */
    var hot: Boolean by mutableStateOf(false)
        private set

    override fun over(item: DragTask, local: Offset): Boolean {
        if (!hot) haptics.tick()
        hot = true
        return false
    }

    override fun leave() {
        hot = false
    }

    override fun drop(item: DragTask, local: Offset) {
        hot = false
        delete(item)
    }
}

/**
 * The drop zone of the bottom bar's [target] tab: an item lifted on the other tab and resting here for [TAB_HOVER_MS]
 * opens [target] ([open]); the drag goes on there. It draws nothing of the item and takes no drop.
 */
private class TabZone(
    private val target: Tab,
    private val scope: CoroutineScope,
    private val haptics: Haptics,
    private val current: () -> Tab,
    private val open: (Tab) -> Unit
) : DropZone() {
    /** Waiting to open (read in the draw phase only). */
    var waiting: Boolean by mutableStateOf(false)
        private set
    private var job: Job? = null

    override fun accepts(item: DragTask): Boolean = item.from != target.surface

    override fun over(item: DragTask, local: Offset): Boolean {
        if (current() == target || job?.isActive == true) return false
        waiting = true
        job = scope.launch {
            delay(TAB_HOVER_MS)
            waiting = false
            if (current() != target) {
                haptics.tick()
                open(target)
            }
        }
        return false
    }

    override fun leave() {
        job?.cancel()
        job = null
        waiting = false
    }

    override fun drop(item: DragTask, local: Offset) = leave()
}

/** The macrobenchmarks' handles on the two destinations (resource ids through `testTagsAsResourceId`). */
internal const val TAG_CALENDAR = "calendar"
internal const val TAG_TASKS = "tasks"

/** The trash zone's icon while a task is carried (tests). */
internal const val TAG_TRASH = "trash"
