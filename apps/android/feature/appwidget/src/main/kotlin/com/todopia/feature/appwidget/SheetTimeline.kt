// No web twin: the Calendar sheet's mini timeline (spec 2026-11-25 §5): one day's hours, its other items faded as context and
// the task's card, which the finger moves by its body and stretches by its top and bottom grips. A card tall enough has its
// box, which completes or reopens its task where it is. The card's ghost follows the
// finger on the 15-minute grid (a haptic tick per step) and scrolls the day near the timeline's edges; the drop is one
// [onCommit] (apps/android invariant 7: gestures write once, on the drop).
package com.todopia.feature.appwidget

import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.gestures.awaitVerticalTouchSlopOrCancellation
import androidx.compose.foundation.gestures.scrollBy
import androidx.compose.foundation.gestures.verticalDrag
import androidx.compose.foundation.gestures.waitForUpOrCancellation
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.layout
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.CustomAccessibilityAction
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.customActions
import androidx.compose.ui.semantics.onClick
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import com.todopia.core.formatHour
import com.todopia.core.formatTimeRange
import com.todopia.ui.CheckMark
import com.todopia.ui.Checkbox
import com.todopia.ui.Text
import com.todopia.ui.rememberHaptics
import com.todopia.ui.theme.Dope
import com.todopia.ui.theme.ListHue
import com.todopia.ui.theme.LocalColors
import com.todopia.ui.theme.Priority
import kotlin.math.abs
import kotlin.math.roundToInt
import kotlinx.coroutines.isActive

/** How the task's card looks on the timeline, and its box: open, done or won't do, the priority colouring an open one. */
internal data class CardLook(
    val title: String,
    val hue: ListHue,
    val fade: Float,
    val mark: RowMark = RowMark.OPEN,
    val priority: Priority = Priority.None
)

/** A card's box: its state, the priority colouring an open one, its accessible name and its tap. */
internal class CardBox(val mark: RowMark, val priority: Priority, val label: String, val onToggle: () -> Unit)

/**
 * The timeline of a day: [others] its other items, [nowMin] the now line (today only), the labels on a 12-hour clock with
 * [hour12]. [slot] is the task's (or the draft's) time when it can be moved there, null when it cannot (an all-day task,
 * one over midnight): the day is then context only. [onCommit] receives the dropped slot, or an accessibility action's.
 * [onToggle] is the task's box (null: a new task's draft has none), [onToggleOther] another card's.
 */
@Composable
internal fun SheetTimeline(
    others: List<SheetItem>,
    nowMin: Int?,
    hour12: Boolean,
    slot: Slot?,
    look: CardLook,
    onCommit: (Slot) -> Unit,
    onSelect: (SheetItem) -> Unit,
    modifier: Modifier = Modifier,
    onToggle: (() -> Unit)? = null,
    onToggleOther: (SheetItem) -> Unit = {}
) {
    val density = LocalDensity.current
    val pxPerMin = with(density) { HOUR.toPx() } / MINUTES_PER_HOUR
    val scroll = rememberScrollState()
    val drag = remember { TimelineDrag() }
    val haptics = rememberHaptics()
    var viewport by remember { mutableIntStateOf(0) }

    // Opens on the task (a third down the view), on now, or at eight; later a shift that takes the card out of view follows
    // it. The view's height alone changing (the sheet pulled up or down) scrolls nothing.
    LaunchedEffect(viewport, slot) {
        if (viewport == 0 || drag.grip != null || (drag.placed && slot == drag.followed)) return@LaunchedEffect
        drag.followed = slot
        val focus = slot?.startMin ?: nowMin ?: DEFAULT_START_HOUR * MINUTES_PER_HOUR
        val top = focus * pxPerMin
        val bottom = (slot?.endMin ?: focus) * pxPerMin
        val visible = top >= scroll.value && bottom <= scroll.value + viewport
        if (!drag.placed || !visible) {
            val target = (top - viewport / FOCUS_FRACTION).roundToInt().coerceIn(0, scroll.maxValue)
            if (drag.placed) scroll.animateScrollTo(target) else scroll.scrollTo(target)
            drag.placed = true
        }
    }

    // While a grip is held, the day scrolls under a finger near the timeline's edge; the ghost keeps up with the scroll.
    LaunchedEffect(drag.grip) {
        if (drag.grip == null) return@LaunchedEffect
        val edge = with(density) { EDGE.toPx() }
        val speed = with(density) { MAX_SPEED.toPx() }
        while (isActive) {
            withFrameNanos { }
            val y = drag.viewportY
            val v = when {
                y < edge -> -(edge - y) / edge * speed
                y > viewport - edge -> (y - (viewport - edge)) / edge * speed
                else -> 0f
            }
            if (v != 0f && scroll.scrollBy(v) != 0f) drag.follow(scroll.value, pxPerMin, haptics::tick)
        }
    }

    val geometry = rememberGeometry(pxPerMin)
    val current by rememberUpdatedState(slot)
    val commit by rememberUpdatedState(onCommit)
    val select by rememberUpdatedState(onSelect)
    val items by rememberUpdatedState(others)
    Box(
        modifier
            .onSizeChanged { viewport = it.height }
            .verticalScroll(scroll)
            .testTag(TIMELINE_TAG)
            // One detector on the day (not on the moving card): it hit-tests the card and its grips at the touch-down and
            // follows the finger from there, so the card stays under the finger (no slop lost, no coordinates moving).
            .onSizeChanged { geometry.width = it.width.toFloat() }
            .pointerInput(Unit) {
                awaitEachGesture {
                    val down = awaitFirstDown(requireUnconsumed = false)
                    val held = current
                    val grip = held?.let { geometry.gripAt(it, down.position.x, down.position.y) }
                    if (held == null || grip == null) {
                        // Not the task: a tap (no scroll took the finger) on another card of the day moves the sheet there.
                        val up = waitForUpOrCancellation() ?: return@awaitEachGesture
                        geometry.itemAt(items, up.position.x, up.position.y)?.let {
                            haptics.tick()
                            select(it)
                        }
                        return@awaitEachGesture
                    }
                    val moved = awaitVerticalTouchSlopOrCancellation(down.id) { change, _ -> change.consume() }
                        ?: return@awaitEachGesture
                    drag.start(held, grip, down.position.y, scroll.value)
                    haptics.lift()
                    drag.move(moved.position.y, scroll.value, pxPerMin, haptics::tick)
                    val ended = verticalDrag(moved.id) { change ->
                        change.consume()
                        drag.move(change.position.y, scroll.value, pxPerMin, haptics::tick)
                    }
                    val end = drag.finish()
                    if (ended && end != null && end != held) {
                        haptics.confirm()
                        commit(end)
                    }
                }
            }
    ) {
        Hours(hour12)
        Box(Modifier.fillMaxWidth().height(HOUR * DAY_HOURS).padding(start = GUTTER, end = CARD_END)) {
            for (item in others) {
                key(item.key) {
                    Placed(item.slot, pxPerMin, left = item.left) {
                        // Faded on an opaque backing: a later cascade column covers the cards under it, as in the calendar.
                        val shape = RoundedCornerShape(Dope.shapes.radiusCalendarCard)
                        Box(
                            Modifier
                                .fillMaxSize()
                                .background(Dope.colors.background, shape)
                                // TalkBack's way to the same tap the day's detector reads.
                                .semantics(mergeDescendants = true) {
                                    role = Role.Button
                                    onClick {
                                        select(item)
                                        true
                                    }
                                }
                        ) {
                            SheetCard(
                                item.title,
                                time(item.slot, hour12),
                                item.hue,
                                item.fade * CONTEXT_FADE,
                                Modifier.fillMaxSize(),
                                box = if (fitsBox(item.slot)) {
                                    CardBox(item.mark, item.priority, checkLabel(item.mark, item.title)) {
                                        onToggleOther(item)
                                    }
                                } else {
                                    null
                                }
                            )
                        }
                    }
                }
            }
            nowMin?.let { NowLine(it, pxPerMin) }
            if (slot != null) {
                TaskCard(slot, look, hour12, pxPerMin, drag, geometry, onCommit, onToggle)
            }
        }
    }
}

/** The task's card with its grips, at its ghost while held (the day's detector moves it). */
@Composable
private fun BoxScope.TaskCard(
    slot: Slot,
    look: CardLook,
    hour12: Boolean,
    pxPerMin: Float,
    drag: TimelineDrag,
    geometry: TimelineGeometry,
    onCommit: (Slot) -> Unit,
    onToggle: (() -> Unit)?
) {
    val shown = drag.ghost ?: slot
    val box = onToggle?.takeIf { fitsBox(shown) }?.let {
        CardBox(look.mark, look.priority, checkLabel(look.mark, look.title), it)
    }
    val labels = Labels(
        earlier = stringResource(R.string.sheet_earlier),
        later = stringResource(R.string.sheet_later),
        longer = stringResource(R.string.sheet_longer),
        shorter = stringResource(R.string.sheet_shorter),
        startGrip = stringResource(R.string.sheet_start_grip),
        endGrip = stringResource(R.string.sheet_end_grip)
    )
    val actions = listOfNotNull(
        SheetEdits.shifted(slot, -STEP)?.let {
            CustomAccessibilityAction(labels.earlier) {
                onCommit(it)
                true
            }
        },
        SheetEdits.shifted(slot, STEP)?.let {
            CustomAccessibilityAction(labels.later) {
                onCommit(it)
                true
            }
        },
        SheetEdits.stretched(slot, STEP)?.let {
            CustomAccessibilityAction(labels.longer) {
                onCommit(it)
                true
            }
        },
        SheetEdits.stretched(slot, -STEP)?.let {
            CustomAccessibilityAction(labels.shorter) {
                onCommit(it)
                true
            }
        }
    )
    val density = LocalDensity.current
    // The grips sit where the detector finds them: astride the edges, or outside a short card.
    val inset = with(density) { geometry.inset(shown).toDp() }
    Placed(shown, pxPerMin, lifted = drag.grip != null) {
        SheetCard(
            look.title,
            time(shown, hour12),
            look.hue,
            look.fade,
            Modifier
                .fillMaxSize()
                .testTag(CARD_TAG)
                .semantics { customActions = actions },
            box = box
        )
        GripHandle(
            Modifier.align(Alignment.TopCenter).offset(y = inset - GRIP_HALF * 2),
            labels.startGrip,
            START_TAG
        )
        GripHandle(
            Modifier.align(Alignment.BottomCenter).offset(y = GRIP_HALF * 2 - inset),
            labels.endGrip,
            END_TAG
        )
    }
}

/**
 * A box at [slot]'s minutes (at least a quarter hour tall, so a short task stays a target), from [left] (a fraction of the
 * day's width: a cascade column) to the right edge.
 */
@Composable
private fun Placed(
    slot: Slot,
    pxPerMin: Float,
    lifted: Boolean = false,
    left: Float = 0f,
    content: @Composable BoxScope.() -> Unit
) {
    val density = LocalDensity.current
    val height = with(density) { (maxOf(slot.length, MIN_SHOWN) * pxPerMin).toDp() } - CARD_GAP
    Box(
        Modifier
            .offset { IntOffset(0, (slot.startMin * pxPerMin).roundToInt()) }
            .layout { measurable, constraints ->
                val x = (constraints.maxWidth * left).roundToInt()
                val width = constraints.maxWidth - x
                val placeable = measurable.measure(constraints.copy(minWidth = width, maxWidth = width))
                layout(constraints.maxWidth, placeable.height) { placeable.place(x, 0) }
            }
            .height(height)
            .graphicsLayer {
                if (lifted) {
                    scaleX = LIFT_SCALE
                    scaleY = LIFT_SCALE
                    shadowElevation = LIFT_SHADOW.toPx()
                }
            },
        content = content
    )
}

/**
 * A calendar card: the list's card fill (`--pop-<hue>-card`), its ink for the edge, the title over the time in the card
 * inks (the app's) when it fits, and its [box] before them (the theme's moment plays over the sheet when it completes the task).
 */
@Composable
internal fun SheetCard(
    title: String,
    time: String,
    hue: ListHue,
    fade: Float,
    modifier: Modifier = Modifier,
    box: CardBox? = null
) {
    val colors = Dope.colors
    val shapes = Dope.shapes
    val palette = colors.hue(hue)
    val shape = RoundedCornerShape(shapes.radiusCalendarCard)
    Row(modifier.alpha(fade).clip(shape).background(palette.card, shape)) {
        if (shapes.cardEdge > 0.dp) Box(Modifier.width(EDGE_W).fillMaxHeight().background(palette.ink))
        if (box != null) {
            // A checked box in the card's colours (`--card-check`: Neon's lit cards take a dark box).
            CompositionLocalProvider(LocalColors provides colors.onCard) {
                Checkbox(
                    checked = box.mark != RowMark.OPEN,
                    onCheckedChange = { box.onToggle() },
                    label = box.label,
                    modifier = Modifier.padding(start = CHECK_START, top = CHECK_TOP).size(CHECK_HIT),
                    priority = box.priority,
                    mark = if (box.mark == RowMark.WONT_DO) CheckMark.Cross else CheckMark.Check,
                    boxSize = CHECK_BOX
                )
            }
        }
        Column(Modifier.padding(start = if (box == null) 8.dp else 2.dp, end = 8.dp, top = 4.dp, bottom = 4.dp)) {
            Text(title, style = Dope.type.small, color = colors.cardText, maxLines = 1)
            Text(time, style = Dope.type.small, color = colors.cardTextMuted, maxLines = 1)
        }
    }
}

@Composable
private fun GripHandle(modifier: Modifier, label: String, tag: String) {
    val colors = Dope.colors
    Box(
        modifier
            .size(width = GRIP_W, height = GRIP_HALF * 2)
            .testTag(tag)
            .semantics { contentDescription = label },
        contentAlignment = Alignment.Center
    ) {
        Box(
            Modifier
                .size(width = GRIP_BAR_W, height = GRIP_BAR_H)
                .clip(CircleShape)
                .background(colors.foreground.copy(alpha = GRIP_ALPHA))
        )
    }
}

/** The hour lines and the gutter's labels. */
@Composable
private fun Hours(hour12: Boolean) {
    val colors = Dope.colors
    Column(Modifier.fillMaxWidth()) {
        for (hour in 0 until DAY_HOURS) {
            Row(Modifier.fillMaxWidth().height(HOUR)) {
                Text(
                    formatHour(hour, hour12),
                    Modifier.width(GUTTER).padding(end = 8.dp),
                    style = Dope.type.small,
                    color = colors.mutedForeground,
                    textAlign = TextAlign.End,
                    maxLines = 1
                )
                Box(Modifier.weight(1f).height(1.dp).background(colors.border))
            }
        }
    }
}

@Composable
private fun NowLine(minute: Int, pxPerMin: Float) {
    val ink = Dope.colors.brandLine
    val label = stringResource(R.string.widget_cal_now)
    Box(
        Modifier
            .offset { IntOffset(0, (minute * pxPerMin).roundToInt() - NOW_HALF.roundToPx()) }
            .fillMaxWidth()
            .height(NOW_HALF * 2)
            .semantics { contentDescription = label },
        contentAlignment = Alignment.CenterStart
    ) {
        Box(Modifier.fillMaxWidth().height(2.dp).background(ink.copy(alpha = ink.alpha * NOW_ALPHA)))
        Box(Modifier.size(NOW_HALF * 2).clip(CircleShape).background(ink))
    }
}

/** A card's box's accessible name: complete an open task, reopen a closed one. */
@Composable
private fun checkLabel(mark: RowMark, title: String): String =
    stringResource(if (mark == RowMark.OPEN) R.string.widget_complete else R.string.widget_reopen, title)

/** Whether a card at [slot] is tall enough for its box (a short one shows its title only). */
internal fun fitsBox(slot: Slot): Boolean =
    HOUR * (maxOf(slot.length, MIN_SHOWN) / MINUTES_PER_HOUR.toFloat()) - CARD_GAP >= CHECK_FIT

internal fun time(slot: Slot, hour12: Boolean): String {
    val range = formatTimeRange(slot.startMin, slot.endMin, hour12)
    return "${range.start}–${range.end}"
}

/** The words of the card's accessibility actions and grips. */
private class Labels(
    val earlier: String,
    val later: String,
    val longer: String,
    val shorter: String,
    val startGrip: String,
    val endGrip: String
)

/**
 * A drag under way: [origin] the slot it started from, [grip] what is held, [downY] the touch-down in the day's px, the
 * finger's last place in the day ([lastY]) and in the view ([viewportY], what the edge scroll reads), [ghost] the slot shown.
 */
private class TimelineDrag {
    var grip by mutableStateOf<Grip?>(null)
    var origin: Slot? = null
    var ghost by mutableStateOf<Slot?>(null)
    private var downY = 0f
    var viewportY by mutableFloatStateOf(0f)

    /** Whether the first scroll to the task has happened. */
    var placed = false

    /** The slot the view last scrolled for (or found in view). */
    var followed: Slot? = null

    fun start(slot: Slot, held: Grip, y: Float, scrollY: Int) {
        origin = slot
        ghost = slot
        downY = y
        viewportY = y - scrollY
        grip = held
    }

    /** The finger at [y] in the day's px (the view scrolled by [scrollY]). */
    fun move(y: Float, scrollY: Int, pxPerMin: Float, tick: () -> Unit) {
        viewportY = y - scrollY
        update(pxPerMin, y, tick)
    }

    /** The day scrolled to [scrollY] under a still finger. */
    fun follow(scrollY: Int, pxPerMin: Float, tick: () -> Unit) = update(pxPerMin, viewportY + scrollY, tick)

    private fun update(pxPerMin: Float, y: Float, tick: () -> Unit) {
        val from = origin ?: return
        val held = grip ?: return
        val next = SheetEdits.dragged(from, held, (y - downY) / pxPerMin)
        if (next != ghost) {
            ghost = next
            tick()
        }
    }

    /** Ends the drag; the slot it ended on. */
    fun finish(): Slot? {
        val end = ghost
        grip = null
        ghost = null
        origin = null
        return end
    }
}

/**
 * Where the task's card and its grips are in the day's px: the card from the gutter to the end inset, a quarter hour tall at
 * least; a grip is a [gripHeight] zone [gripWidth] wide at the card's middle, astride its edge, moved outward on a card too
 * short to keep [minBody] px of body between the two.
 */
internal class TimelineGeometry(
    private val pxPerMin: Float,
    private val left: Float,
    private val endInset: Float,
    private val gripHeight: Float,
    private val gripWidth: Float,
    private val minBody: Float
) {
    var width: Float = 0f

    /** How far each grip zone reaches into the card. */
    fun inset(slot: Slot): Float = ((height(slot) - minBody) / 2).coerceIn(0f, gripHeight / 2)

    /** What a touch at ([x], [y]) holds of [slot]'s card, or null (the day scrolls). */
    fun gripAt(slot: Slot, x: Float, y: Float): Grip? {
        val right = width - endInset
        val top = slot.startMin * pxPerMin
        val bottom = top + height(slot)
        val inset = inset(slot)
        val middle = abs(x - (left + right) / 2) <= gripWidth / 2
        return when {
            middle && y >= top - (gripHeight - inset) && y <= top + inset -> Grip.START
            middle && y >= bottom - inset && y <= bottom + (gripHeight - inset) -> Grip.END
            x >= left && x <= right && y >= top && y <= bottom -> Grip.BODY
            else -> null
        }
    }

    /** The day's other card at ([x], [y]), the topmost where they overlap (later cascade columns draw on top), or null. */
    fun itemAt(items: List<SheetItem>, x: Float, y: Float): SheetItem? {
        val right = width - endInset
        return items.lastOrNull { item ->
            val top = item.slot.startMin * pxPerMin
            x >= left + item.left * (right - left) && x <= right && y >= top && y <= top + height(item.slot)
        }
    }

    private fun height(slot: Slot): Float = maxOf(slot.length, MIN_SHOWN) * pxPerMin
}

@Composable
private fun rememberGeometry(pxPerMin: Float): TimelineGeometry {
    val density = LocalDensity.current
    return remember(pxPerMin, density) {
        with(density) {
            TimelineGeometry(
                pxPerMin = pxPerMin,
                left = GUTTER.toPx(),
                endInset = CARD_END.toPx(),
                gripHeight = (GRIP_HALF * 2).toPx(),
                gripWidth = GRIP_W.toPx(),
                minBody = MIN_BODY.toPx()
            )
        }
    }
}

internal const val TIMELINE_TAG = "sheet_timeline"
internal const val CARD_TAG = "sheet_card"
internal const val START_TAG = "sheet_grip_start"
internal const val END_TAG = "sheet_grip_end"

/** An hour of the sheet's timeline. */
internal val HOUR: Dp = 52.dp
private val GUTTER = 56.dp
private val CARD_END = 12.dp
private val CARD_GAP = 1.dp
private val CHECK_BOX = 14.dp
private val CHECK_HIT = 22.dp
private val CHECK_START = 2.dp
private val CHECK_TOP = 1.dp
private val CHECK_FIT = CHECK_TOP + CHECK_HIT / 2 + CHECK_BOX / 2 + 2.dp
private val EDGE_W = 3.dp
private val GRIP_HALF = 12.dp
private val MIN_BODY = 16.dp
private val GRIP_W = 64.dp
private val GRIP_BAR_W = 28.dp
private val GRIP_BAR_H = 4.dp
private val EDGE = 48.dp
private val MAX_SPEED = 14.dp
private val NOW_HALF = 4.dp
private val LIFT_SHADOW = 8.dp
private const val LIFT_SCALE = 1.02f
private const val GRIP_ALPHA = 0.45f
private const val NOW_ALPHA = 0.5f
private const val CONTEXT_FADE = 0.55f
private const val FOCUS_FRACTION = 3
internal const val MIN_SHOWN = 15
private const val STEP = 15
