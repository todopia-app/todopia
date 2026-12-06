package com.todopia.model.backlog

import com.todopia.model.REPEAT_MASK
import com.todopia.model.SCHEDULE_MASK
import com.todopia.model.applying
import com.todopia.model.backlog
import com.todopia.model.done
import com.todopia.model.mutation.paths
import com.todopia.model.note
import com.todopia.model.pbReminders
import com.todopia.model.reader
import com.todopia.model.schedule.Schedule
import com.todopia.model.summary
import com.todopia.model.tk
import com.todopia.model.todo
import com.todopia.model.wontDo
import java.time.Instant
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull
import kotlin.test.assertTrue
import todopia.sync.v1.RepeatMode
import todopia.sync.v1.ScheduleKind
import todopia.sync.v1.TaskStatus

// Port of web/src/lib/model/backlog.test.ts
private val allDay = Schedule.AllDay("2026-11-16", "2026-11-16")
private val timed = Schedule.Timed(
    Instant.ofEpochMilli(1_800_000_000_000),
    Instant.ofEpochMilli(1_800_003_600_000),
    "Europe/Berlin"
)
private val BACKLOG = TaskStatus.TASK_STATUS_BACKLOG
private val TODO = TaskStatus.TASK_STATUS_TODO

class ToBacklogTest {
    private val e = reader(
        todo("p", schedule = allDay),
        todo("a", parent = "p", key = "a", schedule = timed),
        todo("a1", parent = "a", key = "a"),
        done("b", parent = "p", key = "b", schedule = allDay),
        todo("b1", parent = "b", key = "a"),
        backlog("c", parent = "p", key = "c"),
        todo("c1", parent = "c", key = "a"),
        tk("d", parent = "p", key = "d", deleted = true),
        todo("d1", parent = "d", key = "a"),
        todo("other")
    )

    @Test
    fun movesTheTaskAndItsLiveNotDoneNotBacklogDescendantsInParentsFirstClearingSchedulesOnlyWhereSet() {
        val status = listOf("status")
        val cleared = listOf("status") + SCHEDULE_MASK
        assertEquals(
            listOf(
                Triple("p", BACKLOG, cleared),
                Triple("a", BACKLOG, cleared),
                Triple("a1", BACKLOG, status),
                Triple("b1", BACKLOG, status),
                Triple("c1", BACKLOG, status)
            ),
            summary(toBacklog(e, e.tasks.getValue("p")))
        )
    }

    @Test
    fun writesTheClearedSchedule() {
        val m = toBacklog(e, e.tasks.getValue("a"))[0]
        val t = m.task!!
        assertEquals(BACKLOG, t.status)
        assertEquals(ScheduleKind.SCHEDULE_KIND_NONE, t.schedule_kind)
        assertEquals("", t.start_date)
        assertEquals("", t.tz)
        assertNull(t.start_at)
        assertNull(t.end_at)
    }

    @Test
    fun isEmptyForADoneOrTrashedTaskAnAlreadyBacklogTaskGivesOnlyItsDescendants() {
        assertEquals(emptyList(), toBacklog(e, e.tasks.getValue("b")))
        assertEquals(emptyList(), toBacklog(e, e.tasks.getValue("d")))
        assertEquals(listOf(Triple("c1", BACKLOG, listOf("status"))), summary(toBacklog(e, e.tasks.getValue("c"))))
        assertEquals(
            listOf(Triple("other", BACKLOG, listOf("status"))),
            summary(toBacklog(e, e.tasks.getValue("other")))
        )
    }

    @Test
    fun survivesACycleInTheParentLinks() {
        val c = reader(todo("x", parent = "y"), todo("y", parent = "x"))
        assertEquals(listOf("x", "y"), toBacklog(c, c.tasks.getValue("x")).map { it.id })
    }

    @Test
    fun skipsANoteSubtaskItsOwnOpenSubtasksGoIn() {
        val n =
            reader(
                todo("p"),
                note("note", parent = "p", key = "a"),
                todo("u", parent = "note", key = "a"),
                todo("t", parent = "p", key = "b")
            )
        assertEquals(
            listOf(
                Triple("p", BACKLOG, listOf("status")),
                Triple("u", BACKLOG, listOf("status")),
                Triple("t", BACKLOG, listOf("status"))
            ),
            summary(toBacklog(n, n.tasks.getValue("p")))
        )
    }

    @Test
    fun aWontDoTaskGoesNowhereAWontDoChildStaysWontDo() {
        val w =
            reader(wontDo("w"), todo("p"), wontDo("c", parent = "p", key = "a"), todo("c1", parent = "c", key = "a"))
        assertEquals(emptyList(), toBacklog(w, w.tasks.getValue("w")))
        assertEquals(
            listOf(Triple("p", BACKLOG, listOf("status")), Triple("c1", BACKLOG, listOf("status"))),
            summary(toBacklog(w, w.tasks.getValue("p")))
        )
    }
}

class FromBacklogTest {
    private val e = reader(
        backlog("p"),
        backlog("a", parent = "p", key = "a"),
        todo("b", parent = "p", key = "b"),
        backlog("b1", parent = "b", key = "a"),
        done("c", parent = "p", key = "c"),
        tk("d", TaskStatus.TASK_STATUS_BACKLOG, parent = "p", key = "d", deleted = true),
        backlog("d1", parent = "d", key = "a")
    )

    @Test
    fun turnsTheTaskAndItsBacklogDescendantsTodoParentsFirstStatusOnly() {
        assertEquals(
            listOf(
                Triple("p", TODO, listOf("status")),
                Triple("a", TODO, listOf("status")),
                Triple("b1", TODO, listOf("status"))
            ),
            summary(fromBacklog(e, e.tasks.getValue("p")))
        )
    }

    @Test
    fun leavesTheTaskItselfOutWithIncludeSelfFalse() {
        assertEquals(listOf("a", "b1"), fromBacklog(e, e.tasks.getValue("p"), includeSelf = false).map { it.id })
    }

    @Test
    fun isEmptyForATrashedTaskATodoTaskGivesOnlyItsBacklogDescendants() {
        assertEquals(emptyList(), fromBacklog(e, e.tasks.getValue("d")))
        assertEquals(listOf("b1"), fromBacklog(e, e.tasks.getValue("b")).map { it.id })
    }
}

class IntoBacklogTest {
    @Test
    fun isStatusAloneForAnUnscheduledTaskStatusPlusTheClearedScheduleForAScheduledOne() {
        assertEquals(listOf("status"), intoBacklog(done("u")).paths)
        val m = intoBacklog(todo("s", schedule = allDay))
        assertEquals(listOf("status") + SCHEDULE_MASK, m.paths)
        assertEquals(BACKLOG, m.task?.status)
        assertEquals(ScheduleKind.SCHEDULE_KIND_NONE, m.task?.schedule_kind)
        assertEquals("", m.task?.start_date)
        assertEquals(
            listOf(true, true, false),
            listOf(
                todo("a", schedule = allDay).isScheduled,
                todo("b", schedule = timed).isScheduled,
                todo("c").isScheduled
            )
        )
    }

    @Test
    fun clearsTheRepeatWithTheScheduleSoUndoBringsBothBack() {
        val r = tk(
            "r",
            schedule = allDay,
            rrule = "FREQ=DAILY"
        ).copy(exdates = listOf("2026-11-18"), repeat_mode = RepeatMode.REPEAT_MODE_COMPLETION)
        val m = intoBacklog(r)
        assertEquals(listOf("status") + SCHEDULE_MASK + REPEAT_MASK, m.paths)
        val after = r.applying(m)
        assertEquals(BACKLOG, after.status)
        assertEquals(ScheduleKind.SCHEDULE_KIND_NONE, after.schedule_kind)
        assertEquals("", after.rrule)
        assertEquals(emptyList(), after.exdates)
        assertEquals(RepeatMode.REPEAT_MODE_DUE, after.repeat_mode)
        assertEquals(
            listOf(Triple("r", BACKLOG, listOf("status") + SCHEDULE_MASK + REPEAT_MASK)),
            summary(toBacklog(reader(r), r))
        )
    }

    @Test
    fun clearsTheRemindersWithTheScheduleATaskWithoutMasksNone() {
        val t = todo("s", schedule = allDay).copy(reminders = pbReminders("d1m540"))
        val m = intoBacklog(t)
        assertEquals(listOf("status") + SCHEDULE_MASK + "reminders", m.paths)
        assertEquals(emptyList(), t.applying(m).reminders)
        val r = tk("r", schedule = allDay, rrule = "FREQ=DAILY").copy(reminders = pbReminders("d0m540"))
        assertEquals(listOf("status") + SCHEDULE_MASK + REPEAT_MASK + "reminders", intoBacklog(r).paths)
        assertTrue("reminders" !in intoBacklog(todo("s", schedule = timed)).paths)
    }
}

class OpenStatusUnderTest {
    @Test
    fun isBacklogUnderABacklogParentElseTodo() {
        assertEquals(BACKLOG, openStatusUnder(backlog("p")))
        assertEquals(TODO, openStatusUnder(todo("p")))
        assertEquals(TODO, openStatusUnder(done("p")))
        assertEquals(TODO, openStatusUnder(null))
    }
}
