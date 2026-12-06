// The small controls the editor's panels share and `:ui` does not have: a segmented choice, a switch, a bordered value
// button (the web's `.pick`), a section label and a text button. They read tokens only.
package com.todopia.feature.editor.widgets

import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.animateDpAsState
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.sizeIn
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.toggleable
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import com.todopia.ui.DISABLED_ALPHA
import com.todopia.ui.Icon
import com.todopia.ui.Text
import com.todopia.ui.TouchTarget
import com.todopia.ui.icons.DopeIcons
import com.todopia.ui.pressable
import com.todopia.ui.theme.Dope

/** A muted caption for a row or a section ("Repeat", "Starts"). */
@Composable
internal fun Caption(text: String, modifier: Modifier = Modifier, multiline: Boolean = false) {
    Text(text, modifier, color = Dope.colors.mutedForeground, maxLines = if (multiline) Int.MAX_VALUE else 1)
}

/** A one-choice control: [options] side by side, the [value] one filled. Each is a radio button of the named group. */
@Composable
internal fun <T> Segmented(
    options: List<Pair<T, String>>,
    value: T,
    onSelect: (T) -> Unit,
    label: String,
    modifier: Modifier = Modifier
) {
    val colors = Dope.colors
    Row(
        modifier
            .semantics { contentDescription = label }
            .border(1.dp, colors.border, Dope.shapes.control)
            .padding(2.dp),
        horizontalArrangement = Arrangement.spacedBy(2.dp)
    ) {
        options.forEach { (key, text) ->
            val on = key == value
            Box(
                Modifier
                    .weight(1f, fill = false)
                    .sizeIn(minHeight = TouchTarget - 8.dp, minWidth = 56.dp)
                    .background(if (on) colors.accent else Color.Transparent, Dope.shapes.control)
                    .selectable(on, role = Role.RadioButton, onClick = { onSelect(key) })
                    .padding(horizontal = 12.dp),
                contentAlignment = Alignment.Center
            ) {
                Text(text, color = if (on) colors.accentForeground else colors.mutedForeground, maxLines = 1)
            }
        }
    }
}

/** The web's All day switch: a track with a knob, a pill or the theme's control corners. */
@Composable
internal fun EditorSwitch(
    checked: Boolean,
    onCheckedChange: (Boolean) -> Unit,
    label: String,
    modifier: Modifier = Modifier,
    enabled: Boolean = true
) {
    val colors = Dope.colors
    val motion = Dope.motion
    val track by animateColorAsState(
        if (checked) colors.primary else colors.border,
        motion.fast(),
        label = "switch track"
    )
    val knob = animateDpAsState(if (checked) 18.dp else 2.dp, motion.fast(), label = "switch knob")
    Box(
        modifier
            .sizeIn(minWidth = TouchTarget, minHeight = TouchTarget)
            .alpha(if (enabled) 1f else DISABLED_ALPHA)
            .toggleable(value = checked, enabled = enabled, role = Role.Switch, onValueChange = onCheckedChange)
            .semantics { contentDescription = label },
        contentAlignment = Alignment.Center
    ) {
        Box(Modifier.size(width = 38.dp, height = 22.dp).background(track, Dope.shapes.control)) {
            Box(
                Modifier
                    .offset { IntOffset(knob.value.roundToPx(), 2.dp.roundToPx()) }
                    .size(18.dp)
                    .background(colors.background, Dope.shapes.sm)
            )
        }
    }
}

/** A bordered value button with a chevron ("Repeat: Daily"), the web's `.pick`. */
@Composable
internal fun ValueButton(
    text: String,
    onClick: () -> Unit,
    label: String,
    modifier: Modifier = Modifier,
    enabled: Boolean = true,
    error: Boolean = false
) {
    val colors = Dope.colors
    Row(
        modifier
            .alpha(if (enabled) 1f else DISABLED_ALPHA)
            .height(TouchTarget - 4.dp)
            .border(1.dp, if (error) colors.destructive else colors.border, Dope.shapes.control)
            .pressable(onClick, Dope.shapes.control, enabled, minTouch = false)
            .semantics { contentDescription = label }
            .padding(horizontal = 12.dp),
        horizontalArrangement = Arrangement.spacedBy(4.dp),
        verticalAlignment = Alignment.CenterVertically
    ) {
        Text(text, maxLines = 1)
        Icon(DopeIcons.ChevronDown, tint = colors.mutedForeground, size = 16.dp)
    }
}

/** A quiet text button (Done, Clear, Cancel, Add): [color] defaults to the foreground. */
@Composable
internal fun TextButton(
    text: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    enabled: Boolean = true,
    color: Color = Color.Unspecified,
    wide: Boolean = false
) {
    Box(
        modifier
            .alpha(if (enabled) 1f else DISABLED_ALPHA)
            .then(if (wide) Modifier.fillMaxWidth() else Modifier)
            .pressable(onClick, Dope.shapes.control, enabled)
            .padding(horizontal = 12.dp),
        contentAlignment = if (wide) Alignment.CenterStart else Alignment.Center
    ) {
        Text(text, color = color, maxLines = 1)
    }
}
