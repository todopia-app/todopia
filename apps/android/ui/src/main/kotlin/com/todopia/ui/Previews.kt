package com.todopia.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.text.input.rememberTextFieldState
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.tooling.preview.PreviewLightDark
import androidx.compose.ui.unit.dp
import com.todopia.ui.icons.DopeIcons
import com.todopia.ui.theme.Dope
import com.todopia.ui.theme.DopeTheme
import com.todopia.ui.theme.ListHue
import com.todopia.ui.theme.Priority
import com.todopia.ui.theme.ThemeChoice

// Every component, in Default Light and Default Dark (`@PreviewLightDark` follows the preview's night mode).

@Composable
private fun Stage(content: @Composable () -> Unit) {
    DopeTheme(ThemeChoice()) {
        Box(Modifier.background(Dope.colors.background).padding(16.dp)) { content() }
    }
}

@PreviewLightDark
@Composable
private fun CheckboxPreview() = Stage {
    Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
        Priority.entries.forEach { Checkbox(checked = false, onCheckedChange = {}, label = "Task", priority = it) }
        Priority.entries.forEach { Checkbox(checked = true, onCheckedChange = {}, label = "Task", priority = it) }
        Checkbox(checked = true, onCheckedChange = {}, label = "Task", mark = CheckMark.Cross)
    }
}

@PreviewLightDark
@Composable
private fun NoteMarkPreview() = Stage { NoteMark() }

@PreviewLightDark
@Composable
private fun ProgressRingPreview() = Stage {
    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        ProgressRing(done = 0, total = 4, label = "0 of 4")
        ProgressRing(done = 1, total = 4, label = "1 of 4")
        ProgressRing(done = 3, total = 4, label = "3 of 4")
        ProgressRing(done = 4, total = 4, label = "4 of 4")
    }
}

@PreviewLightDark
@Composable
private fun ChipPreview() = Stage {
    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        Chip(onClick = {}, leading = { Icon(DopeIcons.Calendar) }) { Text("Today") }
        GhostChip(onClick = {}, leading = { HueDot(Dope.colors.hue(ListHue.Green).ink) }) { Text("Inbox") }
    }
}

@PreviewLightDark
@Composable
private fun IconButtonPreview() = Stage {
    Row {
        IconButton(DopeIcons.Flag, "Priority", onClick = {})
        IconButton(DopeIcons.MoreHorizontal, "More", onClick = {})
        IconButton(DopeIcons.Maximize2, "Expand", onClick = {}, enabled = false)
    }
}

@PreviewLightDark
@Composable
private fun TextFieldPreview() = Stage {
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        DopeTextField(rememberTextFieldState(), label = "Title", placeholder = "Add a task")
        DopeTextField(rememberTextFieldState("Write the report"), label = "Title")
    }
}

@PreviewLightDark
@Composable
private fun MenuPreview() = Stage {
    MenuSurface(Modifier) {
        MenuHeader("Group by")
        MenuItem("List", onClick = {}, hint = "G L")
        MenuItem("Priority", onClick = {}, icon = DopeIcons.Flag)
        MenuDivider()
        MenuItem("Delete", onClick = {}, icon = DopeIcons.Trash2, destructive = true)
    }
}

@PreviewLightDark
@Composable
private fun SnackbarPreview() = Stage { SnackbarCard(SnackbarMessage("Task completed", "Undo"), onAction = {}) }

@PreviewLightDark
@Composable
private fun DividerPreview() = Stage {
    Column(Modifier.fillMaxWidth()) {
        Text("Above")
        Divider(Modifier.padding(vertical = 8.dp))
        Text("Below")
    }
}

@PreviewLightDark
@Composable
private fun SheetPreview() = DopeTheme(ThemeChoice()) {
    Box(Modifier.fillMaxWidth().height(400.dp).background(Dope.colors.background)) {
        Sheet(visible = true, onDismiss = {}, label = "Task") {
            Text("Sheet content", Modifier.padding(16.dp))
        }
    }
}
