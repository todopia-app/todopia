// Port of web/src/lib/features/trash/Trash.svelte (M5a spec §7, A18-A25) as a phone screen (spec §2, §8.3): one entry per
// batch with its root's title and the days left, Restore, Delete forever (confirm) and Empty trash (confirm); a nested
// entry cannot be restored. Every action is a command through the runner; nothing here writes the store.
package com.todopia.feature.tasks

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.runtime.Composable
import androidx.compose.runtime.State
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import com.todopia.appmands.ConfirmEmpty
import com.todopia.appmands.ConfirmPurge
import com.todopia.appmands.Restored
import com.todopia.appmands.RunOutcome
import com.todopia.appmands.Runner
import com.todopia.appmands.TrashCommands
import com.todopia.appponents.PlannerSnapshot
import com.todopia.model.trash.TrashKind
import com.todopia.ui.Chip
import com.todopia.ui.Divider
import com.todopia.ui.Icon
import com.todopia.ui.IconButton
import com.todopia.ui.NoteMark
import com.todopia.ui.Text
import com.todopia.ui.icons.DopeIcons
import com.todopia.ui.theme.Dope

/** The question on screen, if any: its data is the command's own effect value. */
private sealed interface Question {
    data class Purge(val effect: ConfirmPurge, val title: String) : Question

    data class Empty(val effect: ConfirmEmpty) : Question
}

/**
 * The Trash screen. [planner] is the app's snapshot of the store (the entries are rebuilt when its revision or the minute
 * moves, never per frame); Restore runs `trash.restore`, Delete forever `trash.purge` and Empty trash `trash.empty`,
 * each asking first where the command says so, then the internal `trash.purgeNow` / `trash.emptyNow` after the answer.
 */
@Composable
fun TrashScreen(planner: State<PlannerSnapshot>, runner: Runner, actions: TrashActions, modifier: Modifier = Modifier) {
    val colors = Dope.colors
    val snapshot = planner.value
    val entries = remember(snapshot.revision, snapshot.now) {
        trashEntries(snapshot.reader, snapshot.now.toEpochMilli())
    }
    var question by remember { mutableStateOf<Question?>(null) }
    val canEmpty = remember(snapshot.revision) { runner.available(TrashCommands.empty, Unit) }
    BackHandler { actions.back() }

    Column(modifier.fillMaxSize().background(colors.background)) {
        Row(
            Modifier.fillMaxWidth().height(56.dp).padding(start = 4.dp, end = 12.dp),
            verticalAlignment = Alignment.CenterVertically
        ) {
            IconButton(DopeIcons.ArrowLeft, stringResource(R.string.trash_back), { actions.back() })
            Text(
                stringResource(R.string.trash_title),
                Modifier.weight(1f).semantics { heading() },
                style = Dope.type.title,
                maxLines = 1
            )
            Chip(
                onClick = {
                    val out = runner.execute(TrashCommands.empty, Unit)
                    (out as? RunOutcome.Effect)?.value?.let {
                        it as? ConfirmEmpty
                    }?.let { question = Question.Empty(it) }
                },
                enabled = canEmpty
            ) { Text(stringResource(R.string.trash_empty_action)) }
        }
        if (entries.isEmpty()) {
            EmptyState()
        } else {
            LazyColumn(Modifier.fillMaxSize()) {
                items(entries, key = { it.root.batch }) { entry ->
                    EntryRow(
                        entry,
                        onRestore = {
                            val out = runner.execute(TrashCommands.restore, entry.root)
                            ((out as? RunOutcome.Ran)?.info as? Restored)?.let { actions.restored(it.kind) }
                        },
                        onDelete = { title ->
                            val out = runner.execute(TrashCommands.purge, entry.root)
                            (out as? RunOutcome.Effect)?.value?.let { it as? ConfirmPurge }
                                ?.let { question = Question.Purge(it, title) }
                        }
                    )
                }
            }
        }
    }
    when (val q = question) {
        is Question.Purge -> ConfirmDialog(
            title = stringResource(R.string.trash_confirm_purge_title),
            body = stringResource(R.string.trash_confirm_purge_body, q.title) +
                if (q.effect.nested) " " + stringResource(R.string.trash_confirm_purge_nested) else "",
            confirmLabel = stringResource(R.string.trash_delete_forever),
            onConfirm = {
                question = null
                runner.run(TrashCommands.purgeNow, q.effect.root)
            },
            onDismiss = { question = null }
        )

        is Question.Empty -> ConfirmDialog(
            title = stringResource(R.string.trash_confirm_empty_title),
            body = pluralStringResource(R.plurals.trash_confirm_empty_body, q.effect.entries, q.effect.entries),
            confirmLabel = stringResource(R.string.trash_empty_action),
            onConfirm = {
                question = null
                runner.run(TrashCommands.emptyNow, Unit)
            },
            onDismiss = { question = null }
        )

        null -> Unit
    }
}

@Composable
private fun EmptyState() {
    val colors = Dope.colors
    Box(Modifier.fillMaxSize().padding(32.dp), contentAlignment = Alignment.Center) {
        Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Text(stringResource(R.string.trash_empty_state), style = Dope.type.bodyMedium)
            Text(stringResource(R.string.trash_empty_hint), color = colors.mutedForeground)
        }
    }
}

@Composable
private fun EntryRow(entry: TrashEntry, onRestore: () -> Unit, onDelete: (title: String) -> Unit) {
    val colors = Dope.colors
    val title = entryTitle(entry)
    val restore = stringResource(R.string.trash_restore_named, title)
    val delete = stringResource(R.string.trash_delete_forever_named, title)
    Column(Modifier.fillMaxWidth()) {
        Column(
            Modifier.fillMaxWidth().padding(start = 16.dp, end = 16.dp, top = 12.dp, bottom = 4.dp),
            verticalArrangement = Arrangement.spacedBy(2.dp)
        ) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                KindMark(entry)
                Text(title, Modifier.weight(1f), style = Dope.type.bodyMedium, maxLines = 2)
            }
            Text(entryMeta(entry), style = Dope.type.small, color = colors.mutedForeground)
        }
        Row(Modifier.padding(horizontal = 8.dp), horizontalArrangement = Arrangement.spacedBy(4.dp)) {
            Chip(
                onClick = onRestore,
                enabled = entry.blockedBy == null,
                modifier = Modifier.semantics { contentDescription = restore }
            ) { Text(stringResource(R.string.trash_restore)) }
            Chip(onClick = { onDelete(title) }, modifier = Modifier.semantics { contentDescription = delete }) {
                Text(stringResource(R.string.trash_delete_forever), color = colors.hues.red.ink)
            }
        }
        Divider(Modifier.padding(top = 4.dp))
    }
}

/** The kind of the entry: a list, a tag, a note, a won't-do task or a task (the web's icons). */
@Composable
private fun KindMark(entry: TrashEntry) {
    val ink = Dope.colors.mutedForeground
    when {
        entry.note -> NoteMark()
        entry.root.kind == TrashKind.LIST -> Icon(DopeIcons.List, tint = ink, size = 16.dp)
        entry.root.kind == TrashKind.TAG -> Icon(DopeIcons.Tag, tint = ink, size = 16.dp)
        entry.wontDo -> Icon(DopeIcons.X, tint = ink, size = 16.dp)
        else -> Icon(DopeIcons.Check, tint = ink, size = 16.dp)
    }
}

/** `List “Work”, 2 lists and 12 tasks`, `“Buy milk” and 3 subtasks`, `Tag “urgent”` (an empty name reads Untitled ...). */
@Composable
private fun entryTitle(e: TrashEntry): String {
    val quoted = if (e.name.isEmpty()) null else stringResource(R.string.trash_quoted, e.name)
    return when (e.root.kind) {
        TrashKind.TAG ->
            if (e.name.isEmpty()) {
                stringResource(
                    R.string.trash_untitled_tag
                )
            } else {
                stringResource(R.string.trash_tag, e.name)
            }

        TrashKind.TASK -> {
            val base = quoted ?: stringResource(R.string.trash_untitled_task)
            if (e.subTasks > 0) {
                stringResource(
                    R.string.trash_and,
                    base,
                    pluralStringResource(R.plurals.trash_n_subtasks, e.subTasks, e.subTasks)
                )
            } else {
                base
            }
        }

        TrashKind.LIST -> {
            val base = if (e.name.isEmpty()) {
                stringResource(R.string.trash_untitled_list)
            } else {
                stringResource(R.string.trash_list, e.name)
            }
            val lists = if (e.subLists >
                0
            ) {
                pluralStringResource(R.plurals.trash_n_lists, e.subLists, e.subLists)
            } else {
                null
            }
            val tasks = if (e.subTasks >
                0
            ) {
                pluralStringResource(R.plurals.trash_n_tasks, e.subTasks, e.subTasks)
            } else {
                null
            }
            when {
                lists != null && tasks != null -> stringResource(R.string.trash_and_three, base, lists, tasks)
                lists != null || tasks != null -> stringResource(R.string.trash_and, base, lists ?: tasks.orEmpty())
                else -> base
            }
        }
    }
}

/** "Deleted 3 days ago · 27 days left", or "... · In “Work”, which is in the trash" for a nested entry. */
@Composable
private fun entryMeta(e: TrashEntry): String {
    val deleted = when (e.daysAgo) {
        0 -> stringResource(R.string.trash_deleted_today)
        1 -> stringResource(R.string.trash_deleted_yesterday)
        else -> pluralStringResource(R.plurals.trash_deleted_days_ago, e.daysAgo, e.daysAgo)
    }
    val blocked = e.blockedBy
    val tail = when {
        blocked != null -> stringResource(
            R.string.trash_nested,
            if (blocked.name.isEmpty()) {
                stringResource(if (blocked.isList) R.string.trash_untitled_list else R.string.trash_untitled_task)
            } else {
                stringResource(R.string.trash_quoted, blocked.name)
            }
        )

        e.daysLeft == 0 -> stringResource(R.string.trash_for_good)

        else -> pluralStringResource(R.plurals.trash_days_left, e.daysLeft, e.daysLeft)
    }
    return stringResource(R.string.trash_meta, deleted, tail)
}
