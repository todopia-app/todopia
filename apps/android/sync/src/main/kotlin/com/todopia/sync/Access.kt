// Port of web/src/lib/sync/access.ts: the access signal of billing spec §5.4 (ADR 0064).
package com.todopia.sync

import java.time.Instant
import todopia.sync.v1.Entitlement
import todopia.sync.v1.Plan

private const val DAY_MS = 86_400_000L

/**
 * What the account may do, read from its entitlement row. The server is the guard: a missing row, an unspecified
 * plan or no end reads as [canEdit], so a client bug or a pre-billing cache never locks anyone out on its own.
 */
data class Access(
    val plan: Plan,
    /** The end of access; null is no end (Lifetime, Unlimited) or no row. */
    val accessUntil: Instant?,
    val renews: Boolean,
    val paymentFailed: Boolean,
    val canEdit: Boolean,
    /** Whole days left of a running trial, rounded up; null for any other plan or an ended trial. */
    val trialDaysLeft: Int?,
    /** The account is under billing: a row whose plan is neither unspecified nor Unlimited (billing off). */
    val billing: Boolean
)

/** The access [row] gives at [now]; [row] null is an account without one (billing never reached it). */
fun accessOf(row: Entitlement?, now: Instant): Access {
    val plan = row?.plan ?: Plan.PLAN_UNSPECIFIED
    val until = row?.access_until
    val running = until != null && now.isBefore(until)
    val trialDaysLeft =
        if (plan == Plan.PLAN_TRIAL && until != null && now.isBefore(until)) {
            val ms = until.toEpochMilli() - now.toEpochMilli()
            ((ms + DAY_MS - 1) / DAY_MS).toInt()
        } else {
            null
        }
    return Access(
        plan = plan,
        accessUntil = until,
        renews = row?.renews ?: false,
        paymentFailed = row?.payment_failed ?: false,
        canEdit = row == null || plan == Plan.PLAN_UNSPECIFIED || until == null || running,
        trialDaysLeft = trialDaysLeft,
        billing = row != null && plan != Plan.PLAN_UNSPECIFIED && plan != Plan.PLAN_UNLIMITED
    )
}
