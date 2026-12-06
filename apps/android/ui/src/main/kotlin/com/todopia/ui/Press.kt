package com.todopia.ui

import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.interaction.InteractionSource
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsPressedAsState
import androidx.compose.foundation.layout.sizeIn
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.graphics.drawOutline
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.unit.dp
import com.todopia.ui.theme.Dope

/** The smallest touch target (44 dp). */
val TouchTarget = 44.dp

/**
 * Press feedback in the same frame as the touch: while [source] is pressed the shape fills with [tint] (the theme's
 * `accent`). The state is read in the draw phase, so a press recomposes nothing.
 */
@Composable
fun Modifier.pressFeedback(
    source: InteractionSource,
    shape: Shape = Dope.shapes.control,
    tint: Color = Dope.colors.accent
): Modifier {
    val pressed = source.collectIsPressedAsState()
    return drawBehind {
        if (pressed.value) drawOutline(shape.createOutline(size, layoutDirection, this), tint)
    }
}

/** A click target with no indication (the feedback is [pressFeedback]) and a button role. */
@OptIn(ExperimentalFoundationApi::class)
fun Modifier.tapTarget(
    source: MutableInteractionSource,
    enabled: Boolean = true,
    role: Role = Role.Button,
    onClickLabel: String? = null,
    onLongClick: (() -> Unit)? = null,
    onClick: () -> Unit
): Modifier = combinedClickable(
    interactionSource = source,
    indication = null,
    enabled = enabled,
    role = role,
    onClickLabel = onClickLabel,
    onLongClick = onLongClick,
    onClick = onClick
)

/**
 * A pressable surface: [shape] fills with the accent while pressed, in the same frame; clicks and long clicks carry a
 * button role. Give it a size of at least [TouchTarget] ([Modifier.sizeIn] is applied to the height and width unless
 * [minTouch] is false).
 */
@Composable
fun Modifier.pressable(
    onClick: () -> Unit,
    shape: Shape = Dope.shapes.control,
    enabled: Boolean = true,
    role: Role = Role.Button,
    onClickLabel: String? = null,
    onLongClick: (() -> Unit)? = null,
    minTouch: Boolean = true
): Modifier {
    val source = remember { MutableInteractionSource() }
    return this
        .then(if (minTouch) Modifier.sizeIn(minWidth = TouchTarget, minHeight = TouchTarget) else Modifier)
        .pressFeedback(source, shape)
        .tapTarget(source, enabled, role, onClickLabel, onLongClick, onClick)
}
