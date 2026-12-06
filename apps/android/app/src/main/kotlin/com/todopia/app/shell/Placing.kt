// A task waiting for a tap on the calendar (landscape spec §5.1): the banner over the calendar that says so, with Cancel.
package com.todopia.app.shell

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.todopia.app.R
import com.todopia.appponents.drag.DropZones
import com.todopia.ui.GhostChip
import com.todopia.ui.Icon
import com.todopia.ui.Text
import com.todopia.ui.icons.DopeIcons
import com.todopia.ui.theme.Dope

/**
 * While [zones] holds a task to place: "Tap a time for “Title”" and Cancel (which ends the placement), on the snackbar's
 * card, at the bottom of the calendar (the date row and the all-day lanes stay free to tap). Nothing otherwise.
 */
@Composable
internal fun PlacingBanner(zones: DropZones, modifier: Modifier = Modifier) {
    val item = zones.placing ?: return
    val colors = Dope.colors
    val shape = Dope.shapes.lg
    val text = if (item.title.isBlank()) {
        stringResource(R.string.placing_hint_untitled)
    } else {
        stringResource(R.string.placing_hint, item.title)
    }
    Row(
        modifier
            .padding(16.dp)
            .widthIn(max = 512.dp)
            .shadow(8.dp, shape)
            .background(colors.popover, shape)
            .border(1.dp, colors.border, shape)
            .semantics { liveRegion = LiveRegionMode.Polite }
            .padding(start = 16.dp, end = 4.dp, top = 4.dp, bottom = 4.dp)
            .testTag(TAG_PLACING),
        horizontalArrangement = Arrangement.spacedBy(8.dp),
        verticalAlignment = Alignment.CenterVertically
    ) {
        Icon(DopeIcons.Calendar, tint = colors.mutedForeground)
        Text(
            text,
            Modifier.weight(1f, fill = false),
            color = colors.popoverForeground,
            maxLines = 2,
            overflow = TextOverflow.Ellipsis
        )
        GhostChip(onClick = zones::endPlacing) { Text(stringResource(R.string.cancel), color = colors.foreground) }
    }
}

/** The banner's handle for tests. */
internal const val TAG_PLACING = "placing"
