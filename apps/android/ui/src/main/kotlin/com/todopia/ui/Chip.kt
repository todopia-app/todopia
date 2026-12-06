package com.todopia.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.sizeIn
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.todopia.ui.theme.Dope
import com.todopia.ui.theme.LocalContentColor

private val ChipHeight = 32.dp

/**
 * A chip: a control-cornered pill on the theme's `muted` surface, 15 sp text, a 44 dp touch target around a 32 dp face.
 * [leading] sits before the content (a list's dot, an icon). [selected] is announced; the face fills with the accent while
 * pressed.
 */
@Composable
fun Chip(
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    enabled: Boolean = true,
    selected: Boolean = false,
    onClickLabel: String? = null,
    leading: (@Composable () -> Unit)? = null,
    content: @Composable RowScope.() -> Unit
) = ChipFace(onClick, modifier, enabled, selected, onClickLabel, leading, ghost = false, content)

/** A chip with no surface of its own: quiet values (an empty schedule, a list's name) that fill with the accent on press. */
@Composable
fun GhostChip(
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    enabled: Boolean = true,
    selected: Boolean = false,
    onClickLabel: String? = null,
    leading: (@Composable () -> Unit)? = null,
    content: @Composable RowScope.() -> Unit
) = ChipFace(onClick, modifier, enabled, selected, onClickLabel, leading, ghost = true, content)

/**
 * A chip filled with the theme's highlight (`brand`, its ink `brandForeground`) when [highlighted], else a [GhostChip]:
 * the calendar's Today while today is off screen (the web's `.today-slot.away`).
 */
@Composable
fun HighlightChip(
    onClick: () -> Unit,
    highlighted: Boolean,
    modifier: Modifier = Modifier,
    onClickLabel: String? = null,
    content: @Composable RowScope.() -> Unit
) = ChipFace(
    onClick,
    modifier,
    enabled = true,
    selected = false,
    onClickLabel,
    leading = null,
    ghost = !highlighted,
    content,
    brand = highlighted
)

@Composable
private fun ChipFace(
    onClick: () -> Unit,
    modifier: Modifier,
    enabled: Boolean,
    selected: Boolean,
    onClickLabel: String?,
    leading: (@Composable () -> Unit)?,
    ghost: Boolean,
    content: @Composable RowScope.() -> Unit,
    brand: Boolean = false
) {
    val colors = Dope.colors
    val source = remember { MutableInteractionSource() }
    val ink = when {
        brand -> colors.brandForeground
        ghost -> colors.mutedForeground
        else -> colors.foreground
    }
    val face = if (brand) colors.brand else colors.muted
    Box(
        modifier
            .sizeIn(minHeight = TouchTarget, minWidth = TouchTarget)
            .tapTarget(source, enabled, onClickLabel = onClickLabel, onClick = onClick)
            .semantics { this.selected = selected },
        contentAlignment = Alignment.Center
    ) {
        Row(
            Modifier
                .height(ChipHeight)
                .alpha(if (enabled) 1f else DISABLED_ALPHA)
                .let { if (ghost) it else it.background(face, Dope.shapes.control) }
                .pressFeedback(source)
                .padding(horizontal = 12.dp),
            verticalAlignment = Alignment.CenterVertically
        ) {
            CompositionLocalProvider(LocalContentColor provides ink) {
                if (leading != null) {
                    leading()
                    Spacer(Modifier.width(8.dp))
                }
                content()
            }
        }
    }
}

/** A list's dot (10 dp, the hue's ink) for a chip's `leading` slot or a row. */
@Composable
fun HueDot(ink: Color, modifier: Modifier = Modifier, size: Dp = 10.dp) {
    Box(modifier.size(size).background(ink, CircleShape))
}
