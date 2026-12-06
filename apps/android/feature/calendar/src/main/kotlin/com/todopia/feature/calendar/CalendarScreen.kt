// The calendar screen (spec §8.1, §8.2): web/src/lib/features/calendar/Calendar.svelte and Ribbon.svelte on a phone.
package com.todopia.feature.calendar

import androidx.compose.animation.core.FastOutSlowInEasing
import androidx.compose.animation.core.Spring
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.Orientation
import androidx.compose.foundation.gestures.animateScrollBy
import androidx.compose.foundation.gestures.scrollBy
import androidx.compose.foundation.gestures.scrollable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.State
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.snapshotFlow
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.PointerEventType
import androidx.compose.ui.input.pointer.PointerInputScope
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import com.todopia.appponents.PlannerSnapshot
import com.todopia.appponents.drag.CrossDrag
import com.todopia.appponents.drag.DragSurface
import com.todopia.appponents.drag.DragTask
import com.todopia.appponents.drag.DropZone
import com.todopia.appponents.drag.DropZones
import com.todopia.appponents.drag.dropZone
import com.todopia.core.epochDayInt
import com.todopia.core.formatMonthSpan
import com.todopia.core.localDay
import com.todopia.core.minuteOfDay
import com.todopia.feature.calendar.R
import com.todopia.feature.calendar.data.BarModel
import com.todopia.feature.calendar.data.CalendarData
import com.todopia.feature.calendar.data.CardModel
import com.todopia.feature.calendar.data.DataKey
import com.todopia.feature.calendar.data.HeaderModel
import com.todopia.feature.calendar.data.ItemLabels
import com.todopia.feature.calendar.data.ItemState
import com.todopia.feature.calendar.gesture.GestureEnv
import com.todopia.feature.calendar.gesture.GestureLayer
import com.todopia.feature.calendar.gesture.GestureState
import com.todopia.feature.calendar.gesture.Metrics
import com.todopia.feature.calendar.gesture.cardOf
import com.todopia.feature.calendar.gesture.occurrenceOf
import com.todopia.feature.calendar.ribbon.RibbonFling
import com.todopia.feature.calendar.ui.DENSE_BELOW
import com.todopia.feature.calendar.ui.DateRow
import com.todopia.feature.calendar.ui.DayChoice
import com.todopia.feature.calendar.ui.GhostOverlay
import com.todopia.feature.calendar.ui.HeaderLanes
import com.todopia.feature.calendar.ui.LiftedBar
import com.todopia.feature.calendar.ui.LiftedCard
import com.todopia.feature.calendar.ui.OverlayFrame
import com.todopia.feature.calendar.ui.TOP_BAR_HEIGHT
import com.todopia.feature.calendar.ui.TimeGrid
import com.todopia.feature.calendar.ui.TopBar
import com.todopia.feature.calendar.ui.dateRowHeight
import com.todopia.feature.calendar.ui.dayHidden
import com.todopia.feature.calendar.ui.gutterWidthPx
import com.todopia.feature.calendar.ui.headerPx
import com.todopia.model.schedule.scheduleOf
import com.todopia.model.view.CalendarViewKind
import com.todopia.model.view.Geometry
import com.todopia.model.view.hiddenWhole
import com.todopia.model.view.measureColumns
import com.todopia.model.view.weekStartDay
import com.todopia.ui.rememberHaptics
import com.todopia.ui.theme.Dope
import kotlin.math.roundToInt
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/**
 * The gutter's minimum width on a phone (spec §8.2; the web's 64 px is a desktop's): 48 since the hours lost their
 * AM / PM (owner 2026-11-30, was 56); a larger font widens it to its widest label (`gutterWidthPx`).
 */
private val GUTTER = 48.dp

/** How long a tapped checkbox shows its new state without the store's (a refused toggle snaps back after it). */
private const val PENDING_MS = 1_500L

private val FLING_SPRING =
    spring<Float>(dampingRatio = Spring.DampingRatioNoBouncy, stiffness = Spring.StiffnessMediumLow)

/**
 * The calendar: the top bar (the month of the visible days, the view switch, Today, Search), the date row with the
 * day rings, the all-day lanes and the time grid on one horizontal ribbon of days, with the gestures of spec §8.2.
 * It reads [planner] (the store, the preferences, the zone, the locale and now) and writes nothing: every change goes
 * through [actions]. [state] is where it starts (and a new value from the app moves it); it reports its state at rest
 * through [CalendarActions.persistState]. [compact]: a narrow window (1–3 days offered, a larger stored count shows as 3;
 * a wide one offers 1–7). A short calendar (under `DENSE_BELOW`, a phone in landscape) shows the one-line date row.
 * With [zones], a card's or bar's body can be carried onto another surface's zone (the Tasks panel), and a task carried
 * here from it drops on a slot or the all-day lanes. [highlight] points a task out once it shows (a pulse of its cards
 * and bars). [topBarEnd] adds the app's buttons at the top bar's end.
 */
@Composable
fun CalendarScreen(
    planner: State<PlannerSnapshot>,
    state: CalendarState,
    actions: CalendarActions,
    modifier: Modifier = Modifier,
    compact: Boolean = false,
    zones: DropZones? = null,
    highlight: CalendarHighlight? = null,
    topBarEnd: @Composable RowScope.() -> Unit = {}
) {
    val snap = planner.value
    val zone = snap.zone
    val prefs = snap.prefs
    val today = localDay(snap.now, zone).epochDayInt
    val density = LocalDensity.current.density
    val currentActions = rememberUpdatedState(actions)
    val onDayClosed = remember { { currentActions.value.dayClosed() } }
    val homeDay =
        if (state.view.shownKind(compact) == CalendarViewKind.WEEK) weekStartDay(today, prefs.weekStart) else today
    val controller = remember { CalendarController(state, homeDay, density, prefs.night).also { it.compact = compact } }
    controller.density = density
    if (controller.compact != compact) controller.compact = compact
    // Hide the night: the preference, applied after the composition (a gesture holding the axis defers it); the
    // controller starts on it, so the first frame is already on its axis.
    val night = prefs.night
    SideEffect { controller.requestNight(night) }
    val adopted = remember { Ref(state) }
    LaunchedEffect(state) {
        if (state !== adopted.value && state != controller.reported) {
            adopted.value = state
            controller.restore(state, homeDay)
        }
    }
    val gestures = remember { GestureState() }
    val dataKey = DataKey(zone, today, prefs.hour12, prefs.titleCase, prefs.celebrations, snap.locale)
    val upcoming = stringResource(R.string.cal_upcoming)
    val repeats = stringResource(R.string.cal_repeats)
    val untitled = stringResource(R.string.cal_untitled)
    val data = remember(dataKey, upcoming, repeats, untitled) {
        CalendarData(dataKey, snap.now, ItemLabels(upcoming, repeats, untitled))
    }
    val metrics = remember(density) { Metrics(density) }
    val haptics = rememberHaptics()
    val scope = rememberCoroutineScope()
    controller.revealScope = scope
    controller.motion = Dope.motion.enabled
    val nowMinute = remember { mutableIntStateOf(minuteOfDay(snap.now, zone)) }
    SideEffect { nowMinute.intValue = minuteOfDay(snap.now, zone) }
    LaunchedEffect(snap.revision) { gestures.pending.clear() }
    val motionOn = Dope.motion.enabled
    LaunchedEffect(highlight) {
        if (highlight == null) return@LaunchedEffect
        // The reveal rule (hide the night §6): a task wholly inside the collapsed night opens it (it stays open), and
        // the grid goes to the minute the app asked for, on the open axis.
        val s = planner.value
        val card = s.reader.tasks[highlight.taskId]?.let { cardOf(scheduleOf(it), s.zone) }
        // A reveal asked for while a gesture holds the axis is not applied (spec §6, ADR 0056 §5).
        val hidden = card != null && hiddenWhole(controller.axis, card.startMinute, card.endMinute) != null
        if (card != null && hidden && !controller.isHeld) {
            controller.setNightOpen(true)
            controller.scrollToMinute(state.scrollMinute ?: card.startMinute)
        }
        pointOut(gestures, highlight, motionOn)
    }
    ReportAtRest(controller, currentActions)
    // After the first frame (the start shows no more than it must): the days around get composed, at rest.
    LaunchedEffect(controller) {
        withFrameNanos { }
        withFrameNanos { }
        controller.warmUp()
    }

    val toggle = remember(gestures) {
        { key: String, task: String, occ: String?, itemState: ItemState ->
            val actions = currentActions.value
            if (!actions.canEdit) {
                // Editing paused: the box keeps its state (no pending flip) and the notice says why.
                actions.editingPaused()
            } else {
                val next = !(gestures.pending[key] ?: (itemState.done || itemState.wontDo))
                gestures.pending[key] = next
                actions.toggleDone(task, occurrenceOf(occ))
                scope.launch {
                    delay(PENDING_MS)
                    if (gestures.pending[key] == next) gestures.pending.remove(key)
                }
            }
            Unit
        }
    }
    val onToggleCard = remember(toggle) { { c: CardModel -> toggle(c.key, c.task, c.occ, c.state) } }
    val onToggleBar = remember(toggle) { { b: BarModel -> toggle(b.key, b.task, b.occ, b.state) } }
    val onOpenCard = remember(gestures) {
        { c: CardModel ->
            gestures.lower()
            currentActions.value.openTask(c.task, occurrenceOf(c.occ))
        }
    }
    val onOpenBar = remember(gestures) {
        { b: BarModel ->
            gestures.lower()
            currentActions.value.openTask(b.task, occurrenceOf(b.occ))
        }
    }
    val envRef = remember { Ref<GestureEnv?>(null) }
    val layer = remember(controller, gestures) { GestureLayer(controller, gestures) { checkNotNull(envRef.value) } }
    val dropTarget = remember(layer) { CalendarZone(layer, scope) }
    val cross = remember(zones, dropTarget) { zones?.let { CrossDrag(it, dropTarget) } }
    val motion = Dope.motion
    val weekStartNow = rememberUpdatedState(prefs.weekStart)
    val fling = remember(controller, motion.enabled, scope) {
        RibbonFling(controller, if (motion.enabled) FLING_SPRING else null, scope) { weekStartNow.value }
    }

    BoxWithConstraints(modifier.fillMaxSize().background(Dope.colors.background)) {
        val widthPx = constraints.maxWidth
        // A short calendar (a phone in landscape) gives the grid the date row's second line.
        val dense = constraints.hasBoundedHeight && maxHeight < DENSE_BELOW
        if (controller.dense != dense) controller.dense = dense
        val view = controller.view
        val span = controller.span
        val gutterMin = gutterWidthPx(prefs.hour12, GUTTER)
        val cols = measureColumns(widthPx, span, gutterMin)
        val origin = controller.origin
        remember(origin, cols, span) {
            Geometry(origin, cols.colW.toDouble(), (widthPx - cols.gutterW).toDouble(), span).also(controller::layOut)
        }
        val from = controller.windowFrom.intValue
        val to = controller.windowTo.intValue
        val header = if (from <=
            to
        ) {
            data.header(snap.reader, from, to, controller.rests.intValue)
        } else {
            HeaderModel.EMPTY
        }
        if (!controller.placed && constraints.hasBoundedHeight) {
            // The grid's viewport: the screen less the top bar, the date row and the all-day lanes (as they measure).
            val chrome = with(LocalDensity.current) { TOP_BAR_HEIGHT.roundToPx() + dateRowHeight(dense).roundToPx() } +
                headerPx(controller.shownLanes(header.laneCount), metrics, density).roundToInt()
            controller.placeGridEarly((constraints.maxHeight - chrome).toFloat(), minuteOfDay(snap.now, zone))
        }
        val env = GestureEnv(
            snapshot = snap,
            data = data,
            actions = actions,
            haptics = haptics,
            metrics = metrics,
            gutterW = cols.gutterW.toFloat(),
            colW = cols.colW.toFloat(),
            header = header,
            hour12 = prefs.hour12,
            cross = cross,
            zones = zones
        )
        SideEffect { envRef.value = env }
        val frame =
            OverlayFrame(cols.gutterW, cols.colW, {
                headerPx(controller.shownLanes(header.laneCount), metrics, density)
            }, from)

        Column(Modifier.fillMaxSize()) {
            TopBar(
                month = {
                    formatMonthSpan(controller.leftDay.intValue, controller.leftDay.intValue + span - 1, snap.locale)
                },
                days = span,
                choices = dayChoices(compact),
                onDays = { n ->
                    gestures.lower()
                    controller.chooseDays(n, prefs.weekStart)
                },
                onToday = {
                    gestures.lower()
                    val target = controller.targetOf(today, prefs.weekStart)
                    if (target != null) {
                        scope.launch {
                            val delta = (target - controller.scrollLeft.doubleValue).toFloat()
                            if (motion.enabled) {
                                controller.ribbonScroll.animateScrollBy(delta, tween(motion.baseMs))
                            } else {
                                controller.ribbonScroll.scrollBy(delta)
                            }
                            controller.settle(target)
                        }
                    }
                },
                onSearch = { currentActions.value.showSearch() },
                todayAway = {
                    val left = controller.leftDay.intValue
                    today < left || today > left + span - 1
                },
                end = topBarEnd
            )
            // The ribbon scrolls from the date row and from the lanes and grid, each with its own horizontal scrollable:
            // never one around the gesture layer. A touch on a still-moving ribbon (a fling's tail) starts its drag at
            // once and claims the touch in the Initial pass, which an ancestor sees before the layer, so a hold's drag
            // could never cancel it: the ribbon followed the finger and the card stayed on its day (owner 2026-11-24).
            // After the layer, its consumption cancels the ribbon's drag.
            val ribbon = Modifier.scrollable(
                controller.ribbonScroll,
                Orientation.Horizontal,
                reverseDirection = true,
                flingBehavior = fling
            )
            Column(
                Modifier
                    .fillMaxWidth()
                    .weight(1f)
            ) {
                DateRow(
                    controller = controller,
                    from = from,
                    to = to,
                    gutterW = cols.gutterW,
                    colW = cols.colW,
                    today = today,
                    progress = { d -> data.day(snap.reader, d).progress },
                    rings = view.dayProgress,
                    todayOnly = prefs.dayProgressTodayOnly,
                    highlightWeekends = prefs.highlightWeekends,
                    locale = snap.locale,
                    modifier = ribbon,
                    dense = dense,
                    onDayClosed = onDayClosed
                )
                Box(
                    Modifier
                        .fillMaxWidth()
                        .weight(1f)
                        .onSizeChanged { layer.resize(it.width, it.height) }
                        .dropZone(zones, dropTarget)
                        .pointerInput(controller) { watchTouches(controller) }
                        .pointerInput(layer) { layer.run(this) }
                        .then(ribbon)
                ) {
                    Column(Modifier.fillMaxSize()) {
                        HeaderLanes(
                            controller = controller,
                            header = header,
                            gutterW = cols.gutterW,
                            colW = cols.colW,
                            metrics = metrics,
                            gestures = gestures,
                            highlightWeekends = prefs.highlightWeekends,
                            onToggle = onToggleBar,
                            onOpen = onOpenBar,
                            onExpand = {
                                controller.toggleHeader()
                                controller.report(currentActions.value)
                            }
                        )
                        TimeGrid(
                            controller = controller,
                            from = from,
                            to = to,
                            gutterW = cols.gutterW,
                            colW = cols.colW,
                            day = { d -> data.day(snap.reader, d) },
                            today = today,
                            nowMinute = nowMinute,
                            highlightWeekends = prefs.highlightWeekends,
                            hour12 = prefs.hour12,
                            metrics = metrics,
                            gestures = gestures,
                            onToggle = onToggleCard,
                            onOpen = onOpenCard,
                            modifier = Modifier.fillMaxWidth().weight(1f),
                            hiddenOnScreen = {
                                val left = controller.leftDay.intValue
                                var n = 0
                                for (d in left until left + span) {
                                    n += dayHiddenCount(data.day(snap.reader, d).cards, controller.axis)
                                }
                                n
                            },
                            onNightHours = { start, end -> currentActions.value.setNightHours(start, end) }
                        )
                    }
                    Overlays(gestures, controller, metrics, frame, header) { key ->
                        var found: CardModel? = null
                        for (d in from..to) {
                            found = data.day(snap.reader, d).card(key)
                            if (found != null) break
                        }
                        found
                    }
                }
            }
        }
    }
    LaunchedEffect(prefs.weekStart, controller.shownKind) { controller.alignWeek(prefs.weekStart) }
    val firstView = remember { controller.view }
    LaunchedEffect(controller.view) {
        if (controller.view != firstView) controller.report(currentActions.value)
    }
}

/** The ghost of the drag under way, or the lifted item's outline and handles; recomposes alone per step. */
@Composable
private fun Overlays(
    gestures: GestureState,
    controller: CalendarController,
    metrics: Metrics,
    frame: OverlayFrame,
    header: HeaderModel,
    card: (String) -> CardModel?
) {
    val ghost = gestures.ghost
    if (ghost != null) {
        GhostOverlay(ghost, controller, metrics, frame)
        return
    }
    val lifted = gestures.lifted ?: return
    val bar = header.bar(lifted)
    if (bar != null) {
        LiftedBar(bar, controller, metrics, frame)
        return
    }
    // A lifted card the night hides draws nothing (it stays lifted: spec §8.14, the selection stays).
    card(lifted)?.takeIf { hiddenWhole(controller.axis, it.startMin, it.endMin) == null }
        ?.let { LiftedCard(it, controller, metrics, frame) }
}

/** Before the pulse: the calendar has moved to the day and the screen it came from has gone. */
private const val POINT_OUT_DELAY_MS = 350L
private const val PULSE_UP_MS = 260
private const val PULSE_DIP_MS = 340
private const val PULSE_OUT_MS = 900
private const val PULSE_DIP = 0.35f
private const val PULSE_STILL_MS = 1_600L

/**
 * Points [h] out: its items rise and glow twice and fade (owner 2026-11-24: "the task should light up with an
 * animation, so it is clear where it is"); without motion the ring shows still for a moment.
 */
private suspend fun pointOut(gestures: GestureState, h: CalendarHighlight, motion: Boolean) {
    gestures.highlight = h
    try {
        gestures.pulse.snapTo(0f)
        delay(POINT_OUT_DELAY_MS)
        if (!motion) {
            gestures.pulse.snapTo(1f)
            delay(PULSE_STILL_MS)
        } else {
            val ease = FastOutSlowInEasing
            gestures.pulse.animateTo(1f, tween(PULSE_UP_MS, easing = ease))
            gestures.pulse.animateTo(PULSE_DIP, tween(PULSE_DIP_MS, easing = ease))
            gestures.pulse.animateTo(1f, tween(PULSE_UP_MS, easing = ease))
            gestures.pulse.animateTo(0f, tween(PULSE_OUT_MS, easing = ease))
        }
    } finally {
        // A newer highlight or the screen leaving cancels it: the pulse still goes out.
        withContext(NonCancellable) { gestures.pulse.snapTo(0f) }
        if (gestures.highlight == h) gestures.highlight = null
    }
}

/** Reports the state each time the ribbon or the grid comes to rest (and re-anchors the ribbon's canvas). */
@Composable
private fun ReportAtRest(controller: CalendarController, actions: State<CalendarActions>) {
    LaunchedEffect(controller) {
        var moved = false
        snapshotFlow {
            controller.ribbonScroll.isScrollInProgress || controller.settling.value ||
                controller.gridScroll.isScrollInProgress
        }
            .collect { moving ->
                if (moving) {
                    moved = true
                } else if (moved) {
                    controller.rest()
                    controller.report(actions.value)
                }
            }
    }
}

/** The day counts the window has room for ([dayCounts]), named by their view: Day, 2 days … 6 days, Week. */
@Composable
private fun dayChoices(compact: Boolean): List<DayChoice> {
    val day = stringResource(R.string.cal_view_day)
    val week = stringResource(R.string.cal_view_week)
    return dayCounts(compact).map { n ->
        val label = when (kindOfCount(n)) {
            CalendarViewKind.DAY -> day
            CalendarViewKind.WEEK -> week
            CalendarViewKind.DAYS -> pluralStringResource(R.plurals.cal_view_days, n, n)
        }
        DayChoice(n, label)
    }
}

/** The calendar's drop zone (the lanes and the grid): a task carried here from the Tasks panel. */
private class CalendarZone(private val layer: GestureLayer, private val scope: kotlinx.coroutines.CoroutineScope) :
    DropZone() {
    override fun accepts(item: DragTask): Boolean = item.from != DragSurface.CALENDAR

    override fun over(item: DragTask, local: Offset): Boolean = layer.enter(item, local, scope)

    override fun leave() = layer.leave()

    override fun drop(item: DragTask, local: Offset) = layer.dropIn(local)
}

/** A plain holder for a value the composition hands to callbacks (not a state: nothing reads it to recompose). */
internal class Ref<T>(var value: T)

/** The cards of a day the collapsed night hides (the gutter label's count). */
private fun dayHiddenCount(cards: List<CardModel>, axis: com.todopia.model.view.TimeAxis): Int =
    dayHidden(cards, axis)?.sum() ?: 0

/**
 * Tells the controller when a finger lands on the calendar and when the last one lifts (the Initial pass, nothing
 * consumed): a running settle pauses under the finger and goes on to its page after ([CalendarController.touchDown]).
 */
private suspend fun PointerInputScope.watchTouches(controller: CalendarController) {
    awaitPointerEventScope {
        while (true) {
            val event = awaitPointerEvent(PointerEventPass.Initial)
            when {
                event.type == PointerEventType.Press && event.changes.count {
                    it.pressed
                } == 1 -> controller.touchDown()

                event.type == PointerEventType.Release && event.changes.none { it.pressed } -> controller.touchUp()
            }
        }
    }
}
