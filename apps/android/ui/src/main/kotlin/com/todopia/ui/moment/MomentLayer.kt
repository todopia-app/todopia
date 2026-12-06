package com.todopia.ui.moment

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.Spacer
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.translate
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.layout.onPlaced
import androidx.compose.ui.layout.positionInWindow
import com.todopia.core.Faults
import com.todopia.ui.theme.DopeColors
import com.todopia.ui.theme.ThemeMoment
import kotlinx.coroutines.channels.Channel

/** Where a checkbox hands its theme's moment to be drawn over the page (the app's [MomentLayer]; tests fake it). */
fun interface MomentSink {
    /**
     * Plays [moment] centred on [centreInWindow] (px, window coordinates) for a box of [sidePx] with a [cornerPx]
     * corner, in the theme's [colors]. Called once per completion, after the commit.
     */
    fun play(moment: ThemeMoment, centreInWindow: Offset, sidePx: Float, cornerPx: Float, colors: DopeColors)
}

/** The layer a checkbox's themed moment goes to; null (no [MomentLayer] above it) draws it in the box's own node. */
val LocalMomentSink = staticCompositionLocalOf<MomentSink?> { null }

/**
 * The moments over the page (the web's fixed layer on `<body>`, `moments.ts`): a card or a list that clips its content
 * does not cut them, and a moment outlives its row (a done task leaves its list). One canvas in a layer of its own above
 * [content]: a frame redraws that layer only, composes nothing and allocates nothing; it takes no touch, so it never
 * blocks input. Frames run only while a moment plays. Place it at a screen's root.
 */
@Composable
fun MomentLayer(modifier: Modifier = Modifier, content: @Composable BoxScope.() -> Unit) {
    val host = remember { MomentHost() }
    LaunchedEffect(host) { host.run() }
    Box(modifier) {
        CompositionLocalProvider(LocalMomentSink provides host) { content() }
        Spacer(
            Modifier
                .matchParentSize()
                .onPlaced(host.onPlaced)
                .graphicsLayer()
                .drawBehind(host.onDraw)
        )
    }
}

/** The moments playing in a [MomentLayer]: a fixed pool of runs, ticked by frames while any plays. Main thread. */
@Stable
class MomentHost internal constructor() : MomentSink {
    private val runs = Array(MAX_RUNS) { MomentRun() }
    private val live = BooleanArray(MAX_RUNS)
    private var next = 0
    private val frame = mutableLongStateOf(0L)
    private val wake = Channel<Unit>(Channel.CONFLATED)

    /** The layer's top-left in the window (px): a run's window centre minus it is where it draws. */
    private var origin = Offset.Zero

    internal val onPlaced: (androidx.compose.ui.layout.LayoutCoordinates) -> Unit = { origin = it.positionInWindow() }
    internal val onDraw: DrawScope.() -> Unit = { drawAll() }
    private val onFrame: (Long) -> Boolean = ::tick

    /** How many moments play now. */
    val playing: Int get() = live.count { it }

    /**
     * A moment that threw while it was set up or drawn: it is reported (`Faults`, [AREA]) and the layer plays no more
     * moments (reliability spec §B); the checkbox still checks.
     */
    var disabled: Boolean = false
        private set

    override fun play(moment: ThemeMoment, centreInWindow: Offset, sidePx: Float, cornerPx: Float, colors: DopeColors) {
        if (moment == ThemeMoment.Rays || disabled) return
        // A free run, else the oldest: a burst of completions never grows the pool.
        var slot = live.indexOfFirst { !it }
        if (slot < 0) slot = next
        next = (slot + 1) % MAX_RUNS
        val ready = Faults.guard(AREA, { disable() }) {
            runs[slot].apply {
                set(moment, sidePx, cornerPx, colors)
                x = centreInWindow.x
                y = centreInWindow.y
            }
            true
        }
        if (!ready) return
        live[slot] = true
        wake.trySend(Unit)
    }

    private fun disable(): Boolean {
        disabled = true
        live.fill(false)
        return false
    }

    /** Advances to the frame at [nanos]: a run starts on its first frame and ends [MOMENT_MS] later. True while any plays. */
    internal fun tick(nanos: Long): Boolean {
        var any = false
        for (i in runs.indices) {
            if (!live[i]) continue
            val run = runs[i]
            if (run.startNanos < 0) run.startNanos = nanos
            if (nanos - run.startNanos > MOMENT_MS * NANOS_PER_MS) live[i] = false else any = true
        }
        frame.longValue = nanos
        return any
    }

    /** Runs frames while a moment plays; sleeps otherwise. */
    internal suspend fun run() {
        for (signal in wake) {
            @Suppress("ControlFlowWithEmptyBody")
            while (withFrameNanos(onFrame)) {
            }
        }
    }

    private fun DrawScope.drawAll() {
        val now = frame.longValue
        for (i in runs.indices) {
            if (!live[i]) continue
            val run = runs[i]
            val ms = if (run.startNanos < 0) 0f else (now - run.startNanos) / NANOS_PER_MS.toFloat()
            val drawn = Faults.guard(AREA, { disable() }) {
                translate(run.x - origin.x, run.y - origin.y) { with(run) { draw(ms) } }
                true
            }
            if (!drawn) return
        }
    }

    companion object {
        /** The fault seam's name for a moment that failed. */
        const val AREA = "moment"
        private const val MAX_RUNS = 8
        private const val NANOS_PER_MS = 1_000_000L
    }
}
