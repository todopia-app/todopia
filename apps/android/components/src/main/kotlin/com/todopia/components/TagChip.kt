// Port of the tag chips of web/src/lib/widgets (TagField, the editor's tag row).
package com.todopia.appponents

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.todopia.ui.Text
import com.todopia.ui.theme.Dope
import com.todopia.ui.theme.ListHue

/**
 * A tag as a read-only chip: `#name` in the hue's ink on its surface, the control's corner. [colorKey] is the tag's
 * stored colour (`""` and unknown values read as neutral). Pair it with a tap target of its own where it is pressable.
 */
@Composable
fun TagChip(name: String, modifier: Modifier = Modifier, colorKey: String = "") {
    val palette = Dope.colors.hue(ListHue.fromKey(colorKey))
    Text(
        "#$name",
        modifier
            .background(palette.surface, Dope.shapes.control)
            .padding(horizontal = 8.dp, vertical = 2.dp),
        style = Dope.type.small,
        color = palette.ink,
        maxLines = 1
    )
}
