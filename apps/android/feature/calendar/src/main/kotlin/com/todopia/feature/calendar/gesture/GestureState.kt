package com.todopia.feature.calendar.gesture

import androidx.compose.animation.core.Animatable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import com.todopia.feature.calendar.CalendarHighlight
import com.todopia.feature.calendar.data.TaskLook

/**
 * Where the ghost of a gesture stands (M3b §5.4): in the grid on [day] from [startMin] to [endMin], or in the header
 * from [day] to [toDay] at lane [lane]. [allowed] is false where a drop changes nothing or is refused (the ghost stays
 * at the last allowed place, dimmed). [look] is the moved task's (null for a new task's draft). A new value is made
 * only when the proposal changes (a step of the grid, a day), never per frame.
 */
@Immutable
internal data class Ghost(
    val header: Boolean,
    val day: Int,
    val toDay: Int,
    val startMin: Int,
    val endMin: Int,
    val lane: Int,
    val allowed: Boolean,
    val look: TaskLook?,
    /** The time or the dates the ghost says. */
    val text: String
)

/**
 * The gesture layer's state that the screen draws: the ghost while a drag is under way, the source item (dimmed in
 * place, read in the draw phase so no card recomposes), the lifted item (touch: raised with its handles, one at a
 * time), and the checkboxes tapped since the last snapshot (their new state shows at once, the completion moment
 * plays on the tap; the store's change arrives with the next snapshot).
 */
@Stable
internal class GestureState {
    var ghost: Ghost? by mutableStateOf(null)

    /** The item key whose card or bar a drag moves (dimmed in place). */
    val source = mutableStateOf<String?>(null)

    /** The lifted item's key: its handles show and a new touch on it drags without a hold. */
    var lifted: String? by mutableStateOf(null)

    /** The task pointed out ([CalendarHighlight]) while its pulse plays, else null. */
    var highlight: CalendarHighlight? by mutableStateOf(null)

    /** The pulse's strength, 0 to 1 (read in the draw phase only). */
    val pulse = Animatable(0f)

    /** Whether an item of [task] / [occ] is the one pointed out. */
    fun lit(task: String, occ: String?): Boolean {
        val h = highlight ?: return false
        return h.taskId == task && (h.occurrence == null || h.occurrence == occ)
    }

    /**
     * The collapsed strip a drag's pointer rests on while the hold that opens the night counts (hide the night, owner
     * 2026-11-30), else -1: that strip is marked and [holdFill] grows across it over `NIGHT_HOLD_MS` (draw only).
     */
    var nightHold by mutableIntStateOf(-1)

    /** The hold's fill, 0 to 1 (read in the draw phase only; full and still without motion). */
    val holdFill = Animatable(0f)

    /** Item key to the checked state a tap asked for, until the next store revision. */
    val pending = mutableStateMapOf<String, Boolean>()

    fun lower() {
        lifted = null
    }

    fun end() {
        ghost = null
        source.value = null
    }
}
