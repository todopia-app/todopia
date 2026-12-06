package com.todopia.feature.tasks

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.height
import androidx.compose.runtime.Composable
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.tooling.preview.PreviewLightDark
import androidx.compose.ui.unit.dp
import com.todopia.model.sidebar.GroupBy
import com.todopia.ui.theme.DopeTheme
import com.todopia.ui.theme.ThemeChoice

// The screen over the seeded store in Default Light and Default Dark (`@PreviewLightDark` follows the preview's night mode).

private val PREVIEW_HEIGHT = 760.dp

@Composable
private fun Seeded(state: TasksState) {
    val planner = remember { mutableStateOf(TasksPreviewData.snapshot()) }
    DopeTheme(ThemeChoice()) {
        Box(Modifier.height(PREVIEW_HEIGHT)) { TasksScreen(planner, state, NoTasksActions) }
    }
}

@PreviewLightDark
@Composable
private fun TasksByListPreview() = Seeded(TasksState(hideScheduled = true))

@PreviewLightDark
@Composable
private fun TasksWithScheduledPreview() = Seeded(TasksState(hideScheduled = false))

@PreviewLightDark
@Composable
private fun TasksByPriorityPreview() = Seeded(TasksState(groupBy = GroupBy.PRIORITY))

@PreviewLightDark
@Composable
private fun TasksByTagPreview() = Seeded(TasksState(groupBy = GroupBy.TAG))
