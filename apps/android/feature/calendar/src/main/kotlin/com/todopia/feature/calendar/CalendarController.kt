package com.todopia.feature.calendar

import androidx.compose.animation.core.AnimationSpec
import androidx.compose.animation.core.FastOutSlowInEasing
import androidx.compose.animation.core.animate
import androidx.compose.animation.core.tween
import androidx.compose.foundation.gestures.ScrollableState
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableDoubleStateOf
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import com.todopia.core.epochDayInt
import com.todopia.core.localDateOfEpochDay
import com.todopia.feature.calendar.ribbon.clampScrollLeft
import com.todopia.feature.calendar.ribbon.clampScrollY
import com.todopia.feature.calendar.ribbon.composedMinutes
import com.todopia.feature.calendar.ribbon.leftDay
import com.todopia.feature.calendar.ribbon.rightDay
import com.todopia.feature.calendar.ribbon.scrollForNow
import com.todopia.feature.calendar.ribbon.scrollOf
import com.todopia.feature.calendar.ribbon.zoomedScroll
import com.todopia.model.view.CANVAS_RADIUS
import com.todopia.model.view.CalendarViewKind
import com.todopia.model.view.CalendarViewState
import com.todopia.model.view.Geometry
import com.todopia.model.view.MAX_HEADER_LANES
import com.todopia.model.view.MIN_HEADER_LANES
import com.todopia.model.view.Night
import com.todopia.model.view.Piece
import com.todopia.model.view.STRIP_PX
import com.todopia.model.view.TimeAxis
import com.todopia.model.view.axisOf
import com.todopia.model.view.clampPxPerMin
import com.todopia.model.view.dayAtX
import com.todopia.model.view.dayHeight
import com.todopia.model.view.isIdentity
import com.todopia.model.view.minuteOf
import com.todopia.model.view.nightPieces
import com.todopia.model.view.pieceOf
import com.todopia.model.view.reanchorShift
import com.todopia.model.view.sameAxis
import com.todopia.model.view.stripAt
import com.todopia.model.view.stripCount
import com.todopia.model.view.visibleMin
import com.todopia.model.view.weekStartDay
import com.todopia.model.view.xOfDay
import com.todopia.model.view.yAt
import kotlin.math.abs
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch

/** Minutes in a day. */
internal const val DAY_MINUTES = 1440

/** The days composed beyond the visible ones on each side at rest (Day, 2 and 3 days): the next swipe's days. */
internal const val REST_MARGIN_DAYS = 2

/** The open's unfold and the collapse's settle (owner 2026-11-30, spec §2): a draw-only animation. */
internal const val NIGHT_REVEAL_MS = 200

/** Which way the night last switched: the reveal draws the unfold (open) or the settle (collapse). */
internal enum class NightReveal { NONE, OPEN, COLLAPSE }

/**
 * The calendar's live view state (M3a §6, spec §8.2): the view, the ribbon's offset, the grid's vertical offset and
 * zoom, the header's lanes, and the days and minutes worth composing. Values that change per frame (offsets, zoom)
 * are snapshot states read only in layout and draw (root invariant 12: zoom changes only the px-per-minute value);
 * the composed window, the left day and the composed minutes are written from layout when they change, so a scroll
 * recomposes only when it crosses a day or a bucket. Main thread only.
 */
@Stable
internal class CalendarController(initial: CalendarState, homeDay: Int, density: Float, night: Night = Night.DEFAULT) {
    var density: Float = density

    /** The view (Day / N days / Week and the persisted fields); composition reads it. */
    var view: CalendarViewState by mutableStateOf(initial.view)
        private set

    /** A narrow window: at most 3 days show ([shownKind], [span]); set by the screen. */
    var compact: Boolean by mutableStateOf(false)

    /**
     * A short calendar (a phone in landscape, under `DENSE_BELOW`): the all-day lanes show one lane until expanded
     * (owner 2026-11-24: the grid needs the height); set by the screen.
     */
    var dense: Boolean by mutableStateOf(false)

    /** The view the ribbon shows: the stored one, at most the window's days (`shownKind` of `ViewRules.kt`). */
    val shownKind: CalendarViewKind get() = view.shownKind(compact)

    /** The days the ribbon shows at once: the stored view's, at most the window's most. */
    val span: Int get() = view.shownSpan(compact)

    /** The ribbon's canvas middle day; moves at rest when the scroll drifts far from it (model `reanchorShift`). */
    var origin: Int by mutableIntStateOf(initial.firstDay?.epochDayInt ?: homeDay)
        private set

    /** The ribbon's offset in canvas px (layout and draw only). */
    val scrollLeft = mutableDoubleStateOf(0.0)

    /** The geometry the ribbon is laid out with (set by the screen when the width, the view or the origin change). */
    var geometry: Geometry? = null
        private set

    /** The left visible day and the days composed (visible ± 1): written from layout when they change. */
    val leftDay = mutableIntStateOf(initial.firstDay?.epochDayInt ?: homeDay)
    val windowFrom = mutableIntStateOf(0)
    val windowTo = mutableIntStateOf(-1)

    /** The time grid's vertical offset in px and its zoom in dp (the web's px) per minute. */
    val scrollY = mutableFloatStateOf(0f)
    val dpPerMin = mutableFloatStateOf(initial.view.pxPerMin.toFloat())

    /** The grid's visible height in px (set by its measure; 0 before). */
    var viewportH: Float = 0f

    /** The minutes composed (`composedMinutes`, packed); written from layout when it changes. */
    val minutes = mutableIntStateOf(composedMinutes(0f, 0f, 1f))

    /** The stored top minute, applied at the grid's first measure (null: now at a third of the height). */
    private var pendingTop: Int? = initial.scrollMinute

    /** The header's live height in lanes while its border is dragged (fractional), else NaN. */
    val headerDrag = mutableFloatStateOf(Float.NaN)

    /** The lanes the composed window's bars use (set by the header at each composition). */
    var headerLaneCount: Int = 0

    /** The header lanes' vertical offset in px (bars that need more lanes than it shows scroll). */
    val headerScroll = mutableFloatStateOf(0f)

    /** A day to align the left edge on after the next geometry (a view switch to Week, Today). */
    private var alignDay: Int? = null

    val pxPerMin: Float get() = dpPerMin.floatValue * density

    // ---- Hide the night (spec 2026-11-30, ADR 0056): the axis requested and the axis shown ----

    /** The synced night (the preference), set by the screen ([requestNight]); draw reads it. */
    var night: Night by mutableStateOf(night)
        private set

    /** The device's open state (not kept: collapsed whenever the calendar is made). */
    var nightOpened: Boolean by mutableStateOf(false)
        private set

    /** A handle's live range while it drags (the open wash and the handles follow it), else null. */
    var preview: Night? by mutableStateOf(null)

    /**
     * The axis the grid shows and measures with (every y, the floor, the zoom anchor, the gestures). It equals the
     * requested one ([axisOf] of [night] and [nightOpened]) except while a gesture holds the ribbon ([hold]): a change
     * then waits for the release, and only [showAxis] applies one (the hold to open, its collapse).
     */
    var axis: TimeAxis by mutableStateOf(axisOf(night, false))
        private set

    private var held = false

    /** A collapsed strip's height in px (24 dp, the model's `STRIP_PX`). */
    val stripPx: Float get() = (STRIP_PX * density).toFloat()

    /** The y of wall minute [m] in the day, px (layout and draw only: it reads the zoom and the axis). */
    fun yOf(m: Int): Float = yAt(axis, m.toDouble(), pxPerMin.toDouble(), stripPx.toDouble()).toFloat()

    fun yOf(m: Double): Float = yAt(axis, m, pxPerMin.toDouble(), stripPx.toDouble()).toFloat()

    /** The wall minute at [y] px of the day (a strip's proportional one on a collapsed strip). */
    fun minuteAtY(y: Float): Double = minuteOf(axis, y.toDouble(), pxPerMin.toDouble(), stripPx.toDouble())

    /** The collapsed strip under [y] px of the day, else -1. */
    fun stripAtY(y: Float): Int = stripAt(axis, y.toDouble(), pxPerMin.toDouble(), stripPx.toDouble())

    /** A handle drags: its preview stays until its release, whatever range arrives meanwhile (it commits its own). */
    var handleDragging = false

    /** The preference as it is now (the screen's side effect): the axis follows unless held. */
    fun requestNight(next: Night) {
        if (next == night) return
        night = next
        if (!handleDragging) preview = null
        sync(null)
    }

    private var openKey: Night? = null
    private var openList: List<Piece> = emptyList()

    /**
     * The open night's pieces as shown (a handle's preview included), for its wash and dimmed hours; none while
     * collapsed or off. Kept per range, so a draw pass allocates nothing.
     */
    fun openNightPieces(): List<Piece> {
        if (axis.pieces.isEmpty() || axis.collapsed) return emptyList()
        val n = preview ?: night
        if (n != openKey) {
            openKey = n
            openList = nightPieces(n.start, n.end)
        }
        return openList
    }

    /** Opens or collapses the night on this device (the strip's tap, the collapse button, a reveal). */
    fun setNightOpen(open: Boolean) {
        if (open == nightOpened) return
        nightOpened = open
        sync(null)
    }

    /** A gesture starts: the axis shown stays until [release] (a sync, a toggle waits). */
    fun hold() {
        held = true
    }

    /** Whether a gesture holds the axis. */
    val isHeld: Boolean get() = held

    /** The gesture ended: the requested axis applies, keeping minute [anchor] in place (null: the default anchor). */
    fun release(anchor: Double?) {
        held = false
        sync(anchor)
    }

    private fun sync(anchor: Double?) {
        if (held) return
        val next = axisOf(night, nightOpened)
        if (!sameAxis(next, axis)) showAxis(next, anchor)
    }

    /**
     * Where the open's unfold or the collapse's settle stands, 0 to 1 (draw only), and which it is: both set in the
     * same step as the axis, so no frame shows the new axis without its mask.
     */
    val reveal = mutableFloatStateOf(1f)
    var revealKind: NightReveal by mutableStateOf(NightReveal.NONE)
        private set
    private var revealJob: Job? = null

    /** The screen's scope and motion setting, for the reveal (none without motion or before the screen sets them). */
    var revealScope: CoroutineScope? = null
    var motion: Boolean = true

    /**
     * Shows [next] now, even while held (ADR 0056 §5), keeping minute [anchor] where it is on screen (null: the top of
     * the first changed piece in view, else the minute at the grid's top, or the end of a strip there). A zoom below
     * the new floor is raised. Just opened or collapsed (the same pieces), the reveal plays.
     */
    fun showAxis(next: TimeAxis, anchor: Double? = null) {
        val prev = axis
        if (sameAxis(prev, next)) return
        val flipped = prev.pieces == next.pieces && prev.collapsed != next.collapsed
        // The mask's first frame with the axis's (no frame of the open night before its unfold starts).
        if (flipped) startReveal(if (next.collapsed) NightReveal.COLLAPSE else NightReveal.OPEN)
        if (!placed || viewportH <= 0f) {
            axis = next
        } else {
            val m = anchor ?: anchorMinute(prev, next)
            if (m == null) {
                axis = next
            } else {
                val onScreen = yOf(m) - scrollY.floatValue
                axis = next
                val floor = floorDpPerMin()
                if (dpPerMin.floatValue < floor) dpPerMin.floatValue = floor
                scrollY.floatValue = clampScrollY(yOf(m) - onScreen, contentHeight, viewportH)
            }
            scrollY.floatValue = clampScrollY(scrollY.floatValue, contentHeight, viewportH)
            syncMinutes()
        }
        if (flipped) runReveal()
    }

    /**
     * The minute that keeps its place (port of Ribbon.svelte `shownAxis`): the first changed piece's top when it is at
     * or below the grid's top; else the minute at the grid's top, unless it is hidden in either axis (on the old strip,
     * or inside a piece of the new collapsed one): then that piece's end, the first minute visible in both. Null:
     * nothing changed that moves anything.
     */
    private fun anchorMinute(prev: TimeAxis, next: TimeAxis): Double? {
        val change = firstChange(prev, next) ?: return null
        val top = scrollY.floatValue
        if (yOf(change) >= top) return change.toDouble()
        val strip = stripAtY(top)
        if (strip >= 0) return prev.pieces[strip].to.toDouble()
        val minute = minuteAtY(top)
        val inNext = pieceOf(next, minute.toInt())
        return if (inNext != null) next.pieces[inNext].to.toDouble() else minute
    }

    /** The first minute where two axes differ (a piece one has and the other has not), or null. */
    private fun firstChange(a: TimeAxis, b: TimeAxis): Int? {
        val pa = if (isIdentity(a)) emptyList() else a.pieces
        val pb = if (isIdentity(b)) emptyList() else b.pieces
        var first: Int? = null
        for (p in pa) if (p !in pb && (first == null || p.from < first)) first = p.from
        for (p in pb) if (p !in pa && (first == null || p.from < first)) first = p.from
        return first
    }

    private fun startReveal(kind: NightReveal) {
        revealJob?.cancel()
        if (!motion || revealScope == null) {
            revealKind = NightReveal.NONE
            reveal.floatValue = 1f
            return
        }
        revealKind = kind
        reveal.floatValue = 0f
    }

    private fun runReveal() {
        val scope = revealScope ?: return
        if (revealKind == NightReveal.NONE) return
        revealJob = scope.launch {
            animate(0f, 1f, animationSpec = tween(NIGHT_REVEAL_MS, easing = FastOutSlowInEasing)) { v, _ ->
                reveal.floatValue = v
            }
        }
    }

    /**
     * The open night's controls (the two handles, the collapse button) as `left, top, right, bottom` px of the grid's
     * viewport and their kind ([NIGHT_START], [NIGHT_WAKE], [NIGHT_COLLAPSE]), written from their layout: the gesture
     * layer hit-tests them and runs their tap and drag (the calendar's one delegated touch handler; a control wider
     * than the gutter reaches over the first column).
     */
    private val nightHits = FloatArray(MAX_NIGHT_HITS * 4)
    private val nightKinds = IntArray(MAX_NIGHT_HITS)
    private var nightHitCount = 0

    fun clearNightHits() {
        nightHitCount = 0
    }

    fun addNightHit(kind: Int, left: Float, top: Float, right: Float, bottom: Float) {
        if (nightHitCount >= MAX_NIGHT_HITS) return
        nightKinds[nightHitCount] = kind
        val i = nightHitCount++ * 4
        nightHits[i] = left
        nightHits[i + 1] = top
        nightHits[i + 2] = right
        nightHits[i + 3] = bottom
    }

    /** The night control at ([x], [y]) px of the grid's viewport (its kind), else -1. */
    fun nightControlAt(x: Float, y: Float): Int {
        for (k in nightHitCount - 1 downTo 0) {
            val i = k * 4
            if (x >= nightHits[i] && x < nightHits[i + 2] && y >= nightHits[i + 1] && y < nightHits[i + 3]) {
                return nightKinds[k]
            }
        }
        return -1
    }

    /** The day's height in px on the axis shown (the identity: 1440 minutes). */
    val contentHeight: Float get() = dayHeight(axis, pxPerMin.toDouble(), stripPx.toDouble()).toFloat()

    /**
     * Scrolls the ribbon: [delta] px forward (a horizontal [ScrollableState]'s consumer: a drag, or a page step's
     * animation). Any of them takes over from a running settle ([settleTo]): a horizontal drag during the settle
     * pages on from where the ribbon is.
     */
    val ribbonScroll = ScrollableState { delta ->
        settle?.cancel()
        paused = null
        moveRibbon(delta)
    }

    /**
     * The settle after a swipe ([com.todopia.feature.calendar.ribbon.RibbonFling]) runs here, outside [ribbonScroll]:
     * a fling inside a scrollable makes Compose hand every new touch to that scrollable until the fling ends, so a
     * vertical drag right after a swipe scrolled nothing for the spring's half a second to a second (owner
     * 2026-11-30, POCO M6 Pro). Now a new touch goes where it points at once: the hours scroll while the days still
     * land on their page.
     */
    private var settle: Job? = null

    /** A settle animation is running (the ribbon is moving although no gesture holds it). */
    val settling = mutableStateOf(false)

    /** The running settle's target, spec and scope, kept so a touch can pause it and its lift resume it. */
    private var settleTarget: Settle? = null
    private var paused: Settle? = null

    private class Settle(val target: Double, val spec: AnimationSpec<Float>, val scope: CoroutineScope)

    /**
     * A finger came down on the calendar: a running settle stops where it is, so what the finger touched stays under
     * it (a card held right after a swipe lifts and drags, owner 2026-11-24), while a vertical drag scrolls the hours
     * at once. [touchUp] finishes the settle unless the finger dragged the ribbon itself.
     */
    fun touchDown() {
        val s = settleTarget ?: return
        if (settle?.isActive != true) return
        settle?.cancel()
        paused = s
    }

    /** The last finger lifted: a paused settle goes on to its page (a horizontal drag meanwhile took it over). */
    fun touchUp() {
        val p = paused ?: return
        paused = null
        settleTo(p.target, 0f, p.spec, p.scope)
    }

    private fun moveRibbon(delta: Float): Float {
        val geo = geometry ?: return 0f
        val old = scrollLeft.doubleValue
        val next = geo.clampScrollLeft(old + delta)
        scrollLeft.doubleValue = next
        return (next - old).toFloat()
    }

    /**
     * Animates the ribbon to [target] (a page edge) with [spec] from [velocity] px/s in [scope]; replaces a running
     * settle. Without [spec] it jumps. The last step lands exactly on [target].
     */
    fun settleTo(target: Double, velocity: Float, spec: AnimationSpec<Float>?, scope: CoroutineScope) {
        settle?.cancel()
        val distance = (target - scrollLeft.doubleValue).toFloat()
        if (spec == null || distance == 0f) {
            moveRibbon(distance)
            return
        }
        settling.value = true
        settleTarget = Settle(target, spec, scope)
        settle = scope.launch {
            try {
                var last = 0f
                animate(0f, distance, velocity, spec) { value, _ ->
                    moveRibbon(value - last)
                    last = value
                }
                // The float steps may stop a fraction short of the edge.
                moveRibbon((target - scrollLeft.doubleValue).toFloat())
            } finally {
                settling.value = false
                settleTarget = null
            }
        }
    }

    /** Scrolls the grid vertically by [delta] px. */
    val gridScroll = ScrollableState { delta ->
        val old = scrollY.floatValue
        val next = clampScrollY(old + delta, contentHeight, viewportH)
        scrollY.floatValue = next
        next - old
    }

    /** The day shown at the left after a geometry change: the current left day, a pending alignment, or the start. */
    fun layOut(next: Geometry) {
        val prev = geometry
        val target = alignDay
        alignDay = null
        geometry = next
        val left = when {
            target != null -> target
            prev == null -> leftDay.intValue
            else -> null
        }
        if (left != null) {
            scrollLeft.doubleValue = next.scrollOf(left)
        } else if (prev != null) {
            // Keep the left day and the share of it scrolled past (an origin move, a resize, a new span).
            val s = scrollLeft.doubleValue
            val day = prev.dayAtX(s)
            val share = (s - prev.xOfDay(day)) / prev.colW
            scrollLeft.doubleValue = next.clampScrollLeft(next.xOfDay(day) + share * next.colW)
        }
        syncWindow(next)
    }

    /**
     * Whether the composed window may hold days beyond the visible ±1: false until the screen's first frame is drawn
     * (the start composes no more than it shows; set by the screen), then true.
     */
    var warm = false

    /**
     * Updates the left day and the composed window from the offset; true when either changed. At rest (and [warm]) the
     * window is the visible days and [restMargin] more on each side, so a swipe finds the next days composed; while the
     * ribbon moves it stays as it is as long as it holds the visible days ±1 (a day crossed mid-swipe recomposes nothing:
     * owner 2026-11-24, the ribbon stuttered with many tasks), else it becomes those.
     */
    fun syncWindow(geo: Geometry = checkNotNull(geometry)): Boolean {
        val s = scrollLeft.doubleValue
        val left = geo.leftDay(s)
        val right = geo.rightDay(s)
        val moving = ribbonScroll.isScrollInProgress || settling.value
        val margin = restMargin()
        var from = left - 1
        var to = right + 1
        if (warm && !moving) {
            from = left - margin
            to = right + margin
        } else if (windowFrom.intValue <= from && windowTo.intValue >= to) {
            from = windowFrom.intValue
            to = windowTo.intValue
        }
        if (!moving) restDay = left
        var changed = false
        if (leftDay.intValue != left) {
            leftDay.intValue = left
            changed = true
        }
        if (windowFrom.intValue != from || windowTo.intValue != to) {
            windowFrom.intValue = from
            windowTo.intValue = to
            changed = true
        }
        return changed
    }

    /** The left day while the ribbon last stood still: N days' fling turns its page from there (`RibbonFling`). */
    var restDay: Int = leftDay.intValue

    /** The ribbon's rests so far: a new one packs the all-day lanes afresh (`CalendarData.header`). */
    val rests = mutableIntStateOf(0)

    /** The days composed beyond the visible ones on each side at rest: two, or a page of a wider view. */
    private fun restMargin(): Int = maxOf(REST_MARGIN_DAYS, if (span > REST_MARGIN_DAYS + 1) span else 0)

    /**
     * At rest: the canvas re-anchors when the scroll drifted far from its origin (the next geometry keeps the day), and
     * the composed window widens around the visible days.
     */
    fun rest() {
        rests.intValue++
        val geo = geometry ?: return
        val shift = geo.reanchorShift(scrollLeft.doubleValue)
        if (shift != 0) origin += shift
        syncWindow(geo)
    }

    /** The screen's first frame is drawn: the window may widen ([warm]). */
    fun warmUp() {
        if (warm) return
        warm = true
        geometry?.let(::syncWindow)
    }

    /** Places the grid at every measure: the first time at the stored top minute, else now at a third of the height. */
    fun placeGrid(viewport: Float, nowMinute: Int) {
        viewportH = viewport
        // A zoom stored on a taller screen, or before the grid was measured, is raised to this screen's floor.
        val floor = floorDpPerMin()
        if (dpPerMin.floatValue < floor) dpPerMin.floatValue = floor
        val y = if (placed) {
            scrollY.floatValue
        } else {
            val top = pendingTop
            if (top != null) yOf(top) else scrollForNow(axis, nowMinute, pxPerMin, viewport, stripPx)
        }
        scrollY.floatValue = clampScrollY(y, contentHeight, viewport)
        placed = true
        pendingTop = null
        syncMinutes()
    }

    /** Whether the grid has been placed (its first offset set). */
    var placed = false
        private set

    /**
     * Places the grid before its first measure, from the viewport height the screen derives from its own constraints
     * ([viewport] px): the composed minutes are then known in the first composition, so the first frame already holds
     * the cards (otherwise the first measure places the grid and the cards come a frame later). The measure corrects
     * a pixel of difference. For the grid not yet [placed].
     */
    fun placeGridEarly(viewport: Float, nowMinute: Int) {
        if (viewport > 0f) placeGrid(viewport, nowMinute)
    }

    /** Updates the composed minutes from the offset and zoom; true when they changed. */
    fun syncMinutes(): Boolean {
        val m = composedMinutes(axis, scrollY.floatValue, viewportH, pxPerMin, stripPx)
        if (m == minutes.intValue) return false
        minutes.intValue = m
        return true
    }

    /**
     * The smallest zoom, in dp per minute: the one at which the day fills the grid's visible height, so no empty band
     * shows below midnight (the web's `minPx`, owner 2026-11-23 on the phone: zooming out went far past the day);
     * the model's minimum before the grid is measured.
     */
    fun floorDpPerMin(): Float {
        val min = clampPxPerMin(0.0).toFloat()
        if (viewportH <= 0f || density <= 0f) return min
        // With the night collapsed the visible day fills the box beside its strips (ADR 0056 §3).
        val a = axis
        if (isIdentity(a)) return maxOf(min, viewportH / density / DAY_MINUTES)
        val room = viewportH / density - stripCount(a) * STRIP_PX.toFloat()
        return maxOf(min, room / visibleMin(a))
    }

    /** Zooms the time axis by [factor] around [focalY] (px from the grid's visible top), from [floorDpPerMin] to 4. */
    fun zoom(factor: Float, focalY: Float) {
        val oldPx = pxPerMin
        val dp = clampPxPerMin((dpPerMin.floatValue * factor).toDouble()).toFloat().coerceAtLeast(floorDpPerMin())
        if (dp == dpPerMin.floatValue) return
        dpPerMin.floatValue = dp
        val y = zoomedScroll(axis, scrollY.floatValue, focalY, oldPx, pxPerMin, stripPx)
        scrollY.floatValue = clampScrollY(y, contentHeight, viewportH)
    }

    /**
     * [n] days chosen: 7 (Week) aligns the left day on its week's start; the other counts keep the left day. The count
     * already shown changes nothing (3 days standing in for a stored Week or 5 days on a narrow window keeps it).
     */
    fun chooseDays(n: Int, weekStart: Int) {
        if (n == span) return
        view = view.withCount(n)
        if (shownKind == CalendarViewKind.WEEK) alignDay = weekStartDay(leftDay.intValue, weekStart)
    }

    /** Week shows whole weeks: a left day off its week's start (a new week start, from here or a sync) moves to it. */
    fun alignWeek(weekStart: Int) {
        if (shownKind != CalendarViewKind.WEEK) return
        val left = geometry?.leftDay(scrollLeft.doubleValue) ?: leftDay.intValue
        if (weekStartDay(left, weekStart) != left) showDay(left, weekStart)
    }

    /** Shows [day] at the left (Week: its week's start) after the next layout, or now when laid out. */
    fun showDay(day: Int, weekStart: Int) {
        jumpTo(if (shownKind == CalendarViewKind.WEEK) weekStartDay(day, weekStart) else day)
    }

    /**
     * Shows [day] at the left: at once on the canvas laid out, or, before the first layout or for a day far from the
     * canvas' origin (the canvas holds `CANVAS_RADIUS` days each side, a scroll would stop at its edge), with the
     * origin moved onto it and the day aligned by the next layout.
     */
    private fun jumpTo(day: Int) {
        leftDay.intValue = day
        val geo = geometry
        if (geo != null && abs(day - geo.origin) <= CANVAS_RADIUS / 2) {
            scrollLeft.doubleValue = geo.scrollOf(day)
            syncWindow(geo)
            return
        }
        // The next layout (a new canvas when the origin moves) puts the day at the left.
        alignDay = day
        if (abs(day - origin) > CANVAS_RADIUS / 2) origin = day
    }

    /** Ends an animated jump exactly on [target] (an animation's float steps may stop a fraction short). */
    fun settle(target: Double) {
        val geo = geometry ?: return
        scrollLeft.doubleValue = geo.clampScrollLeft(target)
        syncWindow(geo)
    }

    /** The scroll offset of [day] at the left edge (Week: its week's start), for an animated jump. */
    fun targetOf(day: Int, weekStart: Int): Double? {
        val geo = geometry ?: return null
        val target = if (shownKind == CalendarViewKind.WEEK) weekStartDay(day, weekStart) else day
        return geo.scrollOf(target)
    }

    /**
     * The header's lanes shown: the dragged height, the expanded lanes, or the collapsed lanes of the view (one on a
     * [dense] calendar, whatever the stored height: the toggle shows the rest).
     */
    fun shownLanes(laneCount: Int): Float {
        val drag = headerDrag.floatValue
        if (!drag.isNaN()) return drag
        return when {
            view.headerExpanded -> laneCount.coerceIn(MIN_HEADER_LANES, MAX_HEADER_LANES).toFloat()
            dense -> MIN_HEADER_LANES.toFloat()
            else -> view.headerLanes.toFloat()
        }
    }

    /** The header's border dropped at [lanes]: the collapsed height (and no longer expanded). */
    fun setHeaderLanes(lanes: Int) {
        headerDrag.floatValue = Float.NaN
        if (dense) {
            // A short calendar keeps the portrait height stored: its border opens or closes the lanes.
            view = view.copy(headerExpanded = lanes > MIN_HEADER_LANES)
            return
        }
        view = view.copy(headerLanes = lanes.coerceIn(MIN_HEADER_LANES, MAX_HEADER_LANES), headerExpanded = false)
    }

    fun toggleHeader() {
        view = view.copy(headerExpanded = !view.headerExpanded)
        headerScroll.floatValue = 0f
    }

    /** A new state from the app (not the one this calendar last reported): adopt it. */
    fun restore(state: CalendarState, homeDay: Int) {
        view = state.view
        dpPerMin.floatValue = state.view.pxPerMin.toFloat().coerceAtLeast(floorDpPerMin())
        jumpTo(state.firstDay?.epochDayInt ?: homeDay)
        val minute = state.scrollMinute ?: return
        if (placed) {
            scrollY.floatValue = clampScrollY(yOf(minute), contentHeight, viewportH)
            syncMinutes()
        } else {
            pendingTop = minute
        }
    }

    /** The state this calendar last reported (a [CalendarState] handed in that differs is the app's own). */
    var reported: CalendarState? = null
        private set

    /** Reports the state at rest, unless it is the one reported last. */
    fun report(actions: CalendarActions) {
        val s = state()
        if (s == reported) return
        reported = s
        actions.persistState(s)
    }

    /** Puts wall [minute] at the grid's top (a reveal), once the grid is placed; before, at its first measure. */
    fun scrollToMinute(minute: Int) {
        if (placed) {
            scrollY.floatValue = clampScrollY(yOf(minute), contentHeight, viewportH)
            syncMinutes()
        } else {
            pendingTop = minute
        }
    }

    /** What the app persists: the view with the current zoom, the left day and the top minute. */
    fun state(): CalendarState = CalendarState(
        view = view.copy(pxPerMin = dpPerMin.floatValue.toDouble()),
        firstDay = localDateOfEpochDay(geometry?.leftDay(scrollLeft.doubleValue) ?: leftDay.intValue),
        scrollMinute = if (pxPerMin > 0f) {
            (minuteAtY(scrollY.floatValue) + MINUTE_EPSILON).toInt().coerceIn(0, DAY_MINUTES - 1)
        } else {
            null
        }
    )
}

/** A float's slack when a y is read back as a whole minute (an animation or a division stops a hair short). */
private const val MINUTE_EPSILON = 1e-4

/** The open night's controls: two handles and the collapse button. */
private const val MAX_NIGHT_HITS = 3

/** The kinds of the open night's controls ([CalendarController.nightControlAt]). */
internal const val NIGHT_START = 0
internal const val NIGHT_WAKE = 1
internal const val NIGHT_COLLAPSE = 2
