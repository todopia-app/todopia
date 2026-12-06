package com.todopia.app.shell

import androidx.compose.foundation.layout.displayCutoutPadding
import androidx.compose.foundation.layout.systemBarsPadding
import androidx.compose.ui.Modifier

/**
 * Keeps a full-window surface of the shell (the panes, the overlays) clear of the system bars and the display cutout:
 * in landscape the camera's side is padded by the cutout's inset, and each side only by its own (the paddings consume
 * what the previous one applied, so a side takes the larger inset, never the sum, and the side without a camera or a
 * bar keeps its room). Landscape spec §2 "Insets".
 */
internal fun Modifier.shellInsetsPadding(): Modifier = systemBarsPadding().displayCutoutPadding()
