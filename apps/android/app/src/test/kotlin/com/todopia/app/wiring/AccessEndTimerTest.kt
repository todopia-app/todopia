package com.todopia.app.wiring

import com.todopia.sync.Access
import com.todopia.sync.accessOf
import java.time.Instant
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue
import todopia.sync.v1.Entitlement
import todopia.sync.v1.Plan

/** The exact check at the end of access: the shell's copy flips with the runner, not up to a minute later. */
class AccessEndTimerTest {
    private var now = Instant.parse("2026-12-04T08:00:00Z")

    /** Pending blocks by the instant they are due (the injected clock's). */
    private val pending = mutableListOf<Pair<Instant, () -> Unit>>()
    private var ends = 0

    private val timer = AccessEndTimer(
        clock = { now },
        schedule = { ms, block ->
            val entry = now.plusMillis(ms) to block
            pending += entry
            ({ pending.remove(entry) })
        },
        onEnd = { ends++ }
    )

    private fun access(plan: Plan, until: Instant?): Access =
        accessOf(Entitlement(id = "u1", user_id = "u1", plan = plan, access_until = until), now)

    /** Moves the clock to [to] and runs what fell due. */
    private fun advanceTo(to: Instant) {
        now = to
        val due = pending.filter { !it.first.isAfter(to) }
        pending.removeAll(due)
        due.forEach { it.second() }
    }

    @Test
    fun aRunningTrialIsCheckedAtItsEndAndNotBefore() {
        val end = Instant.parse("2026-12-04T09:30:00Z")
        timer.arm(access(Plan.PLAN_TRIAL, end))
        advanceTo(end.minusMillis(1))
        assertEquals(0, ends)
        advanceTo(end.plusMillis(1))
        assertEquals(1, ends)
        // The check it ran reads the access as ended: editing paused, nothing armed.
        val after = access(Plan.PLAN_TRIAL, end)
        assertFalse(after.canEdit)
        timer.arm(after)
        assertNull(timer.armed)
        assertTrue(pending.isEmpty())
    }

    @Test
    fun aNewEndReArmsOnceAndTheOldOneIsDropped() {
        val first = Instant.parse("2026-12-04T09:00:00Z")
        val renewed = Instant.parse("2026-12-05T09:00:00Z")
        timer.arm(access(Plan.PLAN_PRO_MONTHLY, first))
        timer.arm(access(Plan.PLAN_PRO_MONTHLY, first))
        assertEquals(1, pending.size)
        timer.arm(access(Plan.PLAN_PRO_MONTHLY, renewed))
        assertEquals(1, pending.size)
        advanceTo(first.plusSeconds(1))
        assertEquals(0, ends)
        advanceTo(renewed.plusSeconds(1))
        assertEquals(1, ends)
    }

    @Test
    fun nothingIsArmedWithoutAnEndOrOnceStopped() {
        timer.arm(access(Plan.PLAN_LIFETIME, null))
        timer.arm(accessOf(null, now))
        assertTrue(pending.isEmpty())
        timer.arm(access(Plan.PLAN_TRIAL, now.plusSeconds(60)))
        timer.stop()
        assertTrue(pending.isEmpty())
        advanceTo(now.plusSeconds(120))
        assertEquals(0, ends)
    }
}
