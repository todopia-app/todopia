// Port of the dot of web/src/lib/widgets/ListRow.svelte (and the colour dot of the list chips).
package com.todopia.appponents

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.todopia.model.sidebar.Hue
import com.todopia.ui.theme.Dope
import com.todopia.ui.theme.ListHue

private const val RING_DP = 3

/**
 * A list's colour dot: the hue's ink on a ring of its surface (the web's 10 px dot with a 3 px `box-shadow`). The ring is
 * drawn outside the dot's own [size], so it takes no layout room.
 */
@Composable
fun ListDot(hue: ListHue, modifier: Modifier = Modifier, size: Dp = 10.dp) {
    val palette = Dope.colors.hue(hue)
    Canvas(modifier.size(size)) {
        val radius = this.size.minDimension / 2f
        drawCircle(palette.surface, radius + RING_DP.dp.toPx())
        drawCircle(palette.ink, radius)
    }
}

/** The theme hue of the model's sidebar [Hue] (the sidebar rows carry the model's enum). */
fun Hue.listHue(): ListHue = ListHue.fromKey(stored)
