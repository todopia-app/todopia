package com.todopia.feature.tasks

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import com.todopia.ui.Chip
import com.todopia.ui.Text
import com.todopia.ui.theme.Dope

/**
 * A question before something that cannot be undone (Delete forever, Empty trash): [title], what will happen in [body],
 * Cancel and the destructive [confirmLabel]. A tap outside or back dismisses it.
 */
@Composable
internal fun ConfirmDialog(
    title: String,
    body: String,
    confirmLabel: String,
    onConfirm: () -> Unit,
    onDismiss: () -> Unit
) {
    val colors = Dope.colors
    Dialog(onDismissRequest = onDismiss) {
        Column(
            Modifier
                .fillMaxWidth()
                .background(colors.popover, Dope.shapes.xl)
                .border(1.dp, colors.border, Dope.shapes.xl)
                .padding(20.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp)
        ) {
            Text(title, style = Dope.type.title, color = colors.popoverForeground)
            Text(body, color = colors.mutedForeground)
            Row(
                Modifier.fillMaxWidth().padding(top = 8.dp),
                horizontalArrangement = Arrangement.spacedBy(8.dp, Alignment.End)
            ) {
                Chip(onClick = onDismiss) { Text(stringResource(R.string.confirm_cancel)) }
                Chip(onClick = onConfirm) { Text(confirmLabel, color = colors.hues.red.ink) }
            }
        }
    }
}
