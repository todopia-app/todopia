// Previews of the editor in Default Light and Default Dark (`@PreviewLightDark`): an existing task with a rendered
// description and subtasks, an empty draft, and the date panel. The runner's sink drops every step, so the previews
// only show what the store holds.
package com.todopia.feature.editor

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.State
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.tooling.preview.PreviewLightDark
import com.todopia.appmands.CommandEnvironment
import com.todopia.appmands.MutationSink
import com.todopia.appmands.Runner
import com.todopia.appponents.PlannerSnapshot
import com.todopia.core.Clock
import com.todopia.feature.editor.schedule.SchedulePanelContent
import com.todopia.model.settings.preferences
import com.todopia.model.store.MapPlannerReader
import com.todopia.ui.Sheet
import com.todopia.ui.SheetDetent
import com.todopia.ui.SheetState
import com.todopia.ui.theme.DopeTheme
import com.todopia.ui.theme.ThemeChoice
import java.time.Instant
import java.time.ZoneId
import java.util.Locale
import todopia.sync.v1.List as PbList
import todopia.sync.v1.ListKind
import todopia.sync.v1.ScheduleKind
import todopia.sync.v1.Task
import todopia.sync.v1.TaskStatus

private const val INBOX_ID = "00000000-0000-4000-8000-0000000000aa"
private val NOW: Instant = Instant.parse("2026-11-23T09:00:00Z")
private val ZONE: ZoneId = ZoneId.of("Europe/Berlin")

private fun previewTask(id: String, title: String, over: (Task) -> Task = { it }) =
    over(Task(id = id, list_id = INBOX_ID, title = title, sort_key = id, status = TaskStatus.TASK_STATUS_TODO))

private class PreviewStore {
    val tasks = listOf(
        previewTask("t1", "Plan the quarterly review") {
            it.copy(
                priority = 2,
                schedule_kind = ScheduleKind.SCHEDULE_KIND_ALL_DAY,
                start_date = "2026-11-24",
                end_date = "2026-11-24",
                description_md = "# Agenda\n\n- [x] Collect the numbers\n- [ ] Draft the **summary**\n\n" +
                    "See [the doc](https://example.com)."
            )
        },
        previewTask("c1", "Book a room") { it.copy(parent_task_id = "t1") },
        previewTask("c2", "Send the invite") { it.copy(parent_task_id = "t1", status = TaskStatus.TASK_STATUS_DONE) }
    )
    val reader = MapPlannerReader(
        lists = mapOf(
            INBOX_ID to PbList(id = INBOX_ID, name = "Inbox", sort_key = "a", kind = ListKind.LIST_KIND_INBOX)
        ),
        tasks = tasks.associateBy { it.id }
    )
    val planner: State<PlannerSnapshot> =
        mutableStateOf(PlannerSnapshot(reader, preferences(null, Locale.UK), ZONE, Locale.UK, NOW))
    val runner = Runner(
        sink = MutationSink { },
        reader = { reader },
        rejections = { AutoCloseable { } },
        clock = Clock { NOW },
        environment = { CommandEnvironment(ZONE, Locale.UK, { null }) }
    )
}

private object NoActions : EditorActions {
    override fun close() = Unit

    override fun openTask(taskId: String, occurrenceDate: String?) = Unit
}

@Composable
private fun Stage(target: EditorTarget) {
    val store = remember { PreviewStore() }
    DopeTheme(ThemeChoice()) {
        Box(Modifier.fillMaxSize()) { TaskEditorSheet(store.planner, store.runner, target, NoActions) }
    }
}

@PreviewLightDark
@Composable
private fun ExistingTaskPreview() = Stage(EditorTarget.Existing("t1"))

@PreviewLightDark
@Composable
private fun DraftPreview() = Stage(EditorTarget.Draft())

@PreviewLightDark
@Composable
private fun SubtaskPreview() = Stage(EditorTarget.Existing("c1"))

@PreviewLightDark
@Composable
private fun SchedulePanelPreview() {
    val store = remember { PreviewStore() }
    val controller = remember { EditorController(store.runner, store.planner, EditorTarget.Existing("t1"), NoActions) }
    DopeTheme(ThemeChoice()) {
        Box(Modifier.fillMaxSize()) {
            Sheet(visible = true, onDismiss = {
            }, label = "Schedule", state = remember { SheetState(SheetDetent.Full) }) {
                SchedulePanelContent(controller)
            }
        }
    }
}
