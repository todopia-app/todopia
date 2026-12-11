package com.todopia.feature.tasks

import androidx.compose.runtime.mutableStateOf
import kotlin.test.AfterTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import todopia.sync.v1.RepeatMode
import todopia.sync.v1.ScheduleKind
import todopia.sync.v1.Task
import todopia.sync.v1.TaskStatus

// The checkbox, the swipe and the menu's "Complete" all complete through TasksHost.toggleDone: only a real series plays
// the repeat moment (its box stays unchecked while the series advances); any other task lingers in its row.
class TasksHostTest {
    private val job = Job()
    private val actions = RecordingActions()
    private val host =
        TasksHost(mutableStateOf<TasksActions>(actions), TasksState(), CoroutineScope(Dispatchers.Unconfined + job))

    @AfterTest
    fun cancelTheTimers() = job.cancel()

    private val series = Task(
        id = "s",
        list_id = "l",
        status = TaskStatus.TASK_STATUS_TODO,
        schedule_kind = ScheduleKind.SCHEDULE_KIND_ALL_DAY,
        start_date = "2026-11-16",
        end_date = "2026-11-16",
        rrule = "FREQ=DAILY",
        repeat_mode = RepeatMode.REPEAT_MODE_DUE
    )

    @Test
    fun onlyARealSeriesPlaysTheRepeatMomentARuleThatMakesNoSeriesCompletesAsAPlainTask() {
        host.toggleDone(series)
        assertEquals(setOf("s"), host.celebrating)
        assertTrue(host.lingering.isEmpty())
        // An undated task with a rule is no series: a plain completion, its row lingers.
        host.toggleDone(Task(id = "u", list_id = "l", status = TaskStatus.TASK_STATUS_TODO, rrule = "FREQ=DAILY"))
        assertEquals(setOf("u"), host.lingering)
        assertEquals(setOf("s"), host.celebrating)
        // A closed series keeps its rule: reopening it plays no moment.
        host.toggleDone(series.copy(id = "c", status = TaskStatus.TASK_STATUS_DONE))
        assertFalse("c" in host.celebrating)
        assertEquals(listOf("toggleDone:s", "toggleDone:u", "toggleDone:c"), actions.calls("toggleDone"))
    }
}
