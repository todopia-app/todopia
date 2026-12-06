package com.todopia.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.width
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.dp
import com.todopia.ui.theme.Dope

/** A 1 dp horizontal hairline in the theme's `border`. */
@Composable
fun Divider(modifier: Modifier = Modifier, color: Color = Dope.colors.border) {
    Box(modifier.fillMaxWidth().height(1.dp).background(color))
}

/** A 1 dp vertical hairline in the theme's `border`. */
@Composable
fun VerticalDivider(modifier: Modifier = Modifier, color: Color = Dope.colors.border) {
    Box(modifier.fillMaxHeight().width(1.dp).background(color))
}
