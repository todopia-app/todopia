package com.todopia.appponents

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.tooling.preview.PreviewLightDark
import com.todopia.ui.theme.Dope
import com.todopia.ui.theme.DopeTheme
import com.todopia.ui.theme.ListHue
import com.todopia.ui.theme.Priority
import com.todopia.ui.theme.ThemeChoice

// The shared rows in Default Light and Default Dark (`@PreviewLightDark` follows the preview's night mode).

@Composable
private fun Stage(content: @Composable () -> Unit) {
    DopeTheme(ThemeChoice()) {
        Column(Modifier.fillMaxWidth().background(Dope.colors.background)) { content() }
    }
}

@PreviewLightDark
@Composable
private fun ListRowPreview() = Stage {
    ListRow("Inbox", 3, ListHue.Neutral, depth = 1, collapsed = false, onToggle = {}, onAddTask = {}, onMore = {})
    ListRow("Work", 12, ListHue.Blue, depth = 1, collapsed = true, onToggle = {}, onAddTask = {}, onMore = {})
    ListRow("Roadmap", 4, ListHue.Green, depth = 2, collapsed = false, onToggle = {}, onAddTask = {}, onMore = {})
}

@PreviewLightDark
@Composable
private fun TaskRowPreview() = Stage {
    TaskRow("Write the report", onClick = {}, onCheckedChange = {}, priority = Priority.High, onMore = {})
    TaskRow("Plan the week", onClick = {}, onCheckedChange = {}, repeats = true, attachments = true, schedule = "Today")
    TaskRow(
        "Ship the release",
        onClick = {},
        onCheckedChange = {},
        depth = 2,
        expanded = true,
        subtasks = SubtaskProgress(1, 3)
    )
    TaskRow("Pay the invoice", onClick = {}, onCheckedChange = {}, done = true)
    TaskRow("Skip the standup", onClick = {}, onCheckedChange = {}, wontDo = true)
    TaskRow("Ideas for the trip", onClick = {}, onCheckedChange = {}, note = true)
}

@PreviewLightDark
@Composable
private fun TagChipPreview() = Stage {
    TagChip("home", colorKey = "green")
    TagChip("urgent", colorKey = "red")
    TagChip("misc")
}
