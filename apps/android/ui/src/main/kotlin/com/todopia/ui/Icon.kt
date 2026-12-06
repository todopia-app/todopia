package com.todopia.ui

import androidx.compose.foundation.Image
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ColorFilter
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.todopia.ui.theme.Dope

/** The default icon size: 18 dp on buttons (16 dp inline in text rows). */
val IconSize = 18.dp

/**
 * A Feather icon tinted with [tint] (the surrounding ink by default). Decorative unless [contentDescription] is set; inside
 * a labelled button leave it off.
 */
@Composable
fun Icon(
    icon: ImageVector,
    modifier: Modifier = Modifier,
    contentDescription: String? = null,
    tint: Color = Color.Unspecified,
    size: Dp = IconSize
) {
    val ink = if (tint == Color.Unspecified) Dope.contentColor else tint
    Image(
        imageVector = icon,
        contentDescription = contentDescription,
        modifier = modifier.size(size).let { if (contentDescription == null) it.clearAndSetSemantics {} else it },
        colorFilter = ColorFilter.tint(ink)
    )
}
