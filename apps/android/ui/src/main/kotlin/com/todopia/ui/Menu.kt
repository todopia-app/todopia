package com.todopia.ui

import androidx.compose.animation.core.Animatable
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.sizeIn
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.TransformOrigin
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.DpOffset
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.IntRect
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Popup
import androidx.compose.ui.window.PopupPositionProvider
import androidx.compose.ui.window.PopupProperties
import com.todopia.ui.theme.Dope
import com.todopia.ui.theme.LocalContentColor

private val MenuMargin = 8.dp
private val MenuMinWidth = 192.dp
private const val MENU_START_SCALE = 0.96f

/**
 * A popup menu (port of web/src/lib/ui/Menu.svelte): the theme's `popover` surface, a 1 dp `border`, the derived menu
 * corner, a shadow. Place it inside the anchor's box: it opens under the anchor's start edge, flips above it when there is
 * no room below, and stays 8 dp inside the window. A tap outside or back calls [onDismissRequest].
 */
@Composable
fun Menu(
    expanded: Boolean,
    onDismissRequest: () -> Unit,
    modifier: Modifier = Modifier,
    offset: DpOffset = DpOffset.Zero,
    content: @Composable ColumnScope.() -> Unit
) {
    if (!expanded) return
    val density = LocalDensity.current
    val position =
        remember(offset, density) {
            with(density) {
                MenuPosition(MenuMargin.roundToPx(), IntOffset(offset.x.roundToPx(), offset.y.roundToPx()))
            }
        }
    Popup(position, onDismissRequest, PopupProperties(focusable = true)) {
        MenuSurface(modifier, content)
    }
}

@Composable
internal fun MenuSurface(modifier: Modifier, content: @Composable ColumnScope.() -> Unit) {
    val colors = Dope.colors
    val motion = Dope.motion
    val shape = Dope.shapes.menu
    val enter = remember { Animatable(if (motion.enabled) 0f else 1f) }
    LaunchedEffect(Unit) { if (motion.enabled) enter.animateTo(1f, motion.fast()) }
    Column(
        modifier
            .graphicsLayer {
                val t = enter.value
                alpha = t
                scaleX = MENU_START_SCALE + (1f - MENU_START_SCALE) * t
                scaleY = scaleX
                transformOrigin = TransformOrigin(0f, 0f)
            }
            .shadow(8.dp, shape)
            .background(colors.popover, shape)
            .border(1.dp, colors.border, shape)
            .widthIn(min = MenuMinWidth)
            .width(IntrinsicSize.Max)
            .sizeIn(maxHeight = 480.dp)
            .verticalScroll(rememberScrollState())
            .padding(4.dp)
    ) {
        CompositionLocalProvider(LocalContentColor provides colors.popoverForeground) { content() }
    }
}

/** A row of a [Menu]: 44 dp tall, 15 sp, optional leading icon and a muted [hint] (a shortcut or a value) at the end. */
@Composable
fun MenuItem(
    text: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    icon: ImageVector? = null,
    hint: String? = null,
    destructive: Boolean = false,
    enabled: Boolean = true,
    dot: Color? = null
) {
    val colors = Dope.colors
    val ink = if (destructive) colors.hues.red.ink else colors.popoverForeground
    Row(
        modifier
            .fillMaxWidth()
            .alpha(if (enabled) 1f else DISABLED_ALPHA)
            .pressable(onClick, Dope.shapes.control, enabled)
            .padding(horizontal = 12.dp),
        horizontalArrangement = Arrangement.spacedBy(8.dp),
        verticalAlignment = Alignment.CenterVertically
    ) {
        if (icon != null) Icon(icon, tint = ink)
        if (dot != null) HueDot(dot)
        Text(text, Modifier.weight(1f), color = ink, maxLines = 1)
        if (hint != null) Text(hint, color = colors.mutedForeground, maxLines = 1)
    }
}

/** A muted heading row of a [Menu]. */
@Composable
fun MenuHeader(text: String, modifier: Modifier = Modifier) {
    Text(
        text,
        modifier.padding(start = 12.dp, end = 12.dp, top = 8.dp, bottom = 4.dp),
        color = Dope.colors.mutedForeground
    )
}

/** A hairline between groups of rows. */
@Composable
fun MenuDivider() {
    Divider(Modifier.padding(vertical = 4.dp))
}

private class MenuPosition(private val margin: Int, private val offset: IntOffset) : PopupPositionProvider {
    override fun calculatePosition(
        anchorBounds: IntRect,
        windowSize: IntSize,
        layoutDirection: LayoutDirection,
        popupContentSize: IntSize
    ): IntOffset {
        val startX =
            if (layoutDirection == LayoutDirection.Ltr) {
                anchorBounds.left + offset.x
            } else {
                anchorBounds.right - popupContentSize.width - offset.x
            }
        val maxX = (windowSize.width - popupContentSize.width - margin).coerceAtLeast(margin)
        val x = startX.coerceIn(margin, maxX)
        val below = anchorBounds.bottom + offset.y
        val above = anchorBounds.top - popupContentSize.height - offset.y
        val fitsBelow = below + popupContentSize.height <= windowSize.height - margin
        val y = if (fitsBelow || above < margin) below else above
        val maxY = (windowSize.height - popupContentSize.height - margin).coerceAtLeast(margin)
        return IntOffset(x, y.coerceIn(margin, maxY))
    }
}
