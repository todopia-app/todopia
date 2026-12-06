package com.todopia.ui

import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.todopia.ui.theme.Dope

private val ButtonFace = 36.dp

/**
 * A ghost icon button (port of web/src/lib/ui/IconButton.svelte): a 44 dp touch target around a 36 dp control-cornered
 * face that fills with the accent while pressed. [label] is the accessible name (the icon itself is decorative).
 */
@Composable
fun IconButton(
    icon: ImageVector,
    label: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    tint: Color = Dope.colors.mutedForeground,
    enabled: Boolean = true,
    iconSize: Dp = IconSize
) {
    val source = remember { MutableInteractionSource() }
    Box(
        modifier
            .size(TouchTarget)
            .tapTarget(source, enabled, onClickLabel = null, onClick = onClick)
            .semantics { contentDescription = label },
        contentAlignment = Alignment.Center
    ) {
        Box(
            Modifier.size(ButtonFace).pressFeedback(source),
            contentAlignment = Alignment.Center
        ) {
            Icon(icon, tint = if (enabled) tint else tint.copy(alpha = DISABLED_ALPHA), size = iconSize)
        }
    }
}

/** The opacity of a disabled control. */
const val DISABLED_ALPHA = 0.45f
