// The editor's content (port of web TaskEditor.svelte's template): the bar (checkbox | when | flag) over a hairline, the
// parents' breadcrumbs, the title, the occurrence line, the description, the subtasks and the pinned footer (the
// description's formatting bar in its place while the description is edited). The same content in both sizes; the full
// one adds a close button.
package com.todopia.feature.editor

import androidx.compose.foundation.background
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.text.input.KeyboardActionHandler
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.unit.dp
import com.todopia.core.DayStyle
import com.todopia.core.epochDayOfIso
import com.todopia.core.formatDay
import com.todopia.core.localDateOfEpochDay
import com.todopia.feature.editor.cover.CoverStrip
import com.todopia.feature.editor.description.DescriptionSection
import com.todopia.feature.editor.description.FormatBar
import com.todopia.feature.editor.footer.EditorFooter
import com.todopia.feature.editor.schedule.DayNames
import com.todopia.feature.editor.schedule.repeatChipText
import com.todopia.feature.editor.schedule.scheduleText
import com.todopia.feature.editor.subtasks.SubtaskSection
import com.todopia.model.reminders.remindersOf
import com.todopia.model.schedule.today
import com.todopia.ui.COMPLETE_MS
import com.todopia.ui.CheckMark
import com.todopia.ui.Checkbox
import com.todopia.ui.Chip
import com.todopia.ui.Divider
import com.todopia.ui.DopeTextField
import com.todopia.ui.GhostChip
import com.todopia.ui.Icon
import com.todopia.ui.IconButton
import com.todopia.ui.Menu
import com.todopia.ui.MenuItem
import com.todopia.ui.NoteMark
import com.todopia.ui.Text
import com.todopia.ui.icons.DopeIcons
import com.todopia.ui.rememberHaptics
import com.todopia.ui.theme.Dope
import com.todopia.ui.theme.Priority
import kotlinx.coroutines.delay

private val PRIORITY_ORDER = listOf(3, 2, 1, 0)
private const val FOCUS_WAIT_FRAMES = 2

@Composable
internal fun priorityName(p: Int): String = stringResource(
    when (p) {
        3 -> R.string.priority_high
        2 -> R.string.priority_medium
        1 -> R.string.priority_low
        else -> R.string.priority_none
    }
)

internal fun uiPriority(p: Int): Priority = Priority.entries.getOrElse(p) { Priority.None }

@Composable
internal fun ColumnScope.EditorContent(
    c: EditorController,
    full: Boolean,
    onExpand: () -> Unit,
    onCollapse: () -> Unit
) {
    val pad = if (full) 20.dp else 16.dp
    var formatting by remember { mutableStateOf(false) }
    // The stored title shows unless the user is editing it (a remote rename never overwrites typing).
    val stored = c.task?.title
    LaunchedEffect(stored) { if (stored != null) c.followTitle(stored) }
    LaunchedEffect(c.celebrating) {
        if (c.celebrating) {
            delay(COMPLETE_MS + 60L)
            c.celebrating = false
        }
    }
    // The cover the cards show, its own or its list's (list covers spec §4.3), above the bar as on the web; pinned at
    // the sheet's top and drawn under its handle (owner 2026-11-23: the dark band above the photo).
    CoverStrip(c, full)
    Column(
        Modifier.weight(1f).fillMaxWidth().verticalScroll(rememberScrollState()).padding(horizontal = pad),
        verticalArrangement = Arrangement.spacedBy(8.dp)
    ) {
        EditorBar(c, full)
        // Under the bar and in both sizes (owner 2026-11-23: a subtask opened at half height lost its parents).
        Breadcrumbs(c)
        TitleField(c)
        OccurrenceLine(c)
        DescriptionSection(c, onEditing = { formatting = it })
        if (!c.isDraft) SubtaskSection(c)
    }
    // Over the keyboard while the description is edited (the sheet keeps its content above it).
    if (formatting) {
        val focus = LocalFocusManager.current
        FormatBar(c.description, onDone = { focus.clearFocus() })
    } else {
        EditorFooter(c, full, onExpand, onCollapse)
    }
}

@Composable
private fun Breadcrumbs(c: EditorController) {
    val ancestors = c.ancestors
    if (ancestors.isEmpty()) return
    Row(
        Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()),
        verticalAlignment = Alignment.CenterVertically
    ) {
        // Filled chips: each parent reads as something to tap (owner 2026-11-23: ghost text did not).
        ancestors.forEachIndexed { i, a ->
            if (i > 0) Icon(DopeIcons.ChevronRight, tint = Dope.colors.mutedForeground, size = 16.dp)
            Chip({ c.openTask(a.id) }) {
                Text(
                    a.title.ifBlank {
                        stringResource(R.string.subtask_untitled)
                    },
                    style = Dope.type.small,
                    maxLines = 1
                )
            }
        }
    }
}

@Composable
private fun EditorBar(c: EditorController, full: Boolean) {
    val haptics = rememberHaptics()
    val task = c.task
    val name = task?.title.orEmpty().ifBlank { stringResource(R.string.subtask_untitled) }
    val occ = c.occurrence
    Column {
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            if (c.isNote) {
                Box(Modifier.height(44.dp).padding(horizontal = 13.dp), contentAlignment = Alignment.Center) {
                    NoteMark()
                }
                Box(Modifier.weight(1f))
            } else {
                Checkbox(
                    checked = c.isDone,
                    onCheckedChange = {
                        if (!c.isDone) haptics.confirm()
                        c.toggleDone()
                    },
                    label = when {
                        occ != null -> stringResource(R.string.complete_task_on, name, occurrenceText(c, occ))
                        c.isWontDo -> stringResource(R.string.reopen_task, name)
                        c.isDone -> stringResource(R.string.uncomplete_task, name)
                        else -> stringResource(R.string.complete_task, name)
                    },
                    priority = uiPriority(c.priority),
                    mark = if (c.showsCross) CheckMark.Cross else CheckMark.Check,
                    celebrate = c.celebrating,
                    enabled = !c.isDraft
                )
                Box(Modifier.width(1.dp).height(16.dp).background(Dope.colors.border))
                ScheduleChip(c, Modifier.weight(1f))
                PriorityButton(c)
            }
            if (full) IconButton(DopeIcons.X, stringResource(R.string.editor_close), c::requestClose)
        }
        Divider(Modifier.padding(top = 4.dp))
    }
}

@Composable
private fun ScheduleChip(c: EditorController, modifier: Modifier) {
    val snap = c.snapshot
    val names = DayNames(
        stringResource(R.string.schedule_yesterday),
        stringResource(R.string.schedule_today),
        stringResource(R.string.schedule_tomorrow),
        stringResource(R.string.schedule_no_date)
    )
    val schedule = c.schedule
    val text = scheduleText(schedule, snap.zone, today(c.scheduleCtx), snap.prefs.hour12, snap.locale, names)
    val series = c.series
    val repeat = series?.let { repeatChipText(it.rule) }
    val reminders = c.task?.let { remindersOf(it.reminders).size } ?: 0
    val description = buildString {
        append(stringResource(R.string.schedule_chip, text))
        if (repeat != null) append(stringResource(R.string.schedule_chip_repeats, repeat))
        if (reminders >
            0
        ) {
            append(", ").append(pluralStringResource(R.plurals.schedule_chip_reminders, reminders, reminders))
        }
    }
    GhostChip(
        onClick = c::openSchedule,
        modifier.semantics { contentDescription = description },
        selected = c.scheduleOpen,
        leading = { Icon(DopeIcons.Calendar, size = 16.dp) }
    ) {
        Text(text, maxLines = 1)
        if (repeat != null) {
            Text(" · ", maxLines = 1)
            Icon(DopeIcons.Repeat, size = 16.dp)
            Text(repeat, maxLines = 1)
        }
        if (reminders > 0) Icon(DopeIcons.Bell, Modifier.padding(start = 4.dp), size = 16.dp)
    }
}

@Composable
private fun PriorityButton(c: EditorController) {
    var open by remember { mutableStateOf(false) }
    val p = c.priority
    Box {
        IconButton(
            DopeIcons.Flag,
            stringResource(R.string.priority_chip, priorityName(p)),
            { if (c.editOrSayPaused()) open = true },
            tint = Dope.colors.priorityTone(uiPriority(p))
        )
        Menu(open, { open = false }) {
            PRIORITY_ORDER.forEach { option ->
                MenuItem(
                    priorityName(option),
                    {
                        open = false
                        c.setPriority(option)
                    },
                    icon = if (option == p) DopeIcons.Check else null
                )
            }
        }
    }
}

@Composable
private fun occurrenceText(c: EditorController, occurrence: String): String {
    val snap = c.snapshot
    val day = epochDayOfIso(occurrence) ?: return occurrence
    val shown = c.series?.occurrenceDayIn(day, snap.zone) ?: day
    return formatDay(localDateOfEpochDay(shown), DayStyle.CHIP, snap.locale)
}

@Composable
private fun OccurrenceLine(c: EditorController) {
    val occ = c.occurrence ?: return
    Text(stringResource(R.string.occurrence_on, occurrenceText(c, occ)), color = Dope.colors.mutedForeground)
}

@Composable
private fun TitleField(c: EditorController) {
    val focus = remember { FocusRequester() }
    val manager = LocalFocusManager.current
    var focused by remember { mutableStateOf(false) }
    // A draft, and a task without a title, open with the title focused (the keyboard up); a titled task moves no focus,
    // nor does any task while editing is paused (the title then reads only: it selects and copies, nothing is typed).
    LaunchedEffect(c) {
        if (c.canEdit && (c.isDraft || c.task?.title.isNullOrBlank())) {
            // The sheet is still sliding in and the field is not laid out yet: focus it once it is.
            repeat(FOCUS_WAIT_FRAMES) { withFrameNanos { } }
            focus.requestFocus()
        }
    }
    // Enter ends the edit: the title is committed and gives up focus (the field is multi-line only to wrap).
    LaunchedEffect(c) {
        snapshotFlow { c.title.text.contains('\n') }.collect { has ->
            if (has) {
                c.title.edit { replace(0, length, toString().replace(Regex("\\r?\\n|\\r"), " ")) }
                c.commitTitle()
                manager.clearFocus()
            }
        }
    }
    DopeTextField(
        c.title,
        stringResource(R.string.editor_title),
        Modifier
            .fillMaxWidth()
            // A closed task's title keeps the text's ink: the box says done or won't do (owner 2026-11-24: a faded
            // title under a description in full ink read as broken).
            .focusRequester(focus)
            .onFocusChanged {
                // Access ending takes the focus too: the editor's access-end save takes the title then.
                if (focused && !it.isFocused && c.canEdit) c.commitTitle()
                focused = it.isFocused
            },
        placeholder = stringResource(R.string.editor_title_placeholder),
        readOnly = !c.canEdit,
        singleLine = false,
        bare = true,
        textStyle = Dope.type.title,
        keyboardOptions = KeyboardOptions(
            capitalization = KeyboardCapitalization.Sentences,
            imeAction = ImeAction.Done
        ),
        onSubmit = KeyboardActionHandler {
            c.commitTitle()
            manager.clearFocus()
        }
    )
}
