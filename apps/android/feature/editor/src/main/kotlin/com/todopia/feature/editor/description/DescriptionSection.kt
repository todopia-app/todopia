// The description (port of web TaskEditor.svelte's description handling, spec M2c §6.5): Markdown text in a field that is
// rendered (MarkdownView) while it is not focused and not empty. Saved after a 1 s pause in typing, on blur and when the
// editor closes, as `task.setDescription` of the editor's session (one undo step per session); a draft keeps it until it
// is created. A task item toggled in the rendered view saves at once. While it is edited the field shows the Markdown
// styled as it is typed (`LiveMarkdownField.kt`, a box toggled there saves at once too), the editor shows the formatting
// bar (`FormatBar.kt`) instead of its footer, and Enter in a list item continues the list. A heading of the rendered view
// folds its section (`Folds.kt`): a view of this device ([EditorController.folds]), shown in full while it is edited.
// While editing is paused ([EditorController.canEdit] false) only the rendered view shows, selectable for copying.
package com.todopia.feature.editor.description

import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.unit.dp
import com.todopia.feature.editor.EditorController
import com.todopia.feature.editor.R
import com.todopia.ui.Text
import com.todopia.ui.theme.Dope
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.drop

/** The description's save delay after the last keystroke. */
internal const val SAVE_DELAY_MS = 1000L

/** The description; [onEditing] tells whether its field has the focus (the editor then shows the formatting bar). */
@Composable
internal fun DescriptionSection(c: EditorController, onEditing: (Boolean) -> Unit, modifier: Modifier = Modifier) {
    var editing by remember { mutableStateOf(false) }
    var focused by remember { mutableStateOf(false) }
    val focus = remember { FocusRequester() }
    val md = c.description.text.toString()
    // The task's folded headings on this device (owner 2026-11-24): the rendered view hides their sections.
    val taskId = c.taskId
    var folded by remember(taskId) { mutableStateOf(taskId?.let { c.folds.get(it).toSet() }.orEmpty()) }

    // The remote description shows unless the user is editing it.
    val stored = c.task?.description_md
    LaunchedEffect(stored) { if (stored != null) c.followDescription(stored) }
    // The save after a pause in typing; every keystroke restarts the wait.
    LaunchedEffect(c) {
        snapshotFlow { c.description.text.toString() }.drop(1).collectLatest {
            delay(SAVE_DELAY_MS)
            c.flushDescription()
        }
    }
    LaunchedEffect(editing) { if (editing) focus.requestFocus() }
    // Editing paused: the field goes (the formatting bar with it) and the rendered text reads only.
    val canEdit = c.canEdit
    LaunchedEffect(canEdit) {
        if (!canEdit) {
            editing = false
            if (focused) {
                focused = false
                onEditing(false)
            }
        }
    }

    Column(modifier.fillMaxWidth()) {
        if (!canEdit) {
            // Selectable for copying; a task item's box shows the paused notice. An empty description shows nothing.
            if (md.isNotEmpty()) {
                SelectionContainer(Modifier.fillMaxWidth().padding(vertical = 4.dp)) {
                    MarkdownView(
                        md,
                        onToggleTask = { c.editOrSayPaused() },
                        folded = folded,
                        onToggleFold = taskId?.let { { key -> folded = toggleFold(c, it, md, folded, key) } }
                    )
                }
            }
        } else if (editing || md.isEmpty()) {
            LiveMarkdownField(
                c.description,
                stringResource(R.string.description_label),
                stringResource(R.string.description_placeholder),
                onToggled = c::flushDescription,
                modifier = Modifier
                    .padding(vertical = 4.dp)
                    .focusRequester(focus)
                    .onFocusChanged {
                        if (it.isFocused) editing = true
                        if (focused && !it.isFocused) {
                            // The field leaving because access ended: the editor's access-end save takes the text.
                            if (c.canEdit) c.flushDescription()
                            editing = false
                        }
                        if (focused != it.isFocused) onEditing(it.isFocused)
                        focused = it.isFocused
                    },
                keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences)
            )
        } else {
            Column(
                Modifier
                    .fillMaxWidth()
                    .heightIn(min = 44.dp)
                    .padding(vertical = 4.dp)
                    .clickable(remember { MutableInteractionSource() }, indication = null) { editing = true }
            ) {
                MarkdownView(
                    md,
                    onToggleTask = { line -> toggleTask(md, line)?.let(c::replaceDescription) },
                    folded = folded,
                    onToggleFold = taskId?.let { { key -> folded = toggleFold(c, it, md, folded, key) } }
                )
            }
        }
        if (c.descriptionTooLong) {
            Text(stringResource(R.string.description_too_long), color = Dope.colors.destructive)
        }
    }
}

/** Folds or unfolds the heading [key] of task [id]'s description; returns the new set, stored for this device. */
private fun toggleFold(c: EditorController, id: String, md: String, folded: Set<String>, key: String): Set<String> {
    val next = if (key in folded) folded - key else folded + key
    // Stored in the document's order; folds of headings no longer there are dropped.
    c.folds.set(id, foldKeysOf(parseMarkdown(md)).filter { it != null && it in next }.filterNotNull())
    return next
}
