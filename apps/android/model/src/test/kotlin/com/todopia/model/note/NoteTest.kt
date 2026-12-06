package com.todopia.model.note

import com.todopia.model.REPEAT_MASK
import com.todopia.model.SCHEDULE_MASK
import com.todopia.model.applying
import com.todopia.model.backlog
import com.todopia.model.done
import com.todopia.model.mutation.paths
import com.todopia.model.mutation.updateTask
import com.todopia.model.pbReminders
import com.todopia.model.reader
import com.todopia.model.schedule.Schedule
import com.todopia.model.summary
import com.todopia.model.tk
import com.todopia.model.todo
import java.time.Instant
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull
import todopia.sync.v1.RepeatMode
import todopia.sync.v1.ScheduleKind
import todopia.sync.v1.TaskStatus

// Port of web/src/lib/model/note.test.ts, plus the per-task steps of web/src/lib/commands/convert-step.ts
class NoteFieldsTest {
    @Test
    fun aTimedRepeatingTaskWithRemindersAPriorityAndAHeaderKeyEveryPathOfTheInvariantEachFieldCleared() {
        val start = Instant.parse("2026-11-20T09:00:00Z")
        val t = tk(
            "a",
            schedule = Schedule.Timed(start, start.plusSeconds(1800), "Europe/Berlin"),
            rrule = "FREQ=DAILY"
        ).copy(
            exdates = listOf("2026-11-21"),
            reminders = pbReminders("b15"),
            priority = 2,
            header_sort_key = "h",
            repeat_mode = RepeatMode.REPEAT_MODE_COMPLETION
        )
        val m = updateTask(t, noteFields(t))
        assertEquals(
            (
                listOf(
                    "status"
                ) + SCHEDULE_MASK + REPEAT_MASK + listOf("reminders", "priority", "header_sort_key")
                ).sorted(),
            m.paths.sorted()
        )
        val after = t.applying(m)
        assertEquals(TaskStatus.TASK_STATUS_NOTE, after.status)
        assertEquals(ScheduleKind.SCHEDULE_KIND_NONE, after.schedule_kind)
        assertEquals("", after.tz)
        assertNull(after.start_at)
        assertEquals("", after.rrule)
        assertEquals(emptyList(), after.exdates)
        assertEquals(emptyList(), after.reminders)
        assertEquals(0, after.priority)
        assertEquals("", after.header_sort_key)
        assertNull(m.task?.completed_at)
    }

    @Test
    fun anAllDayTaskTheSchedulePathsAsSetScheduleClearsThem() {
        val t = todo("a", schedule = Schedule.AllDay("2026-11-20", "2026-11-20"))
        assertEquals(listOf("status") + SCHEDULE_MASK, updateTask(t, noteFields(t)).paths)
    }

    @Test
    fun anUndatedPriority0TaskADoneOneTooStatusOnly() {
        assertEquals(listOf("status"), updateTask(todo("a"), noteFields(todo("a"))).paths)
        assertEquals(listOf("status"), updateTask(done("a"), noteFields(done("a"))).paths)
    }
}

class ConvertTest {
    @Test
    fun toNoteOfABacklogTaskTakesItsBacklogSubtreeOutOfTheBacklog() {
        val e = reader(backlog("p"), backlog("c", parent = "p"), todo("t", parent = "p", key = "b"))
        val ms = convertToNote(e, e.tasks.getValue("p"))
        assertEquals(listOf("p", "c"), ms.map { it.id })
        assertEquals(TaskStatus.TASK_STATUS_NOTE, ms[0].task?.status)
        assertEquals(TaskStatus.TASK_STATUS_TODO, ms[1].task?.status)
    }

    @Test
    fun toNoteOfATodoTaskIsItsFieldsAlone() {
        val e = reader(todo("p"))
        assertEquals(listOf("p"), convertToNote(e, e.tasks.getValue("p")).map { it.id })
    }

    @Test
    fun toTaskMakesATodoReopeningADoneParentChain() {
        val e = reader(done("g"), done("p", parent = "g"), tk("n", TaskStatus.TASK_STATUS_NOTE, parent = "p"))
        assertEquals(
            listOf(
                Triple("n", TaskStatus.TASK_STATUS_TODO, listOf("status")),
                Triple("p", TaskStatus.TASK_STATUS_TODO, listOf("status")),
                Triple("g", TaskStatus.TASK_STATUS_TODO, listOf("status"))
            ),
            summary(convertToTask(e, e.tasks.getValue("n")))
        )
    }

    @Test
    fun toTaskUnderABacklogParentIsBacklog() {
        val e = reader(backlog("p"), tk("n", TaskStatus.TASK_STATUS_NOTE, parent = "p"))
        assertEquals(
            listOf(Triple("n", TaskStatus.TASK_STATUS_BACKLOG, listOf("status"))),
            summary(convertToTask(e, e.tasks.getValue("n")))
        )
    }
}
