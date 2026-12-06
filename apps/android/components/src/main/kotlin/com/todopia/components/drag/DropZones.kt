// Port of web/src/lib/widgets/drag (createDropZones, the DropZone contract; M3b §6): the seam a task crosses from one
// feature to another (the Tasks screen and the calendar never import each other). The app makes one [DropZones] and
// hands it to both; each registers its own zone and, while one of its drags runs, asks the others through [CrossDrag].
package com.todopia.appponents.drag

import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.layout.LayoutCoordinates
import androidx.compose.ui.layout.boundsInWindow
import androidx.compose.ui.layout.onGloballyPositioned

/** The surface a drag started on. */
enum class DragSurface { TASKS, CALENDAR }

/**
 * A task dragged across surfaces: [occurrence] names a repeating task's occurrence (ISO date) where the source had one,
 * [repeating] whether the task is a series (a zone that would delete its rule refuses it), [title] what a zone's ghost
 * says.
 */
@Immutable
data class DragTask(
    val taskId: String,
    val occurrence: String?,
    val title: String,
    val repeating: Boolean,
    val from: DragSurface
)

/**
 * A place on screen that takes a dragged task. Its position is set from layout (`Modifier.dropZone`); the calls come on
 * the main thread with points in the zone's own coordinates (px), at most once per pointer move.
 */
abstract class DropZone {
    private var coordinates: LayoutCoordinates? = null

    /** Where the zone is, in window px (cached at layout), or null before its first layout or after it left. */
    var bounds: Rect? = null
        private set

    internal fun place(c: LayoutCoordinates?) {
        coordinates = c
        bounds = c?.takeIf { it.isAttached }?.boundsInWindow()
    }

    /** [window] in this zone's coordinates; null when it is not laid out. */
    fun toLocal(window: Offset): Offset? = coordinates?.takeIf { it.isAttached }?.windowToLocal(window)

    /** [local] (this zone's coordinates) in window px; null when it is not laid out. */
    fun toWindow(local: Offset): Offset? = coordinates?.takeIf { it.isAttached }?.localToWindow(local)

    /** Whether the zone takes [item] at all (a zone that never does is never hit for it). */
    open fun accepts(item: DragTask): Boolean = true

    /** The pointer is over the zone at [local]: true when the zone draws the item itself (the source hides its ghost). */
    abstract fun over(item: DragTask, local: Offset): Boolean

    /** The pointer left the zone (or the drag ended elsewhere): the zone's ghost and indicator go. */
    abstract fun leave()

    /** The finger lifted over the zone at [local]: the zone runs its one call (or none); its ghost goes. */
    abstract fun drop(item: DragTask, local: Offset)
}

/** The zones of one screen and the cross drag under way. Main thread. */
@Stable
class DropZones {
    private val zones = ArrayList<DropZone>()

    /** The drag that has reached a foreign zone, until it ends (the shell keeps its source composed meanwhile). */
    var session: DragTask? by mutableStateOf(null)
        internal set

    /**
     * The task a source is carrying, from its first move until its drag ends (dropped or not), whether or not it has
     * reached a foreign zone: the shell shows the trash zone meanwhile (owner 2026-11-24: delete by a long press).
     */
    var dragging: DragTask? by mutableStateOf(null)
        internal set

    /**
     * A task waiting for a tap on another surface's zone (the Tasks screen's left swipe, "Schedule": landscape spec
     * §5.1), until [endPlacing]. The zone's own surface notices the tap and drops the task there as a drag of it would
     * (`over` then `drop`: the same one call); the shell shows a banner with Cancel meanwhile.
     */
    var placing: DragTask? by mutableStateOf(null)
        private set

    /** [item] waits for a tap (a placement under way is replaced). */
    fun startPlacing(item: DragTask) {
        placing = item
    }

    /** The placement ended: placed, refused, cancelled (Cancel, Back) or its surface left. */
    fun endPlacing() {
        if (placing != null) placing = null
    }

    /** Adds [zone]; the returned function removes it. A zone registered later is hit first (it is drawn above). */
    fun register(zone: DropZone): () -> Unit {
        zones.add(zone)
        return {
            zones.remove(zone)
            zone.place(null)
        }
    }

    /** The topmost zone under [window] that takes [item], [except] (the source's own) left out. */
    fun zoneAt(window: Offset, item: DragTask, except: DropZone?): DropZone? {
        for (i in zones.indices.reversed()) {
            val z = zones[i]
            if (z === except) continue
            if (z.bounds?.contains(window) == true && z.accepts(item)) return z
        }
        return null
    }
}

/** Places [zone] from this element's layout and registers it in [zones] while composed (nothing when [zones] is null). */
@Composable
fun Modifier.dropZone(zones: DropZones?, zone: DropZone): Modifier {
    if (zones == null) return this
    DisposableEffect(zones, zone) { onDispose(zones.register(zone)) }
    return onGloballyPositioned { zone.place(it) }
}

/**
 * A source's side of a cross drag: [own] is the source's zone (its coordinates are the drag's, and it is never hit).
 * [move] on every pointer move, [drop] on the release, [cancel] when the drag ends without one.
 */
class CrossDrag(private val zones: DropZones, private val own: DropZone) {
    /** The foreign zone under the pointer, null over none. */
    var over: DropZone? = null
        private set

    /**
     * The pointer is at [local] (the source's coordinates): the foreign zone there gets `over` (the one left gets
     * `leave`). Returns null over no foreign zone (the source handles the point), else whether that zone draws [item].
     */
    fun move(item: DragTask, local: Offset): Boolean? {
        if (zones.dragging != item) zones.dragging = item
        val window = own.toWindow(local)
        val zone = window?.let { zones.zoneAt(it, item, own) }
        if (zone !== over) {
            over?.leave()
            over = zone
        }
        if (zone == null) return null
        if (zones.session == null) zones.session = item
        return zone.toLocal(checkNotNull(window))?.let { zone.over(item, it) } ?: false
    }

    /** The release at [local]: true when a foreign zone took it (its `drop` ran), false for the source to drop. */
    fun drop(item: DragTask, local: Offset): Boolean {
        move(item, local)
        val zone = over
        over = null
        if (zone != null) {
            val window = own.toWindow(local)
            val at = window?.let { zone.toLocal(it) }
            if (at != null) zone.drop(item, at) else zone.leave()
        }
        end()
        return zone != null
    }

    /** The drag ended without a drop (cancelled, or the source's own drop): the zone left gets `leave`. */
    fun cancel() {
        over?.leave()
        over = null
        end()
    }

    private fun end() {
        if (zones.session != null) zones.session = null
        if (zones.dragging != null) zones.dragging = null
    }
}
