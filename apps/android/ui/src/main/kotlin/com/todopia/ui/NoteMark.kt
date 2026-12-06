package com.todopia.ui

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.scale
import androidx.compose.ui.graphics.vector.PathParser
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.todopia.ui.theme.Dope

// The checkbox's own geometry on an 18-unit box: 1.5 stroke, a folded bottom-right corner, two lines of text.
private const val NOTE_PATH =
    "M11.5 17.25H6A5.25 5.25 0 0 1 .75 12V6A5.25 5.25 0 0 1 6 .75h6A5.25 5.25 0 0 1 17.25 6v5.5z" +
        "V13a1.5 1.5 0 0 1 1.5-1.5h4.25M5 6h8M5 9.5h4.5"
private const val NOTE_UNITS = 18f
private const val NOTE_STROKE = 1.5f

/**
 * The mark of a note, in the place of a task's checkbox wherever a row shows one outside the calendar (port of
 * web/src/lib/ui/NoteMark.svelte): the checkbox's 18 dp box with two lines of text and a folded corner, in the muted ink.
 * An image, not a control: a note is never done.
 */
@Composable
fun NoteMark(modifier: Modifier = Modifier, size: Dp = 18.dp) {
    val ink = Dope.colors.mutedForeground
    val label = stringResource(R.string.ui_note)
    val path = remember { PathParser().parsePathString(NOTE_PATH).toPath() }
    Canvas(
        modifier
            .size(size)
            .semantics {
                role = Role.Image
                contentDescription = label
            }
    ) {
        scale(this.size.minDimension / NOTE_UNITS, pivot = Offset.Zero) {
            drawPath(path, ink, style = Stroke(NOTE_STROKE, cap = StrokeCap.Round, join = StrokeJoin.Round))
        }
    }
}
