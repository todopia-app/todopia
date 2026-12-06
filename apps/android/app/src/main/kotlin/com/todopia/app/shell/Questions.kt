package com.todopia.app.shell

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import com.todopia.app.R
import com.todopia.appmands.AskDeleteScope
import com.todopia.appmands.ConfirmEmpty
import com.todopia.appmands.ConfirmListDelete
import com.todopia.appmands.ConfirmPurge
import com.todopia.appmands.ConfirmTagDelete
import com.todopia.appmands.ListCommands
import com.todopia.appmands.ListRef
import com.todopia.appmands.TagCommands
import com.todopia.appmands.TagRef
import com.todopia.appmands.TaskCloseCommands
import com.todopia.appmands.TaskDeleteRepeat
import com.todopia.appmands.TrashCommands
import com.todopia.model.repeat.DeleteScope
import com.todopia.ui.Chip
import com.todopia.ui.Text
import com.todopia.ui.theme.Dope

/** The dialogs a command asks through [CommandHost.question]. */
@Composable
fun Questions(host: CommandHost) {
    val q = host.question ?: return
    Dialog(onDismissRequest = host::dismissQuestion) {
        Column(
            Modifier
                .widthIn(max = 360.dp)
                .background(Dope.colors.popover, Dope.shapes.lg)
                .padding(20.dp),
            verticalArrangement = Arrangement.spacedBy(16.dp)
        ) {
            when (q) {
                is AskDeleteScope -> {
                    Text(stringResource(R.string.delete_repeating_title, q.title), style = Dope.type.title)
                    Choice(stringResource(R.string.delete_only_this)) {
                        host.answer(
                            TaskCloseCommands.deleteRepeat,
                            TaskDeleteRepeat(q.subject.id, DeleteScope.THIS, q.subject.occurrence)
                        )
                    }
                    Choice(stringResource(R.string.delete_all_future)) {
                        host.answer(
                            TaskCloseCommands.deleteRepeat,
                            TaskDeleteRepeat(q.subject.id, DeleteScope.FUTURE, q.subject.occurrence)
                        )
                    }
                    Choice(stringResource(R.string.delete_all_unfinished)) {
                        host.answer(
                            TaskCloseCommands.deleteRepeat,
                            TaskDeleteRepeat(q.subject.id, DeleteScope.UNFINISHED, q.subject.occurrence)
                        )
                    }
                    Choice(stringResource(R.string.cancel), host::dismissQuestion)
                }

                is ConfirmListDelete -> Confirm(
                    stringResource(R.string.delete_list_body, q.lists, q.tasks),
                    stringResource(R.string.delete),
                    { host.answer(ListCommands.trash, ListRef(q.id)) },
                    host::dismissQuestion
                )

                is ConfirmTagDelete -> Confirm(
                    stringResource(R.string.delete_tag_body, q.tasks),
                    stringResource(R.string.delete),
                    { host.answer(TagCommands.trash, TagRef(q.id)) },
                    host::dismissQuestion
                )

                is ConfirmPurge -> Confirm(
                    stringResource(R.string.purge_body),
                    stringResource(R.string.delete_forever),
                    { host.answer(TrashCommands.purgeNow, q.root) },
                    host::dismissQuestion
                )

                is ConfirmEmpty -> Confirm(
                    stringResource(R.string.empty_body, q.entries),
                    stringResource(R.string.empty_trash),
                    { host.answer(TrashCommands.emptyNow, Unit) },
                    host::dismissQuestion
                )

                else -> host.dismissQuestion()
            }
        }
    }
}

@Composable
private fun Choice(label: String, onClick: () -> Unit) {
    Chip(onClick = onClick, modifier = Modifier.fillMaxWidth()) { Text(label) }
}

@Composable
private fun Confirm(body: String, confirm: String, onConfirm: () -> Unit, onCancel: () -> Unit) {
    Text(body)
    Row(
        Modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.spacedBy(8.dp, androidx.compose.ui.Alignment.End)
    ) {
        Chip(onClick = onCancel) { Text(stringResource(R.string.cancel)) }
        Chip(onClick = onConfirm, selected = true) { Text(confirm) }
    }
}
