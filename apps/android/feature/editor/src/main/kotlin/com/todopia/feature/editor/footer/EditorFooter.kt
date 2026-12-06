// The editor's footer (port of web TaskEditor.svelte's `.foot`, TagField.svelte, spec M2c §6.4): where the task lives
// (its list chip, which opens the picker; its tags with a remove on each and an add that filters, or creates), then
// expand / collapse and the ⋯ menu. Pinned under the scrolling content. A draft shows the list and expand only: tags
// and the menu need a task.
package com.todopia.feature.editor.footer

import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.text.input.KeyboardActionHandler
import androidx.compose.foundation.text.input.clearText
import androidx.compose.foundation.text.input.rememberTextFieldState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.CustomAccessibilityAction
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.customActions
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.unit.dp
import com.todopia.feature.editor.EditorController
import com.todopia.feature.editor.MoreAction
import com.todopia.feature.editor.R
import com.todopia.model.list.hueOf
import com.todopia.model.list.liveLists
import com.todopia.model.store.PlannerReader
import com.todopia.model.tag.cleanTagName
import com.todopia.model.tag.findTagByName
import com.todopia.model.tag.liveTags
import com.todopia.model.tag.liveTagsOf
import com.todopia.ui.Chip
import com.todopia.ui.Divider
import com.todopia.ui.DopeTextField
import com.todopia.ui.GhostChip
import com.todopia.ui.HueDot
import com.todopia.ui.Icon
import com.todopia.ui.IconButton
import com.todopia.ui.Menu
import com.todopia.ui.MenuItem
import com.todopia.ui.Text
import com.todopia.ui.icons.DopeIcons
import com.todopia.ui.pressable
import com.todopia.ui.theme.Dope
import com.todopia.ui.theme.ListHue
import todopia.sync.v1.List as PbList
import todopia.sync.v1.ListKind
import todopia.sync.v1.TaskStatus

/** Every live list in tree order with its depth: the Inbox first, then the custom lists under their parents. */
internal fun flattenLists(r: PlannerReader): List<Pair<PbList, Int>> {
    val out = ArrayList<Pair<PbList, Int>>()
    r.lists.values.firstOrNull {
        it.kind == ListKind.LIST_KIND_INBOX && it.deleted_at == null
    }?.let { out.add(it to 0) }
    fun walk(parent: String?, depth: Int) {
        for (l in liveLists(r, parent)) {
            out.add(l to depth)
            walk(l.id, depth + 1)
        }
    }
    walk(null, 0)
    return out
}

@Composable
internal fun EditorFooter(c: EditorController, full: Boolean, onExpand: () -> Unit, onCollapse: () -> Unit) {
    var tagInput by remember { mutableStateOf(false) }
    // No ⤢ button: the sheet expands and collapses by its drag (owner 2026-11-23); a screen reader gets the same as
    // the footer's action.
    val sizeLabel = stringResource(if (full) R.string.editor_collapse else R.string.editor_expand)
    Column(
        Modifier.fillMaxWidth().semantics {
            customActions = listOf(
                CustomAccessibilityAction(sizeLabel) {
                    if (full) onCollapse() else onExpand()
                    true
                }
            )
        }
    ) {
        Divider()
        if (tagInput && !c.isDraft && c.canEdit) TagInput(c) { tagInput = false }
        Row(Modifier.fillMaxWidth().padding(horizontal = 8.dp), verticalAlignment = Alignment.CenterVertically) {
            Row(
                Modifier.weight(1f).horizontalScroll(rememberScrollState()),
                horizontalArrangement = Arrangement.spacedBy(4.dp),
                verticalAlignment = Alignment.CenterVertically
            ) {
                ListChip(c)
                if (!c.isDraft) TagChips(c) { tagInput = true }
            }
            // The task's day in the calendar, one tap (owner 2026-11-24); the calendar tab's own picture.
            if (c.canShowInCalendar) {
                IconButton(DopeIcons.Calendar, stringResource(R.string.editor_show_in_calendar), c::showInCalendar)
            }
            if (!c.isDraft) MoreMenu(c)
        }
    }
}

@Composable
private fun ListChip(c: EditorController) {
    val list = c.list
    val name = list?.name.orEmpty()
    val ink = Dope.colors.hue(ListHue.fromKey(hueOf(list?.color.orEmpty()).id)).ink
    Box {
        GhostChip(
            onClick = c::pickList,
            Modifier.listDescription(stringResource(R.string.list_chip, name)),
            leading = { HueDot(ink, size = 8.dp) }
        ) { Text(name, maxLines = 1) }
        Menu(c.listPickerOpen, { c.listPickerOpen = false }) {
            flattenLists(c.snapshot.reader).forEach { (l, depth) ->
                MenuItem(
                    l.name,
                    { c.moveToList(l.id) },
                    Modifier.padding(start = 12.dp * depth),
                    dot = Dope.colors.hue(ListHue.fromKey(hueOf(l.color).id)).ink
                )
            }
        }
    }
}

private fun Modifier.listDescription(text: String): Modifier = this.semantics { contentDescription = text }

@Composable
private fun TagChips(c: EditorController, onAdd: () -> Unit) {
    val reader = c.snapshot.reader
    val id = c.taskId ?: return
    liveTagsOf(reader, id).forEach { tag ->
        Chip(
            onClick = { if (c.editOrSayPaused()) c.removeTag(tag.id) },
            Modifier.listDescription(stringResource(R.string.tag_remove, tag.name))
        ) {
            Text("#${tag.name}", maxLines = 1)
            Icon(DopeIcons.X, Modifier.padding(start = 4.dp), tint = Dope.colors.mutedForeground, size = 14.dp)
        }
    }
    IconButton(DopeIcons.Tag, stringResource(R.string.tag_add), { if (c.editOrSayPaused()) onAdd() })
}

/** The add-tag field: typing filters the live tags the task does not carry; Done or a tap adds one, a free name creates it. */
@Composable
private fun TagInput(c: EditorController, onClose: () -> Unit) {
    val reader = c.snapshot.reader
    val id = c.taskId ?: return
    val query = rememberTextFieldState()
    val focus = remember { FocusRequester() }
    val text = query.text.toString()
    val error = when {
        text.any { it.isWhitespace() || it == '\u0085' } -> stringResource(R.string.tag_spaces)
        text.isNotEmpty() && cleanTagName(text) == null -> stringResource(R.string.tag_too_long)
        else -> null
    }
    val on = liveTagsOf(reader, id).map { it.id }.toSet()
    val q = text.lowercase()
    val matches = if (error != null) {
        emptyList()
    } else {
        liveTags(reader).filter { it.id !in on && it.name.lowercase().contains(q) }
            .sortedBy { if (it.name.lowercase() == q) 0 else 1 }
    }
    val create = cleanTagName(text)?.takeIf { error == null && findTagByName(reader, it) == null }

    fun pickFirst() {
        val first = matches.firstOrNull()
        when {
            first != null -> c.addTag(first.id)
            create != null -> c.createTag(create)
            else -> return
        }
        query.clearText()
    }
    LaunchedEffect(Unit) {
        withFrameNanos { }
        focus.requestFocus()
    }
    Column(Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 4.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            DopeTextField(
                query,
                stringResource(R.string.tag_placeholder),
                Modifier.weight(1f).focusRequester(focus),
                placeholder = stringResource(R.string.tag_placeholder),
                keyboardOptions = KeyboardOptions(imeAction = ImeAction.Done),
                onSubmit = KeyboardActionHandler { pickFirst() }
            )
            IconButton(DopeIcons.X, stringResource(R.string.tag_done), onClose)
        }
        error?.let { Text(it, color = Dope.colors.destructive) }
        Column(Modifier.heightIn(max = 176.dp).verticalScroll(rememberScrollState())) {
            matches.forEach { tag ->
                TagOption("#${tag.name}") {
                    c.addTag(tag.id)
                    query.clearText()
                }
            }
            create?.let {
                TagOption(stringResource(R.string.tag_create, it)) {
                    c.createTag(it)
                    query.clearText()
                }
            }
        }
    }
}

@Composable
private fun TagOption(text: String, onClick: () -> Unit) {
    Row(
        Modifier.fillMaxWidth().pressable(onClick, Dope.shapes.control).padding(horizontal = 12.dp),
        verticalAlignment = Alignment.CenterVertically
    ) { Text(text, maxLines = 1) }
}

@Composable
private fun MoreMenu(c: EditorController) {
    var open by remember { mutableStateOf(false) }
    Box {
        IconButton(DopeIcons.MoreHorizontal, stringResource(R.string.editor_more), { open = true })
        Menu(open, { open = false }) {
            c.moreEntries().forEach { action ->
                MenuItem(
                    moreLabel(action, c),
                    {
                        open = false
                        c.run(action)
                    },
                    icon = if (action == MoreAction.DELETE) DopeIcons.Trash2 else null,
                    destructive = action == MoreAction.DELETE
                )
            }
        }
    }
}

@Composable
private fun moreLabel(action: MoreAction, c: EditorController): String = stringResource(
    when (action) {
        MoreAction.WONT_DO -> if (c.showsCross) R.string.action_reopen else R.string.action_wont_do

        MoreAction.SKIP -> R.string.action_skip

        MoreAction.DETACH -> R.string.action_detach

        MoreAction.UNSCHEDULE -> R.string.action_unschedule

        MoreAction.BACKLOG ->
            if (c.task?.status ==
                TaskStatus.TASK_STATUS_BACKLOG
            ) {
                R.string.action_backlog_out
            } else {
                R.string.action_backlog_in
            }

        MoreAction.TO_NOTE -> R.string.action_to_note

        MoreAction.TO_TASK -> R.string.action_to_task

        MoreAction.PICK_COVER -> if (c.cover == null) R.string.action_set_cover else R.string.action_change_cover

        MoreAction.REMOVE_COVER -> R.string.action_remove_cover

        MoreAction.USE_LIST_COVER -> R.string.action_use_list_cover

        MoreAction.DELETE -> R.string.action_delete
    }
)
