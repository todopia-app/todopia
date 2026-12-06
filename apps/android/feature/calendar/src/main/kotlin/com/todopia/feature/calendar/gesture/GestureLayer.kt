// The calendar's touch gestures (spec §8.2; the web's M3b touch model, features/calendar/gestures.svelte.ts): one
// delegated handler for the all-day lanes and the time grid. A touch that moves before the long-press timeout is a
// scroll (the scrollables take it); a tap opens a card or a bar, or drafts an all-day task on an empty cell; a hold
// lifts a card or a bar (haptic) and the same touch drags it, or makes a draft on an empty slot that the same drag
// extends; a lifted item's body or handles drag at once, without a hold. Two fingers zoom the time axis around their
// middle (or, during a drag, make it a 5-minute step). The ghost changes per step only; the store is not touched until
// the drop, which makes one call (root invariant 12). A card's or bar's body carried off the calendar over another
// surface's drop zone (the Tasks panel) is handed to it; a task row of that panel carried here drops as the web's
// sidebar drop (`enter`, `leave`, `dropIn`: the calendar's own zone). Hide the night (spec 2026-11-30 §5): every point is
// read through the axis shown; a tap on a collapsed strip opens the night; a drag resting on a strip for
// `NIGHT_HOLD_MS` opens it under the gesture (the strip's fill grows meanwhile), and an auto-opened night collapses
// again when the gesture ends; proposals are kept out of a collapsed night (`keepOutOfNight`); the gesture holds the
// axis, so a sync or a toggle waits for its end.
package com.todopia.feature.calendar.gesture

import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.tween
import androidx.compose.foundation.gestures.animateScrollBy
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.gestures.calculateCentroid
import androidx.compose.foundation.gestures.calculateZoom
import androidx.compose.foundation.gestures.stopScroll
import androidx.compose.runtime.withFrameMillis
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.isSpecified
import androidx.compose.ui.input.pointer.AwaitPointerEventScope
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.PointerId
import androidx.compose.ui.input.pointer.PointerInputChange
import androidx.compose.ui.input.pointer.PointerInputScope
import com.todopia.appponents.PlannerSnapshot
import com.todopia.appponents.drag.CrossDrag
import com.todopia.appponents.drag.DragSurface
import com.todopia.appponents.drag.DragTask
import com.todopia.appponents.drag.DropZones
import com.todopia.core.DayStyle
import com.todopia.core.epochDayOfIso
import com.todopia.core.formatDay
import com.todopia.core.formatTime
import com.todopia.core.formatTimeRange
import com.todopia.core.localDateOfEpochDay
import com.todopia.core.parseIsoDate
import com.todopia.feature.calendar.CalendarActions
import com.todopia.feature.calendar.CalendarController
import com.todopia.feature.calendar.DraftSchedule
import com.todopia.feature.calendar.HeaderPlace
import com.todopia.feature.calendar.NIGHT_COLLAPSE
import com.todopia.feature.calendar.NIGHT_START
import com.todopia.feature.calendar.data.BarModel
import com.todopia.feature.calendar.data.CalendarData
import com.todopia.feature.calendar.data.CardModel
import com.todopia.feature.calendar.data.HeaderModel
import com.todopia.feature.calendar.data.TaskLook
import com.todopia.feature.calendar.ui.wakeOf
import com.todopia.model.header.HeaderBar
import com.todopia.model.repeat.Series
import com.todopia.model.schedule.Schedule
import com.todopia.model.schedule.scheduleOf
import com.todopia.model.task.isNote
import com.todopia.model.task.isOpen
import com.todopia.model.view.CalendarViewKind
import com.todopia.model.view.HEADER_PAD
import com.todopia.model.view.NIGHT_HOLD_MS
import com.todopia.model.view.NIGHT_STEP
import com.todopia.model.view.Night
import com.todopia.model.view.axisOf
import com.todopia.model.view.dayAtX
import com.todopia.model.view.hiddenWhole
import com.todopia.model.view.validNight
import com.todopia.model.view.xOfDay
import com.todopia.ui.Haptics
import java.time.LocalDate
import kotlin.math.abs
import kotlin.math.floor
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/** What the gestures read of the screen as it was last composed. */
internal class GestureEnv(
    val snapshot: PlannerSnapshot,
    val data: CalendarData,
    val actions: CalendarActions,
    val haptics: Haptics,
    val metrics: Metrics,
    /** The gutter's width in px (the days start right of it). */
    val gutterW: Float,
    /** One day column's width in px. */
    val colW: Float,
    /** The header of the composed window. */
    val header: HeaderModel,
    val hour12: Boolean,
    /** The cross drag to other surfaces' zones, null without zones. */
    val cross: CrossDrag? = null,
    /** The shell's zones: a task waiting to be placed by a tap ([DropZones.placing]); null without zones. */
    val zones: DropZones? = null
)

/** What a touch went down on. */
private sealed interface Target {
    data object Ignore : Target

    data object Border : Target

    /** A card; [part] is a handle of the lifted card. */
    class OnCard(val card: CardModel, val part: CardPart?) : Target

    /** A bar; [part] is a handle of the lifted bar. */
    class OnBar(val bar: BarModel, val part: BarPart?) : Target

    class OnSlot(val day: Int, val minute: Double) : Target

    /** A collapsed night's strip (no card over it): a tap opens the night. */
    data object OnStrip : Target

    /** An open night's control (its kind: `NIGHT_START`, `NIGHT_WAKE`, `NIGHT_COLLAPSE`). */
    class OnNight(val kind: Int) : Target

    class OnCell(val day: Int) : Target
}

private enum class Hold { HOLD, TAP, SCROLL, ZOOM, CANCEL }

private const val BORDER_DP = 8f
private const val EDGE_DP = 40f
private const val MAX_STEP_DP = 20f
private const val PAGE_EDGE_DP = 32f
private const val HOVER_MS = 450L
private const val PAGE_MS = 220

/** The occurrence date an item's `occ` names, or null. */
internal fun occurrenceOf(occ: String?): LocalDate? = occ?.let(::parseIsoDate)

/**
 * The gesture driver of one calendar: [controller]'s offsets and zoom, [gestures]' ghost, [env] the frame's data. Its
 * [run] is a `pointerInput` body.
 */
internal class GestureLayer(
    private val controller: CalendarController,
    private val gestures: GestureState,
    private val env: () -> GestureEnv
) {
    private val c get() = controller
    private val density get() = c.density

    // The drag under way: its press, the pointer's last position, the last proposal and its step key.
    private var press: Press? = null
    private var lastX = 0f
    private var lastY = 0f
    private var fine = false
    private var stepKey = Long.MIN_VALUE
    private var proposal: Proposal = Proposal.None
    private var current: Schedule? = null
    private var look: TaskLook? = null
    private var grabTask: String? = null
    private var grabOcc: String? = null
    private var width = 0f
    private var height = 0f

    // A task carried in from another surface (`enter`), and the edge loop that runs for it outside a pointer gesture.
    private var external = false
    private var externalAuto: Job? = null

    // The source of a drag handed to another surface's zone (a body move only): what crosses, and whether it is away.
    private var crossing: DragTask? = null
    private var away = false

    // Hide the night: the scope the hold's timer runs in, the strip the pointer rests on (-1: none) and its timer, the
    // night the hold opened (its strip's piece, -1: not auto-opened), the pointer's last minute outside the strips.
    private var holdScope: CoroutineScope? = null
    private var holdPiece = -1
    private var holdJob: Job? = null
    private var autoPiece = -1
    private var nightFrom: Double? = null

    /** The layer's size in px, from layout (an outside drag comes in before any touch of the calendar's own). */
    fun resize(w: Int, h: Int) {
        width = w.toFloat()
        height = h.toFloat()
    }

    private fun headerH(e: GestureEnv): Float = c.shownLanes(e.header.laneCount) * e.metrics.lane + HEADER_PAD * density

    suspend fun run(scope: PointerInputScope) = coroutineScope {
        val jobs = this
        holdScope = jobs
        scope.awaitEachGesture {
            width = size.width.toFloat()
            height = size.height.toFloat()
            val down = awaitFirstDown(requireUnconsumed = false, pass = PointerEventPass.Initial)
            val e = env()
            val t = target(down.position.x, down.position.y, e)
            // A task waiting to be placed: a tap on the lanes or the grid (a card or a bar too) places it there.
            val placing = e.zones?.placing?.takeIf { it.from != DragSurface.CALENDAR }
            if (placing != null && t != Target.Border && down.position.x >= e.gutterW) {
                place(placing, down, e, jobs)
                return@awaitEachGesture
            }
            when (t) {
                Target.Ignore -> Unit
                Target.Border -> resizeHeader(down, e)
                is Target.OnCard -> onCard(t, down, e, jobs)
                is Target.OnBar -> onBar(t, down, e, jobs)
                is Target.OnSlot -> onSlot(t, down, e, jobs)
                is Target.OnCell -> onCell(t, down, e, jobs)
                Target.OnStrip -> onStrip(down, e, jobs)
                is Target.OnNight -> onNight(t.kind, down, e)
            }
        }
    }

    // ---- What a touch is on -------------------------------------------------------------------------------------

    private fun target(x: Float, y: Float, e: GestureEnv): Target {
        val geo = c.geometry ?: return Target.Ignore
        val m = e.metrics
        val hh = headerH(e)
        if (abs(y - hh) < BORDER_DP * density) return Target.Border
        if (y > hh) c.nightControlAt(x, y - hh).let { if (it >= 0) return Target.OnNight(it) }
        if (x < e.gutterW) {
            // A collapsed strip goes on through the gutter (its label): a tap there opens the night like one on the days.
            return if (y > hh && c.stripAtY(y - hh + c.scrollY.floatValue) >= 0) Target.OnStrip else Target.Ignore
        }
        val canvasX = c.scrollLeft.doubleValue + (x - e.gutterW)
        val day = geo.dayAtX(canvasX)
        if (y < hh) {
            val h = e.header
            if (h.from > h.to) return Target.OnCell(day)
            val hx = (canvasX - geo.xOfDay(h.from)).toFloat()
            val hy = y + c.headerScroll.floatValue
            gestures.lifted?.let { key ->
                h.bar(key)?.let { b -> m.barHandleAt(b, e.colW, hx, hy)?.let { return Target.OnBar(b, it) } }
            }
            val i = m.barAt(h.bars, e.colW, hx, hy)
            if (i < 0) return Target.OnCell(day)
            val b = h.bars[i]
            val visible = (c.scrollLeft.doubleValue - geo.xOfDay(h.from)).toFloat()
            if (m.onBarCheck(b, e.colW, hx, stickyShift(m, b, e.colW, visible))) return Target.Ignore
            return Target.OnBar(b, null)
        }
        val ppm = c.pxPerMin
        val axis = c.axis
        val col = (canvasX - geo.xOfDay(day)).toFloat()
        val yIn = y - hh + c.scrollY.floatValue
        val dayModel = e.data.day(e.snapshot.reader, day)
        gestures.lifted?.let { key ->
            dayModel.card(key)?.takeIf { hiddenWhole(axis, it.startMin, it.endMin) == null }?.let { card ->
                m.handleAt(card, e.colW, axis, ppm, col, yIn)?.let { return Target.OnCard(card, it) }
            }
        }
        val i = m.cardAt(dayModel.cards, e.colW, axis, ppm, col, yIn)
        if (i < 0) {
            // Cards draw above the strip; below them, a collapsed strip is the night's.
            if (c.stripAtY(yIn) >= 0) return Target.OnStrip
            return Target.OnSlot(day, c.minuteAtY(yIn))
        }
        val card = dayModel.cards[i]
        if (m.spotOf(card, e.colW, axis, ppm, col, yIn) == CardSpot.CHECK) return Target.Ignore
        return Target.OnCard(card, null)
    }

    // ---- Presses ----------------------------------------------------------------------------------------------

    private suspend fun AwaitPointerEventScope.onCard(
        t: Target.OnCard,
        down: PointerInputChange,
        e: GestureEnv,
        jobs: CoroutineScope
    ) {
        val card = t.card
        val at = GridPoint(card.day, minuteAt(down.position.y, e))
        val lifted = gestures.lifted == card.key
        if (t.part != null || lifted) {
            down.consume()
            val moved = awaitSlop(down) ?: return
            if (moved == Hold.TAP) {
                open(card.task, card.occ, e)
                return
            }
            if (paused(e)) return
            val first = Press.Card(card.key, t.part ?: CardPart.BODY, at)
            startDrag(
                directed(first, lastX - down.position.x, lastY - down.position.y),
                card.task,
                card.occ,
                card.state.virtual,
                e
            )
            drag(down.id, e, jobs)
            return
        }
        when (awaitHold(down)) {
            Hold.TAP -> open(card.task, card.occ, e)

            Hold.SCROLL -> gestures.lower()

            Hold.ZOOM -> zoom(e, jobs)

            Hold.CANCEL -> Unit

            Hold.HOLD -> {
                if (paused(e)) return
                e.haptics.lift()
                gestures.lifted = card.key
                lastX = down.position.x
                lastY = down.position.y
                startDrag(Press.Card(card.key, CardPart.BODY, at), card.task, card.occ, card.state.virtual, e)
                drag(down.id, e, jobs)
            }
        }
    }

    private suspend fun AwaitPointerEventScope.onBar(
        t: Target.OnBar,
        down: PointerInputChange,
        e: GestureEnv,
        jobs: CoroutineScope
    ) {
        val bar = t.bar
        val at = HeaderPoint(dayAt(down.position.x, e))
        val lifted = gestures.lifted == bar.key
        if (t.part != null || lifted) {
            down.consume()
            val moved = awaitSlop(down) ?: return
            if (moved == Hold.TAP) {
                open(bar.task, bar.occ, e)
                return
            }
            if (paused(e)) return
            val first = Press.Bar(bar.key, t.part ?: BarPart.BODY, at)
            startDrag(
                directed(first, lastX - down.position.x, lastY - down.position.y),
                bar.task,
                bar.occ,
                bar.state.virtual,
                e
            )
            drag(down.id, e, jobs)
            return
        }
        when (awaitHold(down)) {
            Hold.TAP -> open(bar.task, bar.occ, e)

            Hold.SCROLL -> gestures.lower()

            Hold.ZOOM -> zoom(e, jobs)

            Hold.CANCEL -> Unit

            Hold.HOLD -> {
                if (paused(e)) return
                e.haptics.lift()
                gestures.lifted = bar.key
                lastX = down.position.x
                lastY = down.position.y
                startDrag(Press.Bar(bar.key, BarPart.BODY, at), bar.task, bar.occ, bar.state.virtual, e)
                drag(down.id, e, jobs)
            }
        }
    }

    private suspend fun AwaitPointerEventScope.onSlot(
        t: Target.OnSlot,
        down: PointerInputChange,
        e: GestureEnv,
        jobs: CoroutineScope
    ) {
        when (awaitHold(down)) {
            Hold.TAP, Hold.SCROLL -> gestures.lower()

            Hold.ZOOM -> zoom(e, jobs)

            Hold.CANCEL -> Unit

            Hold.HOLD -> {
                if (paused(e)) return
                e.haptics.lift()
                gestures.lower()
                lastX = down.position.x
                lastY = down.position.y
                startDrag(Press.Slot(GridPoint(t.day, t.minute)), null, null, false, e)
                drag(down.id, e, jobs)
            }
        }
    }

    private suspend fun AwaitPointerEventScope.onCell(
        t: Target.OnCell,
        down: PointerInputChange,
        e: GestureEnv,
        jobs: CoroutineScope
    ) {
        when (awaitHold(down)) {
            Hold.TAP -> {
                gestures.lower()
                val day = localDateOfEpochDay(t.day)
                e.actions.createDraft(DraftSchedule.AllDay(day, day))
            }

            Hold.SCROLL -> gestures.lower()

            Hold.ZOOM -> zoom(e, jobs)

            Hold.CANCEL -> Unit

            Hold.HOLD -> {
                if (paused(e)) return
                e.haptics.lift()
                gestures.lower()
                lastX = down.position.x
                lastY = down.position.y
                startDrag(Press.HeaderCell(HeaderPoint(t.day)), null, null, false, e)
                drag(down.id, e, jobs)
            }
        }
    }

    /**
     * A press on a collapsed strip is not a draw (spec §5): a tap opens the night (it stays open); a scroll or a pinch
     * stays the calendar's; a hold does nothing.
     */
    private suspend fun AwaitPointerEventScope.onStrip(down: PointerInputChange, e: GestureEnv, jobs: CoroutineScope) {
        when (awaitHold(down)) {
            Hold.TAP -> {
                gestures.lower()
                c.setNightOpen(true)
            }

            Hold.SCROLL -> gestures.lower()

            Hold.ZOOM -> zoom(e, jobs)

            Hold.CANCEL, Hold.HOLD -> Unit
        }
    }

    /**
     * An open night's control (spec §5 Handles): the collapse button collapses on a tap; a handle drags its end of the
     * range in 15-minute steps along the open (linear) axis from where it was grabbed, held by the range rule
     * (`validNight`: an invalid range keeps the last valid place), previewed live, one `setNightHours` on release (none
     * when unchanged or cancelled; the preview stays until the store's range arrives).
     */
    private suspend fun AwaitPointerEventScope.onNight(kind: Int, down: PointerInputChange, e: GestureEnv) {
        down.consume()
        gestures.lower()
        if (kind == NIGHT_COLLAPSE) {
            if (awaitSlop(down) == Hold.TAP) c.setNightOpen(false)
            return
        }
        val n = c.night
        val s0 = n.start
        val e0 = n.end
        val base = if (kind == NIGHT_START) s0 else wakeOf(n)
        val y0 = down.position.y
        var released = false
        c.handleDragging = true
        try {
            while (true) {
                val ev = awaitPointerEvent(PointerEventPass.Initial)
                val ch = ev.changes.firstOrNull { it.id == down.id }
                val cancelled = ch != null && !ch.pressed && ch.isConsumed
                ev.changes.forEach { it.consume() }
                if (ch == null || cancelled) break
                if (!ch.pressed) {
                    released = true
                    break
                }
                val ppm = c.pxPerMin
                if (ppm <= 0f) continue
                val raw = (base + (ch.position.y - y0) / ppm).coerceIn(0f, DAY_MINUTES_F)
                val m = (Math.round(raw / NIGHT_STEP) * NIGHT_STEP) % DAY_MINUTES
                val next = if (kind == NIGHT_START) Night(true, m, e0) else Night(true, s0, m)
                if (!validNight(next.start, next.end)) continue
                val now = c.preview ?: c.night
                if (now.start != next.start || now.end != next.end) {
                    c.preview = next
                    e.haptics.tick()
                }
            }
        } finally {
            c.handleDragging = false
        }
        val p = c.preview
        if (!released || p == null || (p.start == c.night.start && p.end == c.night.end)) {
            c.preview = null
            return
        }
        e.actions.setNightHours(p.start, p.end)
    }

    /** Editing paused (billing spec): the gesture that would start an edit does not start; the notice says why. */
    private fun paused(e: GestureEnv): Boolean {
        if (e.actions.canEdit) return false
        gestures.lower()
        e.actions.editingPaused()
        return true
    }

    private fun open(task: String, occ: String?, e: GestureEnv) {
        gestures.lower()
        e.actions.openTask(task, occurrenceOf(occ))
    }

    /** Until the long-press timeout: a tap, a scroll (moved past the slop), a second finger (zoom), else a hold. */
    private suspend fun AwaitPointerEventScope.awaitHold(down: PointerInputChange): Hold {
        var result = Hold.HOLD
        val slop = viewConfiguration.touchSlop
        withTimeoutOrNull(viewConfiguration.longPressTimeoutMillis) {
            while (true) {
                val ev = awaitPointerEvent(PointerEventPass.Initial)
                if (ev.changes.count { it.pressed } > 1) {
                    result = Hold.ZOOM
                    break
                }
                val ch = ev.changes.firstOrNull { it.id == down.id }
                if (ch == null) {
                    result = Hold.CANCEL
                    break
                }
                if (!ch.pressed) {
                    // The system's cancel (gesture navigation, a call) comes as an up that is already consumed: no tap.
                    result = if (ch.isConsumed) Hold.CANCEL else Hold.TAP
                    // A tap is this layer's alone: consumed, the release never reaches a checkbox's own toggle.
                    ch.consume()
                    break
                }
                if ((ch.position - down.position).getDistance() > slop) {
                    result = Hold.SCROLL
                    break
                }
            }
        }
        return result
    }

    /** A lifted item's touch: a tap, or a drag past the slop (every event consumed); null when it went away. */
    private suspend fun AwaitPointerEventScope.awaitSlop(down: PointerInputChange): Hold? {
        val slop = viewConfiguration.touchSlop
        while (true) {
            val ev = awaitPointerEvent(PointerEventPass.Initial)
            val ch = ev.changes.firstOrNull { it.id == down.id } ?: return null
            val cancelled = !ch.pressed && ch.isConsumed
            ev.changes.forEach { it.consume() }
            if (cancelled) return null
            if (!ch.pressed) return Hold.TAP
            if ((ch.position - down.position).getDistance() > slop) {
                lastX = ch.position.x
                lastY = ch.position.y
                return Hold.SCROLL
            }
        }
    }

    // ---- The drag -----------------------------------------------------------------------------------------------

    private fun startDrag(p: Press, task: String?, occ: String?, virtual: Boolean, e: GestureEnv) {
        press = p
        fine = false
        stepKey = Long.MIN_VALUE
        grabTask = task
        grabOcc = occ
        current = task?.let { scheduleOfItem(e, it, occ, virtual) }
        look = task?.let { e.data.look(e.snapshot.reader, it) }
        proposal = Proposal.None
        gestures.ghost = null
        startNight()
        when (p) {
            is Press.Card -> gestures.source.value = p.id
            is Press.Bar -> gestures.source.value = p.id
            else -> gestures.source.value = null
        }
        update(e, force = true)
        // A body carried from the lift on: the shell's zones (the trash) show before the first move.
        handOver(e)
    }

    /** The drag's events until the pointer lifts, every one consumed; auto-scroll and edge paging run meanwhile. */
    private suspend fun AwaitPointerEventScope.drag(pointer: PointerId, e: GestureEnv, jobs: CoroutineScope) {
        // The edge loop runs only while the pointer is near an edge: a still finger elsewhere asks for no frames.
        var auto: Job? = null
        var cancelled = false
        var finished = false
        try {
            while (true) {
                val ev = awaitPointerEvent(PointerEventPass.Initial)
                val ch = ev.changes.firstOrNull { it.id == pointer }
                fine = ev.changes.count { it.pressed } > 1
                // The system's cancel comes as an up that is already consumed: the drag ends without a drop.
                cancelled = ch != null && !ch.pressed && ch.isConsumed
                ev.changes.forEach { it.consume() }
                if (ch == null || !ch.pressed) break
                lastX = ch.position.x
                lastY = ch.position.y
                if (handOver(e)) {
                    auto?.cancel()
                    auto = null
                    // Over another surface the night's hold stops; back over the calendar it counts afresh.
                    stopHold()
                    continue
                }
                update(e)
                if (nearEdge(e)) {
                    if (auto?.isActive != true) auto = jobs.launch { autoScroll(e) }
                } else {
                    auto?.cancel()
                    auto = null
                }
            }
            finished = true
        } finally {
            auto?.cancel()
            // A cancelled coroutine (the screen left composition) must not leave the ghost or a dimmed source behind.
            if (!finished) abandon()
        }
        val item = crossing
        val cross = e.cross
        when {
            cancelled -> abandon()

            // Released over another surface's zone: it runs its one call; the calendar writes nothing.
            item != null && cross != null && cross.drop(item, Offset(lastX, lastY)) -> {
                crossing = null
                abandon()
            }

            else -> {
                // Released over the calendar (a cross drag that went away has ended in `cross.drop` above).
                crossing = null
                away = false
                drop()
            }
        }
    }

    /**
     * A card's or bar's body move over another surface's zone: the task is handed to it (the ghost goes when the zone
     * draws it, the source stays dimmed); back over the calendar, its ghost is back. True while it is away.
     */
    private fun handOver(e: GestureEnv): Boolean {
        val cross = e.cross ?: return false
        val p = press
        val body = (p is Press.Card && p.part == CardPart.BODY) || (p is Press.Bar && p.part == BarPart.BODY)
        val task = grabTask
        if (!body || task == null) return false
        val item = crossing ?: crossItem(e, task, grabOcc)?.also { crossing = it } ?: return false
        val drawn = cross.move(item, Offset(lastX, lastY))
        if (drawn == null) {
            if (away) {
                away = false
                update(e, force = true)
            }
            return false
        }
        away = true
        if (drawn) gestures.ghost = null
        return true
    }

    /** What a calendar item of [task] carries to another surface. */
    private fun crossItem(e: GestureEnv, task: String, occ: String?): DragTask? {
        val t = e.snapshot.reader.tasks[task] ?: return null
        return DragTask(task, occ, t.title, t.rrule.isNotEmpty(), DragSurface.CALENDAR)
    }

    /** The drag ends with no call: the ghost and the dimmed source go (an auto-opened night collapses as it was). */
    private fun abandon() {
        val had = press != null
        press = null
        proposal = Proposal.None
        gestures.end()
        if (crossing != null) env().cross?.cancel()
        crossing = null
        away = false
        if (had) endNight(null, keepOpen = false)
    }

    // ---- Hide the night under a gesture (spec 2026-11-30 §5) ------------------------------------------------------

    /** A gesture starts: it holds the axis (a sync or a toggle waits for its end). */
    private fun startNight() {
        holdJob?.cancel()
        holdJob = null
        holdPiece = -1
        autoPiece = -1
        nightFrom = null
        gestures.nightHold = -1
        c.hold()
    }

    /**
     * Where the pointer is on the night ([strip]: the collapsed strip under it, -1: none): off a strip its minute is the
     * side the gesture comes from; resting on one starts the hold (its fill grows, the timer runs); leaving it stops the
     * hold at once. When the hold is full, the night opens under the gesture, anchored at the strip's top.
     */
    private fun trackNight(strip: Int, minute: Double?) {
        if (strip < 0 && minute != null) nightFrom = minute
        if (strip == holdPiece) return
        holdPiece = strip
        holdJob?.cancel()
        holdJob = null
        gestures.nightHold = strip
        if (strip < 0) return
        val scope = holdScope ?: return
        holdJob = scope.launch {
            if (c.motion) {
                gestures.holdFill.snapTo(0f)
                launch { gestures.holdFill.animateTo(1f, tween(NIGHT_HOLD_MS.toInt(), easing = LinearEasing)) }
            } else {
                gestures.holdFill.snapTo(1f)
            }
            delay(NIGHT_HOLD_MS)
            openUnder(strip)
        }
    }

    /** The hold stops (the pointer left the grid for another surface): no fill, no timer. */
    private fun stopHold() {
        holdJob?.cancel()
        holdJob = null
        holdPiece = -1
        gestures.nightHold = -1
    }

    /** The hold is full: the night opens under the gesture (auto-opened), and the gesture goes on on the open axis. */
    private fun openUnder(strip: Int) {
        if (press == null) return
        val axis = c.axis
        val piece = axis.pieces.getOrNull(strip) ?: return
        holdPiece = -1
        holdJob = null
        gestures.nightHold = -1
        autoPiece = strip
        c.showAxis(axisOf(c.night, open = true), piece.from.toDouble())
        update(env(), force = true)
    }

    /**
     * The gesture ended: the hold stops; an auto-opened night collapses again, anchored at [anchor] (the committed
     * card's start, so it stays where it was dropped; null: the strip's top, so the view returns to where it started),
     * unless [keepOpen] (a draw ending wholly inside it: the new task is in view when the editor closes).
     */
    private fun endNight(anchor: Double?, keepOpen: Boolean) {
        holdJob?.cancel()
        holdJob = null
        holdPiece = -1
        gestures.nightHold = -1
        val auto = autoPiece
        autoPiece = -1
        val strip = c.axis.pieces.getOrNull(auto)?.from?.toDouble()
        if (auto >= 0 && keepOpen) c.setNightOpen(true)
        c.release(anchor ?: strip)
    }

    /** Whether [s] (a draft) lies wholly inside the night the hold opened. */
    private fun insideAutoNight(s: Schedule, e: GestureEnv): Boolean {
        val piece = c.axis.pieces.getOrNull(autoPiece) ?: return false
        val card = cardOf(s, e.snapshot.zone) ?: return false
        return card.startMinute >= piece.from && card.endMinute <= piece.to
    }

    // ---- A task carried in from another surface (the Tasks panel) ---------------------------------------------------

    /**
     * A task of another surface is over the calendar at [local] (this layer's px): the ghost shows where it would land
     * (the web's sidebar drop). False when the calendar does not take it (a note, a closed or gone task, a gesture of
     * its own under way): the source keeps its own ghost. [scope] runs the edge loop.
     */
    fun enter(item: DragTask, local: Offset, scope: CoroutineScope): Boolean {
        if (press != null && !external) return false
        val e = env()
        if (!external) {
            val t = e.snapshot.reader.tasks[item.taskId]
            if (t == null || t.deleted_at != null || !t.isOpen || t.isNote) return false
            external = true
            gestures.lower()
            holdScope = scope
            startNight()
            press = Press.Sidebar(item.taskId)
            fine = false
            stepKey = Long.MIN_VALUE
            grabTask = item.taskId
            grabOcc = null
            current = scheduleOf(t)
            look = e.data.look(e.snapshot.reader, item.taskId)
            proposal = Proposal.None
            gestures.ghost = null
            gestures.source.value = null
        }
        lastX = local.x
        lastY = local.y
        update(e)
        if (nearEdge(e)) {
            if (externalAuto?.isActive != true) externalAuto = scope.launch { autoScroll(env()) }
        } else {
            externalAuto?.cancel()
            externalAuto = null
        }
        return true
    }

    /** The carried task left the calendar (or its drag ended elsewhere): its ghost goes. */
    fun leave() {
        if (!external) return
        externalAuto?.cancel()
        externalAuto = null
        external = false
        abandon()
    }

    /** The carried task released at [local]: one call, as for a drop of the calendar's own. */
    fun dropIn(local: Offset) {
        if (!external) return
        externalAuto?.cancel()
        externalAuto = null
        lastX = local.x
        lastY = local.y
        update(env())
        external = false
        drop()
    }

    // ---- A task placed by a tap (the Tasks screen's "Schedule" swipe: landscape spec §5.1) --------------------------

    /**
     * A touch while [item] waits to be placed: a tap drops it where it lands, as a drag of it from the Tasks panel would
     * (grid: timed at the slot with the default duration; lanes: all-day that day), one call; a hold shows its ghost,
     * which the same touch moves, and the release drops it; a scroll or a pinch is the calendar's as ever (the
     * placement waits on). A task the calendar does not take (a note, a closed or gone task) is refused (reject
     * haptic). Any drop or refusal ends the placement.
     */
    private suspend fun AwaitPointerEventScope.place(
        item: DragTask,
        down: PointerInputChange,
        e: GestureEnv,
        jobs: CoroutineScope
    ) {
        when (awaitHold(down)) {
            Hold.TAP -> {
                gestures.lower()
                if (enter(item, down.position, jobs)) dropIn(down.position) else e.haptics.reject()
                e.zones?.endPlacing()
            }

            Hold.SCROLL -> gestures.lower()

            Hold.ZOOM -> zoom(e, jobs)

            Hold.CANCEL -> Unit

            Hold.HOLD -> {
                gestures.lower()
                if (!enter(item, down.position, jobs)) {
                    e.haptics.reject()
                    e.zones?.endPlacing()
                    return
                }
                e.haptics.lift()
                followPlacing(item, down, jobs)
            }
        }
    }

    /** The held placement's ghost follows the finger; the release drops it, a system cancel drops nothing. */
    private suspend fun AwaitPointerEventScope.followPlacing(
        item: DragTask,
        down: PointerInputChange,
        jobs: CoroutineScope
    ) {
        var at = down.position
        var released = false
        try {
            while (true) {
                val ev = awaitPointerEvent(PointerEventPass.Initial)
                val ch = ev.changes.firstOrNull { it.id == down.id }
                val cancelled = ch != null && !ch.pressed && ch.isConsumed
                ev.changes.forEach { it.consume() }
                if (ch == null || cancelled) break
                if (!ch.pressed) {
                    released = true
                    break
                }
                at = ch.position
                enter(item, at, jobs)
            }
        } finally {
            if (released) {
                dropIn(at)
                env().zones?.endPlacing()
            } else {
                leave()
            }
        }
    }

    /** The pointer is where the grid auto-scrolls (near its top or bottom) or the ribbon pages (near a side). */
    private fun nearEdge(e: GestureEnv): Boolean {
        val top = headerH(e)
        val edge = EDGE_DP * density
        val side = PAGE_EDGE_DP * density
        val vertical = lastY >= top && (lastY < top + edge || lastY > height - edge)
        // The ribbon pages only while the pointer is over it horizontally (the web's rule: beyond its side is the panel).
        val inside = lastX >= 0f && lastX <= width
        return vertical || (inside && (lastX < e.gutterW + side || lastX > width - side))
    }

    private fun dayAt(x: Float, e: GestureEnv): Int {
        val geo = checkNotNull(c.geometry)
        val inside = x.coerceIn(e.gutterW, maxOf(e.gutterW, width - 1f)) - e.gutterW
        return geo.dayAtX(c.scrollLeft.doubleValue + inside)
    }

    private fun minuteAt(y: Float, e: GestureEnv): Double = c.minuteAtY(y - headerH(e) + c.scrollY.floatValue)

    private fun laneAt(y: Float, e: GestureEnv): Float =
        (y + c.headerScroll.floatValue - e.metrics.barInset) / e.metrics.lane

    /** Recomputes the proposal when the pointer crossed a step of what it proposes (a minute step, a day, a lane). */
    private fun update(e: GestureEnv, force: Boolean = false) {
        val p = press ?: return
        val snap = if (fine) Snap.FINE else Snap.GRID
        val inHeader = lastY < headerH(e)
        val day = dayAt(lastX, e)
        val minute = minuteAt(lastY, e)
        val lane = if (inHeader) floor(laneAt(lastY, e)).toInt().coerceAtLeast(0) else 0
        val strip = if (inHeader) -1 else c.stripAtY(lastY - headerH(e) + c.scrollY.floatValue)
        trackNight(strip, if (inHeader) null else minute)
        val key = stepKeyOf(p, inHeader, day, minute, lane, snap)
        if (!force && key == stepKey) return
        stepKey = key
        val point: Point = if (inHeader) HeaderPoint(day) else GridPoint(day, minute)
        val ctx = GestureCtx(
            snap,
            e.snapshot.zone,
            e.snapshot.prefs.defaultDurationMin,
            click = false,
            axis = c.axis,
            nightFrom = nightFrom
        )
        val next = if (p is Press.Slot) {
            val to = if (point is GridPoint) point.minute else p.at.minute
            val range = draftRange(p.at.minute, to, ctx.defaultDurationMin, snap)
            draftOn(p.at.day, range, ctx, if (to >= p.at.minute) Fixed.START else Fixed.END)
        } else {
            propose(p, current, point, ctx)
        }
        val changed = next != proposal
        proposal = next
        // A bar's body over its own start day in the lanes proposes no change, but its drop is a reorder there
        // (`headerDrop`): the ghost stands in the lane under the finger (owner 2026-11-24: a refused ghost read as
        // "the order cannot change").
        val reorder = next == Proposal.None && inHeader && p is Press.Bar && p.part == BarPart.BODY
        val ghost = ghostOf(next, lane, e)
            ?: (
                if (reorder) {
                    restingGhost(
                        p,
                        e
                    )?.copy(lane = lane.coerceAtMost(maxOf(0, e.header.laneCount - 1)))
                } else {
                    null
                }
                )
            ?: gestures.ghost?.copy(allowed = false)
            ?: restingGhost(p, e)
        gestures.ghost = ghost
        if (changed && !force && next != Proposal.None) e.haptics.tick()
    }

    /** One number that changes when the proposal can: the area, the day, the lane, the step, the snap. */
    private fun stepKeyOf(p: Press, inHeader: Boolean, day: Int, minute: Double, lane: Int, snap: Snap): Long {
        val step = when {
            inHeader -> 0
            p is Press.Card && p.part == CardPart.BODY -> snapMinute(minute - p.at.minute, snap.step, Rounding.ROUND)
            p is Press.Card -> snapMinute(minute, snap.step, Rounding.ROUND)
            p is Press.Slot -> snapMinute(minute, snap.step, Rounding.FLOOR) * 2 + 1
            p is Press.Bar && p.part == BarPart.BODY -> snapMinute(minute, snap.step, Rounding.FLOOR)
            p is Press.Sidebar -> snapMinute(minute, snap.step, Rounding.FLOOR)
            else -> 0
        }
        val area = if (inHeader) 1L else 0L
        return (area shl 62) or ((day.toLong() and 0xFFFFF) shl 40) or ((lane.toLong() and 0xFF) shl 32) or
            ((step.toLong() and 0x7FFFFFF) shl 4) or snap.ordinal.toLong()
    }

    /** The ghost a proposal shows, or null for `None` (the ghost stays where it was, refused). */
    private fun ghostOf(p: Proposal, lane: Int, e: GestureEnv): Ghost? {
        val s = when (p) {
            is Proposal.Draft -> p.schedule
            is Proposal.Change -> p.schedule
            Proposal.None -> return null
        }
        return ghostOfSchedule(s, lane, e, allowed = true)
    }

    private fun ghostOfSchedule(s: Schedule, lane: Int, e: GestureEnv, allowed: Boolean): Ghost? {
        val zone = e.snapshot.zone
        val locale = e.snapshot.locale
        val card = cardOf(s, zone)
        if (card != null) {
            val ends = formatTimeRange(card.startMinute, card.endMinute, e.hour12)
            val text = "${ends.start}–${ends.end}"
            return Ghost(false, card.day, card.day, card.startMinute, card.endMinute, 0, allowed, look, text)
        }
        val (from, to, startMin) = when (s) {
            is Schedule.AllDay -> Triple(
                epochDayOfIso(s.start) ?: return null,
                epochDayOfIso(s.end) ?: return null,
                null
            )

            is Schedule.Timed -> {
                val w = com.todopia.model.schedule.wallOf(s, zone)
                Triple(w.startDay.toEpochDay().toInt(), w.endDay.toEpochDay().toInt(), w.startMinute)
            }

            Schedule.None -> return null
        }
        val first = formatDay(localDateOfEpochDay(from), DayStyle.CHIP, locale)
        val dates = if (to == from) first else "$first – ${formatDay(localDateOfEpochDay(to), DayStyle.CHIP, locale)}"
        val text = if (startMin == null) dates else "${formatTime(startMin, e.hour12)}, $dates"
        return Ghost(true, from, to, 0, 0, lane, allowed, look, text)
    }

    /** The ghost of a drag that has proposed nothing yet: the item where it stands. */
    private fun restingGhost(p: Press, e: GestureEnv): Ghost? {
        val s = current ?: return null
        val lane = if (p is Press.Bar) e.header.bar(p.id)?.lane ?: 0 else 0
        return ghostOfSchedule(s, lane, e, allowed = true)
    }

    /** The drop: one call for the proposal, or a reorder in the header, or nothing. */
    private fun drop() {
        val p = press ?: return
        // The frame as it is now: the ribbon may have paged since the touch went down (the bars of the new window).
        val e = env()
        press = null
        val result = proposal
        val inHeader = lastY < headerH(e)
        gestures.end()
        val task = grabTask
        val occDate = occurrenceOf(grabOcc)
        // An auto-opened night collapses around what was committed (a card's start), else around its strip's top.
        val committed = when (result) {
            is Proposal.Draft -> result.schedule
            is Proposal.Change -> result.schedule
            Proposal.None -> null
        }
        val anchor = committed?.let { cardOf(it, e.snapshot.zone) }?.startMinute?.toDouble()
        val keepOpen = result is Proposal.Draft && p is Press.Slot && insideAutoNight(result.schedule, e)
        endNight(anchor, keepOpen)
        when (result) {
            is Proposal.Draft -> {
                e.haptics.confirm()
                e.actions.createDraft(draftOf(result.schedule, e))
            }

            is Proposal.Change -> {
                if (task == null) return
                e.haptics.confirm()
                val intoHeader =
                    inHeader && (p is Press.Card || p is Press.Sidebar || (p is Press.Bar && p.part == BarPart.BODY))
                if (intoHeader) {
                    headerDrop(
                        p,
                        task,
                        occDate,
                        result.schedule,
                        e
                    )
                } else {
                    e.actions.reschedule(task, occDate, result.schedule)
                }
            }

            Proposal.None -> if (task != null && inHeader && p is Press.Bar && p.part == BarPart.BODY) {
                headerDrop(p, task, occDate, null, e)
            }
        }
    }

    /** A drop in the all-day lanes: the place among the bars of the new start day, and its keys. */
    private fun headerDrop(p: Press, task: String, occDate: LocalDate?, schedule: Schedule?, e: GestureEnv) {
        val day = dayAt(lastX, e)
        val startDay = when (p) {
            is Press.Bar -> e.header.bar(p.id)?.let { it.from + (day - p.at.day) } ?: day
            else -> day
        }
        val group = e.header.bars.filter { it.from == startDay }
        val rows = group.map { GroupRow(it.task, it.headerKey, it.lane) }
        val after = afterAt(rows, task, laneAt(lastY, e))
        val copy = schedule != null && occDate != null
        val keys = headerKeys(group.map { HeaderBar(it.task, it.headerKey) }, task, after, copy)
        if (keys == null && schedule == null) return
        val place = HeaderPlace(localDateOfEpochDay(startDay), after, keys?.others.orEmpty())
        e.actions.headerMove(task, occDate, schedule, keys?.key, place)
    }

    private fun draftOf(s: Schedule, e: GestureEnv): DraftSchedule = when (s) {
        is Schedule.Timed -> DraftSchedule.Timed(s.startAt, s.endAt, e.snapshot.zone)

        is Schedule.AllDay -> DraftSchedule.AllDay(
            checkNotNull(parseIsoDate(s.start)),
            checkNotNull(parseIsoDate(s.end))
        )

        Schedule.None -> error("a draft always has a date")
    }

    /** While dragging: the grid scrolls near its top and bottom edge, the ribbon pages after a hover at its sides. */
    private suspend fun autoScroll(e: GestureEnv) {
        var hoverSide = 0
        var hoverSince = 0L
        val edge = EDGE_DP * density
        val maxStep = MAX_STEP_DP * density
        val pageEdge = PAGE_EDGE_DP * density
        while (nearEdge(e)) {
            val now = withFrameMillis { it }
            val top = headerH(e)
            val y = lastY
            if (y >= top) {
                val dy = when {
                    y < top + edge -> -maxStep * (1f - (y - top) / edge)
                    y > height - edge -> maxStep * (1f - (height - y) / edge)
                    else -> 0f
                }
                if (dy != 0f) c.gridScroll.dispatchRawDelta(dy)
            }
            val side = when {
                lastX < 0f || lastX > width -> 0
                lastX < e.gutterW + pageEdge -> -1
                lastX > width - pageEdge -> 1
                else -> 0
            }
            if (side == 0) {
                hoverSide = 0
            } else if (side != hoverSide) {
                hoverSide = side
                hoverSince = now
            } else if (now - hoverSince >= HOVER_MS) {
                page(side)
                hoverSince = withFrameMillis { it }
            }
            update(e)
        }
    }

    /** One page sideways: a day in Day and N days, a week in Week, landing on a day edge. */
    private suspend fun page(side: Int) {
        if (c.geometry == null) return
        val days = if (c.shownKind == CalendarViewKind.WEEK) 7 else 1
        val target = c.targetOf(c.leftDay.intValue + side * days, weekStartOf()) ?: return
        val delta = (target - c.scrollLeft.doubleValue).toFloat()
        if (delta != 0f) c.ribbonScroll.animateScrollBy(delta, tween(PAGE_MS))
        c.settle(target)
    }

    private fun weekStartOf(): Int = env().snapshot.prefs.weekStart

    /** Two fingers: the time axis zooms around their middle until they lift; the state is reported at the end. */
    private suspend fun AwaitPointerEventScope.zoom(e: GestureEnv, jobs: CoroutineScope) {
        gestures.lower()
        jobs.launch { c.gridScroll.stopScroll() }
        while (true) {
            val ev = awaitPointerEvent(PointerEventPass.Initial)
            if (ev.changes.count { it.pressed } >= 2) {
                val factor = ev.calculateZoom()
                val centroid = ev.calculateCentroid(useCurrent = true)
                if (factor != 1f && centroid.isSpecified) c.zoom(factor, (centroid.y - headerH(e)).coerceAtLeast(0f))
            }
            ev.changes.forEach { it.consume() }
            if (ev.changes.none { it.pressed }) break
        }
        c.report(e.actions)
    }

    /** The header's bottom border dragged: its height follows in lanes; the drop sets the collapsed height. */
    private suspend fun AwaitPointerEventScope.resizeHeader(down: PointerInputChange, e: GestureEnv) {
        val start = c.shownLanes(e.header.laneCount)
        down.consume()
        val pointer = down.id
        var lanes = start
        while (true) {
            val ev = awaitPointerEvent(PointerEventPass.Initial)
            val ch = ev.changes.firstOrNull { it.id == pointer }
            val cancelled = ch != null && !ch.pressed && ch.isConsumed
            ev.changes.forEach { it.consume() }
            if (cancelled) {
                lanes = start
                break
            }
            if (ch == null || !ch.pressed) break
            lanes = (start + (ch.position.y - down.position.y) / e.metrics.lane)
                .coerceIn(
                    com.todopia.model.view.MIN_HEADER_LANES.toFloat(),
                    com.todopia.model.view.MAX_HEADER_LANES.toFloat()
                )
            c.headerDrag.floatValue = lanes
        }
        c.setHeaderLanes(floor(lanes + 0.5f).toInt())
        c.report(e.actions)
    }
}

/** The schedule of an item: a virtual occurrence's own (its series' rule at its date), else the task's; null if gone. */
internal fun scheduleOfItem(e: GestureEnv, task: String, occ: String?, virtual: Boolean): Schedule? {
    val t = e.snapshot.reader.tasks[task]?.takeIf { it.deleted_at == null } ?: return null
    if (virtual && occ != null) {
        val series = Series.of(t) ?: return null
        return series.occurrenceSchedule(epochDayOfIso(occ) ?: return null)
    }
    return scheduleOf(t).takeIf { it != Schedule.None }
}

/** How far a bar's content shifts right to stay at the days' left edge while the bar starts off screen. */
internal fun stickyShift(m: Metrics, b: BarModel, colW: Float, visibleLeft: Float): Float {
    val left = m.barLeft(b, colW)
    val room = m.barWidth(b, colW) - m.checkZone * 2
    return (visibleLeft - left).coerceIn(0f, maxOf(0f, room))
}

private const val DAY_MINUTES = 1440
private const val DAY_MINUTES_F = 1440f
