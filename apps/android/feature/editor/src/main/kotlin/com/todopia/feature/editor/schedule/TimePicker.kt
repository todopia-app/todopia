// A time of day picker for the date panel in five-minute steps (the web's ui/TimeField.svelte types a time and
// suggests quarter hours; a phone picks): an hour column, a minute column and, on a 12-hour clock, AM / PM. Each item
// is a radio button; a pick reports the new minute of day at once.
package com.todopia.feature.editor.schedule

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.selection.selectable
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import com.todopia.ui.Text
import com.todopia.ui.TouchTarget
import com.todopia.ui.theme.Dope

private const val MINUTE_STEP = 5
private const val HOUR = 60
private const val NOON = 12

/** The names a picker's items carry for screen readers. */
internal class TimePickerLabels(val hour: (Int) -> String, val minute: (Int) -> String, val am: String, val pm: String)

@Composable
internal fun TimePicker(
    minute: Int,
    hour12: Boolean,
    labels: TimePickerLabels,
    onChange: (Int) -> Unit,
    modifier: Modifier = Modifier
) {
    val h24 = (minute / HOUR) % 24
    val m = minute % HOUR
    val pm = h24 >= NOON
    val hours = if (hour12) listOf(NOON) + (1 until NOON) else (0 until 24).toList()
    val shownHour = if (hour12) (if (h24 % NOON == 0) NOON else h24 % NOON) else h24
    val minutes = (0 until HOUR step MINUTE_STEP).toList().let { if (m in it) it else (it + m).sorted() }
    Row(modifier.fillMaxWidth().height(TouchTarget * 4), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        Wheel(
            items = hours,
            selected = shownHour,
            text = { if (hour12) it.toString() else "%02d".format(it) },
            description = labels.hour,
            onPick = { h ->
                val base = if (hour12) h % NOON + if (pm) NOON else 0 else h
                onChange(base * HOUR + m)
            },
            modifier = Modifier.weight(1f)
        )
        Wheel(
            items = minutes,
            selected = m,
            text = { "%02d".format(it) },
            description = labels.minute,
            onPick = { onChange(h24 * HOUR + it) },
            modifier = Modifier.weight(1f)
        )
        if (hour12) {
            Column(Modifier.width(72.dp), verticalArrangement = Arrangement.Center) {
                Meridiem(labels.am, !pm) { if (pm) onChange(minute - NOON * HOUR) }
                Meridiem(labels.pm, pm) { if (!pm) onChange(minute + NOON * HOUR) }
            }
        }
    }
}

@Composable
private fun Meridiem(text: String, on: Boolean, onPick: () -> Unit) {
    val colors = Dope.colors
    Box(
        Modifier
            .fillMaxWidth()
            .height(TouchTarget)
            .background(if (on) colors.accent else Color.Transparent, Dope.shapes.control)
            .selectable(on, role = Role.RadioButton, onClick = onPick),
        contentAlignment = Alignment.Center
    ) {
        Text(text, color = if (on) colors.accentForeground else colors.mutedForeground)
    }
}

@Composable
private fun Wheel(
    items: List<Int>,
    selected: Int,
    text: (Int) -> String,
    description: (Int) -> String,
    onPick: (Int) -> Unit,
    modifier: Modifier = Modifier
) {
    val colors = Dope.colors
    val state = rememberLazyListState()
    // The selected item starts in view, one row below the top.
    LaunchedEffect(Unit) { state.scrollToItem((items.indexOf(selected) - 1).coerceAtLeast(0)) }
    LazyColumn(modifier, state) {
        itemsIndexed(items, key = { _, v -> v }) { _, v ->
            val on = v == selected
            Box(
                Modifier
                    .fillMaxWidth()
                    .height(TouchTarget)
                    .background(if (on) colors.accent else Color.Transparent, Dope.shapes.control)
                    .selectable(on, role = Role.RadioButton, onClick = { onPick(v) })
                    .semantics { contentDescription = description(v) },
                contentAlignment = Alignment.Center
            ) {
                Text(text(v), style = Dope.type.figures, color = if (on) colors.accentForeground else colors.foreground)
            }
        }
    }
}
