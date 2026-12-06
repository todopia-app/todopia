package com.todopia.app.wiring

import java.time.Instant
import java.time.ZoneId
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue
import todopia.sync.v1.Entitlement
import todopia.sync.v1.Plan
import todopia.sync.v1.Reminder
import todopia.sync.v1.ScheduleKind
import todopia.sync.v1.Task
import todopia.sync.v1.TaskStatus

/** Billing spec §5.4 on the phone: local reminders are not armed while the account cannot edit. */
class AccessGateTest {
    private val now = Instant.parse("2026-12-04T08:00:00Z")
    private val zone = ZoneId.of("UTC")

    private val meeting = Task(
        id = "t1",
        list_id = "inbox",
        title = "Meeting",
        status = TaskStatus.TASK_STATUS_TODO,
        schedule_kind = ScheduleKind.SCHEDULE_KIND_TIMED,
        start_at = Instant.parse("2026-12-04T10:00:00Z"),
        end_at = Instant.parse("2026-12-04T11:00:00Z"),
        tz = "UTC",
        reminders = listOf(Reminder(before_min = 15))
    )

    private fun row(plan: Plan, until: Instant?) =
        Entitlement(id = "u1", user_id = "u1", plan = plan, access_until = until)

    @Test
    fun noFiresWhenExpired() {
        val ended = row(Plan.PLAN_TRIAL, now.minusSeconds(60))
        assertTrue(reminderFires(listOf(meeting), ended, zone, now).isEmpty())
    }

    @Test
    fun firesWhileTheAccountCanEdit() {
        val want = listOf(Instant.parse("2026-12-04T09:45:00Z"))
        for (row in listOf(null, row(Plan.PLAN_TRIAL, now.plusSeconds(3 * 3600)), row(Plan.PLAN_LIFETIME, null))) {
            assertEquals(want, reminderFires(listOf(meeting), row, zone, now).map { it.fireAt }, "$row")
        }
    }

    @Test
    fun accessIsReadAtTheTimeAsked() {
        // Running when asked, none once the end passed: the receiver asks with its own clock.
        val row = row(Plan.PLAN_PRO_MONTHLY, now.plusSeconds(3 * 3600))
        assertEquals(1, reminderFires(listOf(meeting), row, zone, now).size)
        assertTrue(reminderFires(listOf(meeting), row, zone, now.plusSeconds(4 * 3600)).isEmpty())
    }

    @Test
    fun aFireAtOrAfterTheEndOfAccessIsNotArmed() {
        // The trial ends at 09:00, the reminder is due at 09:45: armed now, it would post after the end with the app
        // not running to ask again.
        val ends = row(Plan.PLAN_TRIAL, Instant.parse("2026-12-04T09:00:00Z"))
        assertTrue(reminderFires(listOf(meeting), ends, zone, now).isEmpty())
        val atTheEnd = row(Plan.PLAN_TRIAL, Instant.parse("2026-12-04T09:45:00Z"))
        assertTrue(reminderFires(listOf(meeting), atTheEnd, zone, now).isEmpty())
        val after = row(Plan.PLAN_TRIAL, Instant.parse("2026-12-04T09:45:01Z"))
        assertEquals(1, reminderFires(listOf(meeting), after, zone, now).size)
    }
}
