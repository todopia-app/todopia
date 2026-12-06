// The controls of the settings screen (web/src/lib/features/account/Group.svelte, Row.svelte, Switch.svelte, ui/Segmented.svelte):
// a titled group of rows, a row with its label and hint, a switch, a segmented control, a menu-trigger chip and an action row.
package com.todopia.feature.account

import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.selection.toggleable
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.RectangleShape
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.todopia.ui.Chip
import com.todopia.ui.DISABLED_ALPHA
import com.todopia.ui.Divider
import com.todopia.ui.Icon
import com.todopia.ui.Menu
import com.todopia.ui.MenuItem
import com.todopia.ui.Text
import com.todopia.ui.TouchTarget
import com.todopia.ui.icons.DopeIcons
import com.todopia.ui.pressable
import com.todopia.ui.theme.Dope

/** A one-line row: 52 dp, a 44 dp control with 4 dp above and below. */
private val RowMinHeight = 52.dp
private val RowPadH = 16.dp
private val RowPadV = 8.dp
private val RowGap = 16.dp
private val StackGap = 10.dp
private val TrackWidth = 40.dp
private val TrackHeight = 24.dp
private val Knob = 18.dp
private val KnobInset = 3.dp
private val TrackInset = 2.dp
private val SegmentGap = 2.dp

/** A hint under a row's label: the small size with room between its lines. */
internal val hintStyle: TextStyle @Composable get() = Dope.type.small.copy(lineHeight = 17.sp)

/**
 * A group of rows (web `Group.svelte`): an optional [title] above (a page with more than one group titles them), the rows
 * on the theme's card with no outline (surfaces by background, the owner's choice on the web; clipped, so a pressed row
 * keeps the corners), a groove of the page's ground between rows ([RowDivider]).
 */
@Composable
internal fun SettingsGroup(title: String?, modifier: Modifier = Modifier, content: @Composable ColumnScope.() -> Unit) {
    val colors = Dope.colors
    Column(modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        if (title != null) {
            Text(
                title,
                Modifier.padding(horizontal = RowPadH).semantics { heading() },
                style = Dope.type.bodyMedium,
                color = colors.mutedForeground
            )
        }
        Column(Modifier.fillMaxWidth().clip(Dope.shapes.lg).background(colors.card)) { content() }
    }
}

/**
 * A row that opens a page (the hub's sections): [icon], [label], the current [value] muted at the end (one line) and a
 * chevron; the whole row is the button, named "label, value" when a value shows.
 */
@Composable
internal fun NavRow(
    icon: ImageVector,
    label: String,
    value: String?,
    onClick: () -> Unit,
    modifier: Modifier = Modifier
) {
    val colors = Dope.colors
    val name = if (value.isNullOrEmpty()) label else stringResource(R.string.settings_open_section, label, value)
    Row(
        modifier
            .fillMaxWidth()
            .heightIn(min = NavRowHeight)
            .pressable(onClick = onClick, shape = RectangleShape)
            .clearAndSetSemantics {
                contentDescription = name
                role = Role.Button
            }
            .padding(start = RowPadH, end = 12.dp),
        verticalAlignment = Alignment.CenterVertically
    ) {
        Icon(icon, size = NavIcon, tint = colors.mutedForeground)
        // The label and the value share what is left by [navRowSplit]: at a large font neither pushes the other (or the
        // chevron) out, each ends in an ellipsis.
        Layout(
            contents = listOf(
                { Text(label, maxLines = 1, overflow = TextOverflow.Ellipsis) },
                {
                    if (!value.isNullOrEmpty()) {
                        Text(value, color = colors.mutedForeground, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    }
                }
            ),
            modifier = Modifier.weight(1f).padding(start = RowGap)
        ) { (labels, values), constraints ->
            val width = constraints.maxWidth
            val gap = RowGap.roundToPx()
            val valueNeed = values.firstOrNull()?.maxIntrinsicWidth(Constraints.Infinity) ?: 0
            val labelNeed = labels.first().maxIntrinsicWidth(Constraints.Infinity)
            val room = if (valueNeed > 0) (width - gap).coerceAtLeast(0) else width
            val (labelW, valueW) = navRowSplit(room, labelNeed, valueNeed)
            val l = labels.first().measure(Constraints(maxWidth = labelW))
            val v = values.firstOrNull()?.measure(Constraints(maxWidth = valueW))
            val height = maxOf(l.height, v?.height ?: 0)
            layout(width, height) {
                l.placeRelative(0, (height - l.height) / 2)
                v?.let { it.placeRelative(width - it.width, (height - it.height) / 2) }
            }
        }
        Icon(DopeIcons.ChevronRight, Modifier.padding(start = 4.dp), size = 18.dp, tint = colors.mutedForeground)
    }
}

/**
 * A hub row's [width] shared between its label and its value (their natural widths): the value keeps up to half, the
 * label takes what it needs of the rest, and the value then takes what the label left.
 */
internal fun navRowSplit(width: Int, label: Int, value: Int): Pair<Int, Int> {
    val labelWidth = minOf(label, width - minOf(value, width / 2))
    return labelWidth to minOf(value, width - labelWidth)
}

private val NavRowHeight = 56.dp
private val NavIcon = 20.dp

/** The groove between the rows of a group: the page's ground showing through, inset like the rows' text. */
@Composable
internal fun RowDivider() {
    Divider(Modifier.padding(horizontal = RowPadH), color = Dope.colors.background)
}

/**
 * A row (web `Row.svelte`): [label] and its [hint] on the start side, [trailing] (a switch, a chip, a segmented control, a
 * value) on the end. When the label would not fit on one line beside the control, the control goes under the text
 * instead (unless [stack] is false: a switch stays beside a wrapping label), filling the row when [fill] (a segmented
 * control, which also needs its hint to fit on one line beside it) or at the start. [enabled] false mutes the row.
 */
@Composable
internal fun SettingsRow(
    label: String,
    modifier: Modifier = Modifier,
    hint: String? = null,
    enabled: Boolean = true,
    fill: Boolean = false,
    stack: Boolean = true,
    trailing: @Composable () -> Unit = {}
) {
    val hintColor = Dope.colors.mutedForeground
    val hintText = hintStyle
    Layout(
        contents = listOf(
            { Text(label) },
            { if (hint != null) Text(hint, Modifier.padding(top = 2.dp), style = hintText, color = hintColor) },
            trailing
        ),
        modifier = modifier
            .fillMaxWidth()
            .heightIn(min = RowMinHeight)
            .alpha(if (enabled) 1f else DISABLED_ALPHA)
            .padding(horizontal = RowPadH, vertical = RowPadV)
    ) { (labels, hints, controls), constraints ->
        val width = constraints.maxWidth
        val gap = RowGap.roundToPx()
        val control = controls.firstOrNull()
        val controlWidth = control?.maxIntrinsicWidth(Constraints.Infinity) ?: 0
        val labelWidth = labels.first().maxIntrinsicWidth(Constraints.Infinity)
        // A wide control (fill) stays beside only when its hint fits on one line too: a hint squeezed into a narrow column
        // reads worse than the control under the text.
        val textNeed = if (fill) {
            maxOf(
                labelWidth,
                hints.firstOrNull()?.maxIntrinsicWidth(Constraints.Infinity) ?: 0
            )
        } else {
            labelWidth
        }
        val beside = !stack || control == null || controlWidth == 0 || textNeed + gap + controlWidth <= width
        if (beside) {
            val c = control?.measure(Constraints(maxWidth = minOf(controlWidth, width)))
            val textWidth = (width - (c?.let { it.width + gap } ?: 0)).coerceAtLeast(0)
            val l = labels.first().measure(Constraints(maxWidth = textWidth))
            val h = hints.firstOrNull()?.measure(Constraints(maxWidth = textWidth))
            val textHeight = l.height + (h?.height ?: 0)
            val height = maxOf(textHeight, c?.height ?: 0, constraints.minHeight)
            layout(width, height) {
                val top = (height - textHeight) / 2
                l.placeRelative(0, top)
                h?.placeRelative(0, top + l.height)
                c?.placeRelative(width - c.width, (height - c.height) / 2)
            }
        } else {
            val l = labels.first().measure(Constraints(maxWidth = width))
            val h = hints.firstOrNull()?.measure(Constraints(maxWidth = width))
            val c = control.measure(if (fill) Constraints.fixedWidth(width) else Constraints(maxWidth = width))
            val textHeight = l.height + (h?.height ?: 0)
            val stackGap = StackGap.roundToPx()
            val height = maxOf(textHeight + stackGap + c.height, constraints.minHeight)
            layout(width, height) {
                l.placeRelative(0, 0)
                h?.placeRelative(0, l.height)
                c.placeRelative(0, textHeight + stackGap)
            }
        }
    }
}

/**
 * A row with a switch: the whole row is the toggle (a switch role, the label its name, the hint its description), so a
 * tap anywhere on it flips [checked]; [onCheckedChange] gets the new value.
 */
@Composable
internal fun SwitchRow(
    label: String,
    checked: Boolean,
    onCheckedChange: (Boolean) -> Unit,
    modifier: Modifier = Modifier,
    hint: String? = null,
    enabled: Boolean = true
) {
    SettingsRow(
        label,
        modifier.toggleable(
            value = checked,
            enabled = enabled,
            role = Role.Switch,
            onValueChange = onCheckedChange
        ),
        hint,
        enabled,
        stack = false
    ) { SwitchVisual(checked) }
}

/**
 * A row that is one action (Sign out, Delete account): its text in the ink, or the red ink when [danger]; the whole row
 * is the button.
 */
@Composable
internal fun ActionRow(text: String, onClick: () -> Unit, modifier: Modifier = Modifier, danger: Boolean = false) {
    val colors = Dope.colors
    Box(
        modifier
            .fillMaxWidth()
            .heightIn(min = RowMinHeight)
            .pressable(onClick = onClick, shape = RectangleShape)
            .padding(horizontal = RowPadH, vertical = RowPadV),
        contentAlignment = Alignment.CenterStart
    ) {
        Text(text, color = if (danger) colors.hues.red.ink else colors.foreground)
    }
}

/** The switch's look: a track in the control corner and a knob, no semantics of its own (its row has them). */
@Composable
private fun SwitchVisual(checked: Boolean) {
    val colors = Dope.colors
    val motion = Dope.motion
    val position by animateFloatAsState(if (checked) 1f else 0f, motion.fast(), label = "switch")
    val track = if (checked) colors.primary else colors.border
    val knob = if (checked) colors.primaryForeground else colors.background
    Box(
        Modifier
            .size(TrackWidth, TrackHeight)
            .clearAndSetSemantics {}
            .drawBehind {
                val corner = CornerRadius(size.height / 2f)
                drawRoundRect(track, cornerRadius = corner)
                val travel = size.width - size.height
                drawKnob(knob, Offset(KnobInset.toPx() + travel * position, KnobInset.toPx()), Knob.toPx())
            }
    )
}

private fun DrawScope.drawKnob(color: Color, at: Offset, side: Float) {
    drawRoundRect(color, at, Size(side, side), CornerRadius(side / 2f))
}

/** One option of a [Segmented] control. */
internal class Segment<T>(val value: T, val label: String)

/**
 * A segmented control (web `ui/Segmented.svelte`): one segment is chosen, raised on the track in the page's ground; a
 * tap on another calls [onSelect]. Each segment takes its text's width; a wider control (a row it fills) shares the
 * extra width equally, a narrower one shrinks them in proportion. The group is named [label] for screen readers and
 * each segment is a radio button whose name is its label.
 */
@Composable
internal fun <T> Segmented(
    label: String,
    segments: List<Segment<T>>,
    selected: T,
    onSelect: (T) -> Unit,
    modifier: Modifier = Modifier,
    enabled: Boolean = true
) {
    val colors = Dope.colors
    val shape = Dope.shapes.control
    Layout(
        content = {
            for (s in segments) {
                val on = s.value == selected
                Box(
                    Modifier
                        .heightIn(min = TouchTarget - TrackInset * 2)
                        .let {
                            if (on) it.background(colors.background, shape).border(1.dp, colors.border, shape) else it
                        }
                        .selectable(on, enabled, Role.RadioButton) { onSelect(s.value) }
                        .padding(horizontal = 12.dp),
                    contentAlignment = Alignment.Center
                ) {
                    Text(
                        s.label,
                        style = Dope.type.body.copy(fontWeight = if (on) FontWeight.Medium else FontWeight.Normal),
                        color = if (on) colors.foreground else colors.mutedForeground,
                        maxLines = 1
                    )
                }
            }
        },
        modifier = modifier
            .selectableGroup()
            .semantics { contentDescription = label }
            .background(colors.muted, shape)
            .padding(TrackInset)
    ) { parts, constraints ->
        val gap = SegmentGap.roundToPx()
        val gaps = gap * (parts.size - 1).coerceAtLeast(0)
        val natural = parts.map { it.maxIntrinsicWidth(Constraints.Infinity) }
        val sum = natural.sum()
        val width = if (constraints.hasBoundedWidth) {
            (sum + gaps).coerceIn(constraints.minWidth, constraints.maxWidth)
        } else {
            sum + gaps
        }
        val free = (width - gaps).coerceAtLeast(0)
        val widths = if (sum <= free) {
            val extra = free - sum
            natural.mapIndexed { i, w -> w + extra / parts.size + if (i < extra % parts.size) 1 else 0 }
        } else {
            natural.map { if (sum == 0) 0 else (it.toLong() * free / sum).toInt() }
        }
        val placed = parts.mapIndexed { i, m -> m.measure(Constraints.fixedWidth(widths[i])) }
        val height = placed.maxOfOrNull { it.height } ?: 0
        layout(width, height) {
            var x = 0
            for (p in placed) {
                p.placeRelative(x, (height - p.height) / 2)
                x += p.width + gap
            }
        }
    }
}

/** An option of a [ChoiceChip]'s menu; [hint] (muted, at its end) says what choosing it also does. */
internal class Choice<T>(val value: T, val label: String, val hint: String? = null)

/** A chip showing the current choice with a chevron; a tap opens a menu of [choices], the current one marked. */
@Composable
internal fun <T> ChoiceChip(
    label: String,
    current: String,
    choices: List<Choice<T>>,
    selected: T,
    onSelect: (T) -> Unit,
    modifier: Modifier = Modifier,
    enabled: Boolean = true
) {
    var open by remember { mutableStateOf(false) }
    Box(modifier) {
        Chip(
            onClick = { open = true },
            enabled = enabled,
            modifier = Modifier.semantics { contentDescription = "$label: $current" }
        ) {
            Text(current, maxLines = 1)
            Icon(DopeIcons.ChevronDown, Modifier.padding(start = 6.dp), size = 16.dp)
        }
        Menu(expanded = open, onDismissRequest = { open = false }) {
            for (c in choices) {
                MenuItem(
                    c.label,
                    {
                        open = false
                        onSelect(c.value)
                    },
                    hint = if (c.value == selected) CHECK else c.hint
                )
            }
        }
    }
}

private const val CHECK = "✓"
