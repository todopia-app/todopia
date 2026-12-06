// Port of web/src/lib/widgets/TaskRow.svelte (a task in a list) with the phone's swipe actions (spec §8.3).
package com.todopia.appponents

import androidx.compose.animation.core.animate
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.Orientation
import androidx.compose.foundation.gestures.draggable
import androidx.compose.foundation.gestures.rememberDraggableState
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.text.input.TextFieldState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.CustomAccessibilityAction
import androidx.compose.ui.semantics.customActions
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import com.todopia.appponents.cover.CoverPhoto
import com.todopia.appponents.cover.ROW_PHOTO_ALPHA
import com.todopia.appponents.cover.ROW_PHOTO_DONE_ALPHA
import com.todopia.appponents.cover.RowCoverLook
import com.todopia.appponents.cover.RowCoverPhoto
import com.todopia.appponents.cover.RowCoverThumb
import com.todopia.appponents.cover.coverRef
import com.todopia.appponents.cover.haloStyle
import com.todopia.ui.CheckMark
import com.todopia.ui.Checkbox
import com.todopia.ui.Icon
import com.todopia.ui.IconButton
import com.todopia.ui.NoteMark
import com.todopia.ui.ProgressRing
import com.todopia.ui.Text
import com.todopia.ui.TouchTarget
import com.todopia.ui.icons.DopeIcons
import com.todopia.ui.pressable
import com.todopia.ui.rememberHaptics
import com.todopia.ui.theme.Dope
import com.todopia.ui.theme.Priority
import kotlin.math.abs
import kotlinx.coroutines.launch

/** A task's subtasks: [done] of [total] (notes and won't-do subtasks are no work and not counted). */
@Immutable
class SubtaskProgress(val done: Int, val total: Int)

/**
 * The swipe actions of a row: right ([onRight], e.g. complete) and left ([onLeft], e.g. schedule). Each fires once when
 * the row is released past the threshold, and the row springs back (the store, not the row, decides what changes).
 * The labels also name the actions for screen readers.
 */
@Immutable
class TaskSwipe(val rightLabel: String, val onRight: () -> Unit, val leftLabel: String, val onLeft: () -> Unit)

/** A task's priority as the checkbox shows it: 3 High, 2 Medium, 1 Low, anything else none. */
fun priorityTone(priority: Int): Priority = when (priority) {
    1 -> Priority.Low
    2 -> Priority.Medium
    3 -> Priority.High
    else -> Priority.None
}

private val ChevronWidth = 24.dp
private val CheckboxOffset = 13.dp
private val SwipeReach = 96.dp
private val IconSlot = 16.dp

/**
 * One task of a list: [chevron when it has shown subtasks], the checkbox (a note shows its mark instead: nothing to
 * press), the title, then the trailing marks: its [schedule], repeat, attachments and the subtask ring. A closed row is
 * muted, never struck through (the web's sidebar, owner 2026-11-24); a won't-do one shows the cross on its box.
 *
 * [expanded] is null for a task without shown subtasks, else whether they show ([onToggleExpanded]). A press on the
 * title calls [onClick]; the box calls [onCheckedChange] with the new value (the caller decides which command that is);
 * [celebrate] plays the completion moment on a box that stays unchecked (a repeating task). [swipe] adds the row's
 * swipe actions, [onAddSubtask] a "+" that opens a subtask draft under it (owner 2026-11-23, as a list row's "+"),
 * [onMore] a "⋯" button whose [menu] opens under it, [renameState] turns the title into a field
 * ([onRenameDone], [onRenameBlur]). Long-press and drag belong to the list that holds the row: no gesture here
 * consumes a long press. [cover] is the task's own cover only (an inherited list cover is not repeated here, list
 * covers spec §1) in [coverLook]; the row then carries [CoverRef].
 */
@Composable
fun TaskRow(
    title: String,
    onClick: () -> Unit,
    onCheckedChange: (Boolean) -> Unit,
    modifier: Modifier = Modifier,
    depth: Int = 1,
    done: Boolean = false,
    wontDo: Boolean = false,
    note: Boolean = false,
    priority: Priority = Priority.None,
    celebrate: Boolean = false,
    expanded: Boolean? = null,
    onToggleExpanded: () -> Unit = {},
    repeats: Boolean = false,
    attachments: Boolean = false,
    subtasks: SubtaskProgress? = null,
    schedule: String? = null,
    renameState: TextFieldState? = null,
    onRenameDone: () -> Unit = {},
    onRenameBlur: () -> Unit = {},
    swipe: TaskSwipe? = null,
    onAddSubtask: (() -> Unit)? = null,
    onMore: (() -> Unit)? = null,
    cover: CoverPhoto? = null,
    coverLook: RowCoverLook = RowCoverLook.PHOTO,
    menu: @Composable () -> Unit = {}
) {
    val colors = Dope.colors
    val name = title.ifBlank { stringResource(R.string.task_untitled) }
    val closed = done || wontDo
    val lead = (taskIndent(depth) - CheckboxOffset).coerceAtLeast(0.dp)
    val photo = cover?.takeIf { coverLook == RowCoverLook.PHOTO }
    val thumb = cover?.takeIf { coverLook == RowCoverLook.THUMBNAIL }
    val covered = if (cover != null) Modifier.semantics { coverRef = cover.ref } else Modifier
    SwipeBox(if (note || renameState != null) null else swipe, modifier.then(covered)) {
        if (photo != null) {
            Box(Modifier.matchParentSize()) {
                RowCoverPhoto(photo, if (closed) ROW_PHOTO_DONE_ALPHA else ROW_PHOTO_ALPHA)
            }
        }
        Row(Modifier.fillMaxWidth().height(TouchTarget), verticalAlignment = Alignment.CenterVertically) {
            if (expanded != null) {
                Spacer(Modifier.width((lead - ChevronWidth).coerceAtLeast(0.dp)))
                val toggle = stringResource(if (expanded) R.string.row_collapse else R.string.row_expand, name)
                Box(
                    Modifier
                        .width(ChevronWidth)
                        .fillMaxHeight()
                        .pressable(onToggleExpanded, minTouch = false, onClickLabel = toggle),
                    contentAlignment = Alignment.Center
                ) {
                    // The box keeps its touch area left of the checkbox's; the icon is drawn [TaskChevronToBox] from the
                    // checkbox's box, under the list's dot for a list's task.
                    Icon(
                        if (expanded) DopeIcons.ChevronDown else DopeIcons.ChevronRight,
                        Modifier.offset(x = ChevronWidth / 2 + CheckboxOffset - TaskChevronToBox),
                        contentDescription = toggle,
                        tint = colors.mutedForeground,
                        size = 16.dp
                    )
                }
            } else {
                Spacer(Modifier.width(lead))
            }
            if (note) {
                Box(Modifier.size(TouchTarget), contentAlignment = Alignment.Center) { NoteMark() }
            } else {
                Checkbox(
                    checked = closed,
                    onCheckedChange = onCheckedChange,
                    label = name,
                    priority = priority,
                    mark = if (wontDo) CheckMark.Cross else CheckMark.Check,
                    celebrate = celebrate
                )
            }
            if (renameState != null) {
                RowField(
                    renameState,
                    stringResource(R.string.task_title_field),
                    onRenameDone,
                    onRenameBlur,
                    Modifier.weight(1f)
                )
            } else {
                TitleArea(
                    name = name,
                    closed = closed,
                    onClick = onClick,
                    repeats = repeats,
                    attachments = attachments,
                    subtasks = subtasks,
                    schedule = schedule,
                    halo = photo != null,
                    modifier = Modifier.weight(1f)
                )
            }
            if (thumb != null) RowCoverThumb(thumb, Modifier.padding(start = 8.dp))
            if (onAddSubtask != null && renameState == null) {
                IconButton(DopeIcons.Plus, stringResource(R.string.task_add_subtask, name), onAddSubtask)
            }
            if (onMore != null && renameState == null) {
                Box(Modifier.size(TouchTarget)) {
                    IconButton(DopeIcons.MoreHorizontal, stringResource(R.string.task_more, name), onMore)
                    menu()
                }
            } else {
                Spacer(Modifier.width(8.dp))
            }
        }
    }
}

@Composable
private fun TitleArea(
    name: String,
    closed: Boolean,
    onClick: () -> Unit,
    repeats: Boolean,
    attachments: Boolean,
    subtasks: SubtaskProgress?,
    schedule: String?,
    halo: Boolean,
    modifier: Modifier
) {
    val colors = Dope.colors
    val style = if (halo) haloStyle(Dope.type.body) else Dope.type.body
    Row(
        modifier
            .fillMaxHeight()
            .pressable(onClick, minTouch = false)
            .padding(start = 8.dp),
        verticalAlignment = Alignment.CenterVertically
    ) {
        Text(
            name,
            Modifier.weight(1f),
            style = style,
            color = if (closed) colors.mutedForeground else colors.foreground,
            maxLines = 1
        )
        if (schedule != null) {
            Text(
                schedule,
                Modifier.padding(start = 8.dp),
                style = Dope.type.small,
                color = colors.mutedForeground,
                maxLines = 1
            )
        }
        if (repeats) {
            Icon(
                DopeIcons.Repeat,
                Modifier.padding(start = 8.dp),
                contentDescription = stringResource(R.string.task_repeats),
                tint = colors.mutedForeground,
                size = IconSlot
            )
        }
        if (attachments) {
            Icon(
                DopeIcons.Paperclip,
                Modifier.padding(start = 8.dp),
                contentDescription = stringResource(R.string.task_has_attachments),
                tint = colors.mutedForeground,
                size = IconSlot
            )
        }
        if (subtasks != null) {
            ProgressRing(
                subtasks.done,
                subtasks.total,
                pluralStringResource(R.plurals.task_subtasks_progress, subtasks.total, subtasks.done, subtasks.total),
                // On a photo the ring sits on a tile of the screen's ground (the web's `.cover .progress-ring`).
                Modifier.padding(start = 8.dp).then(
                    if (halo) Modifier.background(colors.background, Dope.shapes.control) else Modifier
                )
            )
        }
    }
}

/**
 * Horizontal swipe on a row ([swipe] null: none): the content slides, an action layer shows behind it (right: the brand
 * with a check, left: the secondary surface with a calendar), a tick when the threshold is crossed, the action when the
 * finger lifts past it. The offset is read in layout and draw only: a swipe recomposes nothing but its own start and end.
 */
@Composable
private fun SwipeBox(swipe: TaskSwipe?, modifier: Modifier, content: @Composable BoxScope.() -> Unit) {
    if (swipe == null) {
        Box(modifier) { content() }
        return
    }
    val colors = Dope.colors
    val motion = Dope.motion
    val haptics = rememberHaptics()
    val scope = rememberCoroutineScope()
    val reach = with(LocalDensity.current) { SwipeReach.toPx() }
    val limit = reach * 1.5f
    val current by rememberUpdatedState(swipe)
    var x by remember { mutableFloatStateOf(0f) }
    var dragging by remember { mutableStateOf(false) }
    val crossed = remember { booleanArrayOf(false) }
    val drag = rememberDraggableState { delta ->
        val next = (x + delta).coerceIn(-limit, limit)
        val over = abs(next) >= reach
        if (over != crossed[0]) {
            crossed[0] = over
            if (over) haptics.tick()
        }
        x = next
    }
    Box(
        modifier
            .draggable(
                drag,
                Orientation.Horizontal,
                onDragStarted = {
                    dragging = true
                    crossed[0] = false
                },
                onDragStopped = {
                    val end = x
                    crossed[0] = false
                    if (end >= reach) {
                        current.onRight()
                    } else if (end <= -reach) {
                        current.onLeft()
                    }
                    scope.launch {
                        animate(end, 0f, animationSpec = motion.fast()) { v, _ -> x = v }
                        dragging = false
                    }
                }
            )
            .semantics {
                customActions = listOf(
                    CustomAccessibilityAction(current.rightLabel) {
                        current.onRight()
                        true
                    },
                    CustomAccessibilityAction(current.leftLabel) {
                        current.onLeft()
                        true
                    }
                )
            }
    ) {
        if (dragging) {
            // The reveal is physical (a swipe right completes, left schedules, in either layout direction): its start and end
            // icons must not mirror with the language.
            CompositionLocalProvider(LocalLayoutDirection provides LayoutDirection.Ltr) {
                Box(
                    Modifier.matchParentSize().drawBehind {
                        val dx = x
                        if (dx > 0f) drawRect(colors.brand, size = Size(dx, size.height))
                        if (dx < 0f) drawRect(colors.secondary, Offset(size.width + dx, 0f), Size(-dx, size.height))
                    }
                ) {
                    Icon(
                        DopeIcons.Check,
                        Modifier
                            .align(Alignment.CenterStart)
                            .padding(start = 16.dp)
                            .graphicsLayer { alpha = (x / reach).coerceIn(0f, 1f) },
                        tint = colors.brandForeground
                    )
                    Icon(
                        DopeIcons.Calendar,
                        Modifier
                            .align(Alignment.CenterEnd)
                            .padding(end = 16.dp)
                            .graphicsLayer { alpha = (-x / reach).coerceIn(0f, 1f) },
                        tint = colors.secondaryForeground
                    )
                }
            }
        }
        Box(
            Modifier
                .graphicsLayer { translationX = x }
                .then(if (dragging) Modifier.background(colors.background) else Modifier)
        ) { content() }
    }
}
