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
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import com.todopia.ui.Chip
import com.todopia.ui.Text
import com.todopia.ui.theme.Dope

/**
 * "Delete this list?" when it holds anything (web `list.delete`'s confirm): it names what goes to the Trash. Everything
 * is restorable for 30 days, so the question is only about the surprise.
 */
@Composable
internal fun ConfirmDeleteList(pending: PendingListDelete, onConfirm: () -> Unit, onDismiss: () -> Unit) {
    val colors = Dope.colors
    val counts = pending.counts
    val tasks = if (counts.tasks >
        0
    ) {
        pluralStringResource(R.plurals.confirm_holds_tasks, counts.tasks, counts.tasks)
    } else {
        null
    }
    val lists = if (counts.lists >
        0
    ) {
        pluralStringResource(R.plurals.confirm_holds_lists, counts.lists, counts.lists)
    } else {
        null
    }
    val holds = when {
        tasks != null && lists != null -> stringResource(R.string.confirm_holds_both, tasks, lists)
        else -> tasks ?: lists.orEmpty()
    }
    val untitled = stringResource(R.string.group_untitled_list)
    Dialog(onDismissRequest = onDismiss) {
        Column(
            Modifier
                .fillMaxWidth()
                .background(colors.popover, Dope.shapes.xl)
                .border(1.dp, colors.border, Dope.shapes.xl)
                .padding(20.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp)
        ) {
            Text(
                stringResource(R.string.confirm_delete_list_title, pending.name.ifBlank { untitled }),
                style = Dope.type.title,
                color = colors.popoverForeground
            )
            Text(stringResource(R.string.confirm_delete_list_body, holds), color = colors.mutedForeground)
            Row(
                Modifier.fillMaxWidth().padding(top = 8.dp),
                horizontalArrangement = Arrangement.spacedBy(8.dp, Alignment.End)
            ) {
                Chip(onClick = onDismiss) { Text(stringResource(R.string.confirm_cancel)) }
                Chip(onClick = onConfirm) {
                    Text(stringResource(R.string.menu_delete), color = colors.hues.red.ink)
                }
            }
        }
    }
}
