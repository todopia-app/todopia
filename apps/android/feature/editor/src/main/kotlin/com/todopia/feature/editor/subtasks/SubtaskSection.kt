// The task editor's subtask section (port of web SubtaskList.svelte, spec M2c §6.3): the direct children, open first (by
// sort key) then closed, the heading counting done of all ("1/3"; won't do in neither number). A tap on a subtask
// re-targets the editor; "Add subtask" runs `task.create` under the task and keeps the focus there for the next one.
// An open subtask is reordered by a long press and a drag: the row follows the finger by a graphics layer only, a line
// shows where it would land, and the drop is one `task.move` under the same parent (the gesture writes the store once).
// A completed subtask keeps its place while its checkbox's moment plays, then glides down to the closed ones (owner
// 2026-11-23: an instant jump read as a bug); every change of order glides the same way.
package com.todopia.feature.editor.subtasks

import androidx.compose.animation.ExperimentalSharedTransitionApi
import androidx.compose.animation.animateBounds
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.detectDragGesturesAfterLongPress
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.text.input.KeyboardActionHandler
import androidx.compose.foundation.text.input.clearText
import androidx.compose.foundation.text.input.rememberTextFieldState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.LookaheadScope
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import androidx.compose.ui.zIndex
import com.todopia.feature.editor.EditorController
import com.todopia.feature.editor.R
import com.todopia.model.task.isClosed
import com.todopia.model.task.isNote
import com.todopia.model.task.isWontDo
import com.todopia.ui.COMPLETE_MS
import com.todopia.ui.CheckMark
import com.todopia.ui.Checkbox
import com.todopia.ui.DopeTextField
import com.todopia.ui.Icon
import com.todopia.ui.NoteMark
import com.todopia.ui.Text
import com.todopia.ui.TouchTarget
import com.todopia.ui.icons.DopeIcons
import com.todopia.ui.pressable
import com.todopia.ui.rememberHaptics
import com.todopia.ui.theme.Dope
import com.todopia.ui.theme.Priority
import kotlin.math.roundToInt
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import todopia.sync.v1.Task

private val RowHeight = TouchTarget

/** The checkbox's moment plus a few frames: a completed subtask holds its place this long (the Tasks screen's `LINGER_MS`). */
private const val LINGER_MS = COMPLETE_MS + 50L

@OptIn(ExperimentalSharedTransitionApi::class)
@Composable
internal fun SubtaskSection(c: EditorController, modifier: Modifier = Modifier) {
    val parent = c.taskId ?: return
    val reader = c.snapshot.reader
    val open = openChildren(reader, parent)
    val closed = doneChildren(reader, parent)
    val progress = subtaskProgress(open, closed)
    var lingering by remember { mutableStateOf(emptySet<String>()) }
    val scope = rememberCoroutineScope()
    val motionOn = Dope.motion.enabled
    // A subtask completed a moment ago stays among the open ones (in their order) until its moment has played.
    val stay = lingering.intersect(closed.mapTo(HashSet()) { it.id })
    val rows = if (stay.isEmpty()) {
        open + closed
    } else {
        val openIds = open.mapTo(HashSet()) { it.id }
        reader.childrenOf(parent).filter { it.id in openIds || it.id in stay } + closed.filter { it.id !in stay }
    }
    fun toggle(t: Task) {
        // Paused: the notice instead, and no moment held for a change that does not happen.
        if (!c.editOrSayPaused()) return
        if (!t.isClosed && motionOn) {
            lingering = lingering + t.id
            scope.launch {
                delay(LINGER_MS)
                lingering = lingering - t.id
            }
        }
        c.toggleSubtask(t.id)
    }
    val haptics = rememberHaptics()
    val rowPx = with(LocalDensity.current) { RowHeight.toPx() }
    var dragId by remember { mutableStateOf<String?>(null) }
    var dragY by remember { mutableFloatStateOf(0f) }
    val openIds = open.map { it.id }
    val drop by remember(openIds, rowPx) {
        derivedStateOf {
            dragId?.let { id ->
                val from = openIds.indexOf(id)
                resolveSubtaskDrop(openIds, id, (from + 0.5f) * rowPx + dragY, rowPx)
            }
        }
    }
    // The dragged subtask left the open rows (completed, trashed or moved elsewhere): nothing to drop.
    if (dragId != null && dragId !in openIds) dragId = null

    Column(modifier.fillMaxWidth()) {
        if (rows.isNotEmpty()) {
            Row(Modifier.padding(vertical = 4.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(
                    stringResource(R.string.subtasks),
                    color = Dope.colors.mutedForeground,
                    style = Dope.type.bodyMedium
                )
                if (progress.total > 0) {
                    Text(
                        stringResource(R.string.subtask_progress, progress.done, progress.total),
                        color = Dope.colors.mutedForeground,
                        style = Dope.type.figures
                    )
                }
            }
            Box {
                LookaheadScope {
                    Column {
                        rows.forEach { t ->
                            key(t.id) {
                                SubtaskRow(
                                    t,
                                    c,
                                    onToggle = { toggle(t) },
                                    modifier = if (motionOn) Modifier.animateBounds(this@LookaheadScope) else Modifier,
                                    dragging = dragId == t.id,
                                    dragY = { dragY },
                                    onDragStart = {
                                        dragId = t.id
                                        dragY = 0f
                                        haptics.lift()
                                    },
                                    onDrag = { dragY += it },
                                    onDragEnd = {
                                        val target = drop
                                        val id = dragId
                                        dragId = null
                                        dragY = 0f
                                        if (id != null && target != null) {
                                            haptics.confirm()
                                            c.moveSubtask(id, target.index)
                                        }
                                    },
                                    onDragCancel = {
                                        dragId = null
                                        dragY = 0f
                                    }
                                )
                            }
                        }
                    }
                }
                drop?.let { d ->
                    Box(
                        Modifier
                            .offset { IntOffset(0, (d.slot * rowPx).roundToInt() - 1) }
                            .fillMaxWidth()
                            .height(2.dp)
                            .background(Dope.colors.brand)
                    )
                }
            }
        }
        // No field to type a new one into while editing is paused.
        if (c.canEdit) AddSubtask(c)
    }
}

@Composable
private fun SubtaskRow(
    t: Task,
    c: EditorController,
    onToggle: () -> Unit,
    modifier: Modifier,
    dragging: Boolean,
    dragY: () -> Float,
    onDragStart: () -> Unit,
    onDrag: (Float) -> Unit,
    onDragEnd: () -> Unit,
    onDragCancel: () -> Unit
) {
    val closed = t.isClosed
    val wontDo = t.isWontDo
    val name = t.title.ifBlank { stringResource(R.string.subtask_untitled) }
    Row(
        modifier
            .fillMaxWidth()
            .height(RowHeight)
            .zIndex(if (dragging) 1f else 0f)
            .graphicsLayer {
                if (dragging) {
                    translationY = dragY()
                    shadowElevation = 8.dp.toPx()
                }
            }
            .alpha(if (dragging) 0.9f else 1f)
            .let { if (dragging) it.background(Dope.colors.popover, Dope.shapes.control) else it },
        verticalAlignment = Alignment.CenterVertically
    ) {
        if (t.isNote) {
            Box(Modifier.height(RowHeight).padding(horizontal = 13.dp), contentAlignment = Alignment.Center) {
                NoteMark()
            }
        } else {
            Checkbox(
                checked = closed,
                onCheckedChange = { onToggle() },
                label = when {
                    wontDo -> stringResource(R.string.reopen_task, name)
                    closed -> stringResource(R.string.uncomplete_task, name)
                    else -> stringResource(R.string.complete_task, name)
                },
                priority = Priority.entries.getOrElse(t.priority) { Priority.None },
                mark = if (wontDo) CheckMark.Cross else CheckMark.Check
            )
        }
        Box(
            Modifier
                .weight(1f)
                .height(RowHeight)
                .pressable({ c.openTask(t.id) }, Dope.shapes.control, minTouch = false)
                // Only an open subtask drags, and none while editing is paused; a plain tap still opens it.
                .let { m ->
                    if (closed || !c.canEdit) {
                        m
                    } else {
                        m.pointerInput(t.id) {
                            detectDragGesturesAfterLongPress(
                                onDragStart = { onDragStart() },
                                onDrag = { change, amount ->
                                    change.consume()
                                    onDrag(amount.y)
                                },
                                onDragEnd = onDragEnd,
                                onDragCancel = onDragCancel
                            )
                        }
                    }
                }
                .padding(horizontal = 8.dp),
            contentAlignment = Alignment.CenterStart
        ) {
            Text(name, color = if (closed) Dope.colors.mutedForeground else Dope.colors.foreground, maxLines = 1)
        }
    }
}

@Composable
private fun AddSubtask(c: EditorController) {
    val field = rememberTextFieldState()
    Row(Modifier.fillMaxWidth().height(RowHeight), verticalAlignment = Alignment.CenterVertically) {
        Box(Modifier.height(RowHeight).padding(horizontal = 13.dp), contentAlignment = Alignment.Center) {
            Icon(DopeIcons.Plus, tint = Dope.colors.mutedForeground, size = 16.dp)
        }
        DopeTextField(
            field,
            stringResource(R.string.subtask_add),
            Modifier.weight(1f),
            placeholder = stringResource(R.string.subtask_add),
            bare = true,
            keyboardOptions = KeyboardOptions(
                capitalization = KeyboardCapitalization.Sentences,
                imeAction = ImeAction.Done
            ),
            // Done adds it and keeps the focus here for the next one.
            onSubmit = KeyboardActionHandler { if (c.addSubtask(field.text.toString())) field.clearText() }
        )
    }
}
