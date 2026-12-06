package com.todopia.app.shell

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import com.todopia.app.R
import com.todopia.sync.Access
import com.todopia.ui.Text
import com.todopia.ui.theme.Dope

/** Whether the read-only strip shows for [access]: the account cannot edit and is under billing (billing spec §5.4). */
internal fun showsAccessStrip(access: Access?): Boolean = access != null && !access.canEdit && access.billing

/**
 * The strip at the top of the shell while the account cannot edit (billing spec §5.4, "Android."): what happened, that
 * nothing is lost, the [heldChanges] the server refused that wait on this phone, and the [heldCaptures] the capture queue
 * keeps. Words only: no purchase button, no link, no directions to a checkout (Google Play's rule). Nothing when
 * [showsAccessStrip] is false.
 */
@Composable
internal fun AccessStrip(access: Access?, heldChanges: Int, heldCaptures: Int, modifier: Modifier = Modifier) {
    if (!showsAccessStrip(access)) return
    val colors = Dope.colors
    val line = colors.border
    Column(
        modifier
            .fillMaxWidth()
            .background(colors.muted)
            .drawWithContent {
                drawContent()
                drawLine(line, Offset(0f, size.height - 0.5f), Offset(size.width, size.height - 0.5f), 1f)
            }
            .semantics(mergeDescendants = true) { liveRegion = LiveRegionMode.Polite }
            .padding(horizontal = 16.dp, vertical = 10.dp)
            .testTag(TAG_ACCESS_STRIP),
        verticalArrangement = Arrangement.spacedBy(2.dp)
    ) {
        Text(stringResource(R.string.access_strip_ended), color = colors.foreground)
        if (heldChanges > 0) {
            Text(
                pluralStringResource(R.plurals.access_strip_held_changes, heldChanges, heldChanges),
                color = colors.mutedForeground
            )
        }
        if (heldCaptures > 0) {
            Text(
                pluralStringResource(R.plurals.access_strip_held_captures, heldCaptures, heldCaptures),
                color = colors.mutedForeground
            )
        }
    }
}

/** The strip's handle for tests. */
internal const val TAG_ACCESS_STRIP = "access-strip"
