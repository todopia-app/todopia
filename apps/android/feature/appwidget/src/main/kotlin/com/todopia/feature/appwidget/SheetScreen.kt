// No web twin: the Calendar widget's sheet (spec 2026-11-25 §5): a sheet at the bottom of a transparent window over the home
// screen, in the widget's theme: the checkbox, the title and "Open in app" (or, adding a task, a title field), the day with
// its arrows, the mini timeline, the quick shifts, the All day switch and Delete. A tap above it closes it; its handle pulls
// it up to the whole screen and down to close.
package com.todopia.feature.appwidget

import android.os.SystemClock
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.SizeTransform
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.animate
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.Orientation
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.gestures.draggable
import androidx.compose.foundation.gestures.rememberDraggableState
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBars
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.text.input.TextFieldState
import androidx.compose.foundation.text.input.rememberTextFieldState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.layout
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.CustomAccessibilityAction
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.customActions
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.onClick
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import com.todopia.core.DayStyle
import com.todopia.core.formatDay
import com.todopia.core.parseIsoDate
import com.todopia.model.repeat.DeleteScope
import com.todopia.ui.CheckMark
import com.todopia.ui.Checkbox
import com.todopia.ui.Chip
import com.todopia.ui.DopeTextField
import com.todopia.ui.Icon
import com.todopia.ui.IconButton
import com.todopia.ui.Text
import com.todopia.ui.TouchTarget
import com.todopia.ui.icons.DopeIcons
import com.todopia.ui.moment.MomentLayer
import com.todopia.ui.pressable
import com.todopia.ui.sound.CompletionPlayer
import com.todopia.ui.theme.Dope
import com.todopia.ui.theme.DopeTheme
import com.todopia.ui.theme.ThemeId
import java.util.Locale
import kotlin.math.roundToInt
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch

/**
 * The sheet of [state]. [hour12] is the device's clock until the store's preference arrives; [onClose] ends the window,
 * [onOpen] opens the task in the app (and ends the window). The edits run in [edits] (the app's main scope in the
 * window): one tapped while a cold process still hydrates the store is written even if the sheet is closed before. A
 * completion plays the theme's moment over the sheet and its voice on [sound] (the app's own player stays silent while
 * the app is not on screen).
 */
@Composable
internal fun SheetScreen(
    state: SheetState,
    hour12: Boolean,
    locale: Locale,
    onClose: () -> Unit,
    onOpen: (taskId: String, occurrence: String?) -> Unit,
    edits: CoroutineScope? = null,
    sound: CompletionPlayer? = null
) {
    val data = state.data
    val composition = rememberCoroutineScope()
    val scope = edits ?: composition
    val act: Act = { block -> scope.launch { state.block() } }
    val theme = data?.theme ?: ThemeId.byId(state.seed.theme) ?: ThemeId.Light
    // Once, however the first read and the first frame interleave.
    LaunchedEffect(state) {
        snapshotFlow { state.gone }.first { it }
        onClose()
    }
    // While paused the sheet asks again now and then: access back (the entitlement synced) clears the notice.
    LaunchedEffect(state, state.paused) {
        while (state.paused) {
            delay(ACCESS_RECHECK_MS)
            state.recheckAccess()
        }
    }
    val voice = data?.voice
    LaunchedEffect(sound, voice) { if (sound != null && voice != null) sound.prepare(voice) }
    // The voice at the tap (the moment follows the store's answer): a completion never waits for its sound.
    // None while editing is paused: the tap changes nothing.
    val completed: () -> Unit = {
        if (state.canEdit) state.data?.voice?.let { sound?.play(it, SystemClock.uptimeMillis()) }
    }
    DopeTheme(theme) {
        val colors = Dope.colors
        val density = LocalDensity.current
        val enter = remember { Animatable(0f) }
        LaunchedEffect(Unit) { enter.animateTo(1f, tween(ENTER_MS)) }
        val closeLabel = stringResource(R.string.sheet_close)
        // Its handle or header pulls it: up to the whole screen, down back to half, then off (it closes).
        val drag = remember { SheetDrag() }
        val restPx = with(density) { TIMELINE_HEIGHT.toPx() }
        val topPx = WindowInsets.statusBars.getTop(density) + with(density) { FULL_TOP.toPx() }
        // The screen's height and the sheet's besides its timeline, whichever is measured first.
        val room = remember { Room() }
        val refit = { if (room.screen > 0f) drag.maxGrow = room.screen - topPx - room.chrome - restPx }
        val dismissPx = with(density) { DISMISS_DRAG.toPx() }
        val expandPx = with(density) { EXPAND_DRAG.toPx() }
        val flingPx = with(density) { DISMISS_FLING.toPx() }
        val pull = Modifier.draggable(
            state = rememberDraggableState(drag::drag),
            orientation = Orientation.Vertical,
            onDragStopped = { velocity ->
                when (drag.release(velocity, dismissPx, expandPx, flingPx)) {
                    SheetStop.CLOSED -> onClose()
                    SheetStop.FULL -> drag.settleTo(drag.maxGrow)
                    SheetStop.HALF -> drag.settleTo(0f)
                }
            }
        )
        var confirming by remember { mutableStateOf(false) }
        // Another task picked on the timeline drops a delete question that was asked about the previous one.
        LaunchedEffect(data?.task?.id, data?.task?.occurrence) { confirming = false }
        MomentLayer(
            Modifier.fillMaxSize().onSizeChanged {
                room.screen = it.height.toFloat()
                refit()
            }
        ) {
            Box(
                Modifier
                    .fillMaxSize()
                    .graphicsLayer { alpha = enter.value }
                    .background(colors.scrim)
                    .clickable(remember { MutableInteractionSource() }, indication = null, onClick = onClose)
                    .semantics { contentDescription = closeLabel }
            )
            Column(
                Modifier
                    .align(Alignment.BottomCenter)
                    .fillMaxWidth()
                    .graphicsLayer { translationY = (1f - enter.value) * size.height + drag.pulled }
                    // The timeline may grow until the sheet's top meets the status bar.
                    .onSizeChanged {
                        // The timeline's height as its layout rounded it: the chrome stays put while the sheet moves.
                        room.chrome = (it.height - (restPx + drag.grow).roundToInt()).toFloat()
                        refit()
                    }
                    .clip(RoundedCornerShape(topStart = Dope.shapes.radiusPanel, topEnd = Dope.shapes.radiusPanel))
                    .background(colors.popover)
                    // The sheet itself takes its taps (only the scrim above closes), with no semantics of its own: a
                    // clickable here would merge the whole sheet into one node for TalkBack.
                    .pointerInput(Unit) { detectTapGestures { } }
                    .navigationBarsPadding()
                    .imePadding()
                    .padding(bottom = 12.dp)
                    .testTag(SHEET_TAG)
            ) {
                val subject = state.subject
                Column(pull) {
                    Handle(closeLabel, onClose, drag)
                    // A new task that could not be saved: the notice below instead of a title field.
                    if (state.creating && !state.paused) {
                        CreateHeader(act, onClose)
                    } else if (subject != null) {
                        TaskHeader(state, subject, act, onOpen, completed)
                    }
                }
                if (state.paused) PausedNotice()
                if (subject != null) {
                    DayRow(subject, data?.hour12 ?: hour12, locale, act)
                    SheetTimeline(
                        others = data?.others.orEmpty(),
                        nowMin = data?.nowMin,
                        hour12 = data?.hour12 ?: hour12,
                        slot = subject.slot,
                        look = subject.look,
                        onCommit = { slot -> act { commitSlot(slot) } },
                        onSelect = { item -> act { select(item.taskId, item.occurrence) } },
                        onToggle = { toggle(subject, act, completed) }.takeIf { !state.creating },
                        onToggleOther = { item ->
                            if (item.mark == RowMark.OPEN) completed()
                            act { toggleOther(item.key) }
                        },
                        modifier = Modifier
                            .fillMaxWidth()
                            // Read at layout only: a drag of the sheet re-measures the timeline, it composes nothing.
                            .layout { measurable, constraints ->
                                val height = (restPx + drag.grow).roundToInt()
                                val placeable = measurable.measure(
                                    constraints.copy(minHeight = height, maxHeight = height)
                                )
                                layout(placeable.width, height) { placeable.place(0, 0) }
                            }
                    )
                    // The question rises in place of the shifts and the sheet's height follows it.
                    AnimatedContent(
                        targetState = confirming,
                        transitionSpec = {
                            (fadeIn(tween(QUESTION_IN_MS)) + slideInVertically(tween(QUESTION_IN_MS)) { it / RISE })
                                .togetherWith(fadeOut(tween(QUESTION_OUT_MS)))
                                .using(SizeTransform(clip = false))
                        },
                        label = "delete question"
                    ) { asking ->
                        if (asking) {
                            DeleteQuestion(
                                title = subject.look.title,
                                repeats = state.repeats,
                                onCancel = { confirming = false },
                                onDelete = { scope -> act { delete(scope) } }
                            )
                        } else {
                            Shifts(subject, act, onDelete = { confirming = true }.takeIf { !state.creating })
                        }
                    }
                }
            }
        }
    }
}

/**
 * The sheet's handle: it pulls the sheet up and down (with the header, [SheetScreen]); TalkBack closes the sheet from it
 * and expands or collapses it by its actions.
 */
@Composable
private fun Handle(closeLabel: String, onClose: () -> Unit, drag: SheetDrag) {
    val expand = stringResource(R.string.sheet_expand)
    val collapse = stringResource(R.string.sheet_collapse)
    val full = drag.full
    Box(
        Modifier
            .fillMaxWidth()
            .height(HANDLE_ZONE)
            .testTag(HANDLE_TAG)
            .semantics {
                contentDescription = closeLabel
                onClick(closeLabel) {
                    onClose()
                    true
                }
                customActions = listOf(
                    if (full) {
                        CustomAccessibilityAction(collapse) {
                            drag.snap(false)
                            true
                        }
                    } else {
                        CustomAccessibilityAction(expand) {
                            drag.snap(true)
                            true
                        }
                    }
                )
            },
        contentAlignment = Alignment.Center
    ) {
        Box(
            Modifier
                .size(width = 36.dp, height = 4.dp)
                .clip(CircleShape)
                .background(Dope.colors.border)
        )
    }
}

@Composable
private fun TaskHeader(
    state: SheetState,
    subject: Subject,
    act: Act,
    onOpen: (String, String?) -> Unit,
    completed: () -> Unit
) {
    val title = subject.look.title
    val checkLabel = stringResource(
        if (subject.mark ==
            RowMark.OPEN
        ) {
            R.string.widget_complete
        } else {
            R.string.widget_reopen
        },
        title
    )
    Row(Modifier.fillMaxWidth().padding(start = 4.dp, end = 4.dp), verticalAlignment = Alignment.CenterVertically) {
        Checkbox(
            checked = subject.mark != RowMark.OPEN,
            onCheckedChange = { toggle(subject, act, completed) },
            label = checkLabel,
            priority = subject.priority,
            mark = if (subject.mark == RowMark.WONT_DO) CheckMark.Cross else CheckMark.Check
        )
        Text(
            title,
            Modifier.weight(1f).padding(horizontal = 4.dp),
            style = Dope.type.cardTitle,
            color = Dope.colors.foreground,
            maxLines = 2
        )
        IconButton(
            icon = DopeIcons.Maximize2,
            label = stringResource(R.string.sheet_open),
            onClick = { state.taskId?.let { onOpen(it, state.occurrence) } }
        )
    }
}

@Composable
private fun CreateHeader(act: Act, onCreated: () -> Unit) {
    val title: TextFieldState = rememberTextFieldState()
    val focus = remember { FocusRequester() }
    LaunchedEffect(Unit) { focus.requestFocus() }
    val label = stringResource(R.string.sheet_new_title)
    fun submit() = act { if (create(title.text.toString())) onCreated() }
    Row(
        Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 4.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp)
    ) {
        DopeTextField(
            state = title,
            label = label,
            placeholder = label,
            modifier = Modifier.weight(1f).focusRequester(focus),
            keyboardOptions = KeyboardOptions(imeAction = ImeAction.Done),
            onSubmit = { submit() }
        )
        Chip(onClick = { submit() }) { Text(stringResource(R.string.sheet_add)) }
    }
}

@Composable
private fun DayRow(subject: Subject, hour12: Boolean, locale: Locale, act: Act) {
    val date = parseIsoDate(subject.dayIso)
    val day = date?.let { formatDay(it, DayStyle.CHIP, locale) }.orEmpty()
    val time =
        subject.slot?.let { time(it, hour12) } ?: if (subject.allDay) stringResource(R.string.sheet_all_day) else ""
    Row(Modifier.fillMaxWidth().padding(horizontal = 4.dp), verticalAlignment = Alignment.CenterVertically) {
        IconButton(
            icon = DopeIcons.ChevronLeft,
            label = stringResource(R.string.sheet_prev_day),
            onClick = { act { stepDay(-1) } }
        )
        Text(
            if (time.isEmpty()) day else "$day · $time",
            Modifier.weight(1f),
            style = Dope.type.bodyMedium,
            color = Dope.colors.foreground,
            textAlign = TextAlign.Center,
            maxLines = 1
        )
        IconButton(
            icon = DopeIcons.ChevronRight,
            label = stringResource(R.string.sheet_next_day),
            onClick = { act { stepDay(1) } }
        )
    }
}

/** Editing is paused on the account (billing spec): said once an edit was refused, read aloud by TalkBack. */
@Composable
private fun PausedNotice() {
    Text(
        stringResource(R.string.sheet_editing_paused),
        Modifier
            .fillMaxWidth()
            .padding(horizontal = 16.dp, vertical = 8.dp)
            .semantics { liveRegion = LiveRegionMode.Polite },
        color = Dope.colors.mutedForeground
    )
}

/** The sheet's box (in its header and on the task's card): completes or reopens the task; a completion plays its voice. */
private fun toggle(subject: Subject, act: Act, completed: () -> Unit) {
    if (subject.mark == RowMark.OPEN) completed()
    act { toggleDone() }
}

/** The quick shifts and the All day switch, and Delete at the end ([onDelete] null: a new task, nothing to delete). */
@Composable
private fun Shifts(subject: Subject, act: Act, onDelete: (() -> Unit)?) {
    Row(Modifier.fillMaxWidth().padding(start = 12.dp, end = 4.dp), verticalAlignment = Alignment.Bottom) {
        FlowRow(
            Modifier.weight(1f).padding(vertical = 8.dp),
            horizontalArrangement = Arrangement.spacedBy(8.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp)
        ) {
            if (!subject.allDay) {
                for ((minutes, label) in SHIFTS) {
                    Chip(onClick = { act { shift(minutes) } }) { Text(stringResource(label)) }
                }
            }
            Chip(onClick = { act { setAllDay(!subject.allDay) } }, selected = subject.allDay) {
                Text(stringResource(R.string.sheet_all_day))
            }
        }
        if (onDelete != null) {
            IconButton(
                icon = DopeIcons.Trash2,
                label = stringResource(R.string.sheet_delete),
                onClick = onDelete,
                modifier = Modifier.testTag(DELETE_TAG)
            )
        }
    }
}

/**
 * Delete's question in place of the shifts, a card of its own: a plain task is deleted on [onDelete] with no scope
 * (Cancel and a red Delete side by side); an occurrence of a repeating one asks which occurrences, the app's three
 * answers one under another as its dialog shows them.
 */
@Composable
private fun DeleteQuestion(title: String, repeats: Boolean, onCancel: () -> Unit, onDelete: (DeleteScope?) -> Unit) {
    val colors = Dope.colors
    val shapes = Dope.shapes
    Column(
        Modifier
            .fillMaxWidth()
            .padding(horizontal = 12.dp, vertical = 8.dp)
            .background(colors.background, shapes.xl)
            .border(1.dp, colors.border, shapes.xl)
            .padding(12.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp)
    ) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            Box(
                Modifier.size(32.dp).background(colors.destructive.copy(alpha = ICON_WASH), CircleShape),
                contentAlignment = Alignment.Center
            ) {
                Icon(DopeIcons.Trash2, tint = colors.destructive)
            }
            Column(Modifier.weight(1f)) {
                Text(
                    stringResource(R.string.sheet_delete_title, title),
                    style = Dope.type.bodyMedium,
                    color = colors.foreground,
                    maxLines = 2
                )
                if (repeats) {
                    Text(
                        stringResource(R.string.sheet_delete_repeats),
                        style = Dope.type.small,
                        color = colors.mutedForeground
                    )
                }
            }
        }
        val cancel = stringResource(R.string.sheet_cancel)
        if (repeats) {
            for ((scope, label) in REPEAT_ANSWERS) {
                Answer(stringResource(label), colors.secondary, colors.destructive, Modifier.fillMaxWidth()) {
                    onDelete(scope)
                }
            }
            Answer(cancel, Color.Transparent, colors.mutedForeground, Modifier.fillMaxWidth(), onCancel)
        } else {
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Answer(cancel, colors.secondary, colors.foreground, Modifier.weight(1f), onCancel)
                Answer(
                    stringResource(R.string.sheet_delete_confirm),
                    colors.destructive,
                    colors.destructiveForeground,
                    Modifier.weight(1f)
                ) { onDelete(null) }
            }
        }
    }
}

/** One answer of the delete question: a 44 dp button filled with [fill], its words in [ink]. */
@Composable
private fun Answer(text: String, fill: Color, ink: Color, modifier: Modifier, onClick: () -> Unit) {
    val shape = Dope.shapes.control
    Box(
        modifier
            .height(TouchTarget)
            .background(fill, shape)
            .pressable(onClick, shape),
        contentAlignment = Alignment.Center
    ) {
        Text(text, style = Dope.type.bodyMedium, color = ink, maxLines = 1)
    }
}

/** Settles a released sheet at [target] (its timeline's growth), from wherever the finger left it. */
private suspend fun SheetDrag.settleTo(target: Float) {
    val fromGrow = grow
    val fromPulled = pulled
    try {
        animate(0f, 1f, animationSpec = tween(SETTLE_MS)) { t, _ ->
            settle(fromGrow + (target - fromGrow) * t, fromPulled * (1f - t))
        }
    } finally {
        settled()
    }
}

/** What the sheet's height may grow into: the screen's height and the sheet's own besides its timeline (px). */
private class Room(var screen: Float = 0f, var chrome: Float = 0f)

/** Starts one of the sheet's edits (they run one at a time in [SheetState]). */
private typealias Act = (suspend SheetState.() -> Unit) -> Unit

private val SHIFTS = listOf(
    -60 to R.string.sheet_minus_hour,
    -15 to R.string.sheet_minus_quarter,
    15 to R.string.sheet_plus_quarter,
    60 to R.string.sheet_plus_hour
)

internal const val SHEET_TAG = "widget_sheet"
internal const val HANDLE_TAG = "widget_sheet_handle"
internal const val DELETE_TAG = "widget_sheet_delete"
private val HANDLE_ZONE = 24.dp
private val DISMISS_DRAG = 96.dp
private val EXPAND_DRAG = 72.dp
private val FULL_TOP = 8.dp
private const val SETTLE_MS = 220

/** How often a paused sheet asks whether editing is back. */
private const val ACCESS_RECHECK_MS = 5_000L
private const val QUESTION_IN_MS = 200
private const val QUESTION_OUT_MS = 90
private const val RISE = 3
private const val ICON_WASH = 0.12f
private val REPEAT_ANSWERS = listOf(
    DeleteScope.THIS to R.string.sheet_delete_this,
    DeleteScope.FUTURE to R.string.sheet_delete_future,
    DeleteScope.UNFINISHED to R.string.sheet_delete_unfinished
)
private val DISMISS_FLING = 1200.dp
private val TIMELINE_HEIGHT = 280.dp
private const val ENTER_MS = 220
