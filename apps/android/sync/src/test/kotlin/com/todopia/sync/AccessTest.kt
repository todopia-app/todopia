// Port of web/src/lib/sync/access.test.ts (billing spec §5.4 "The access signal", ADR 0064).
package com.todopia.sync

import java.time.Duration
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue
import todopia.sync.v1.Plan

class AccessTest {
    private val day = Duration.ofDays(1)

    @Test
    fun noRowCanEditWithoutBilling() {
        val a = accessOf(null, NOW)
        assertTrue(a.canEdit)
        assertFalse(a.billing)
        assertEquals(Plan.PLAN_UNSPECIFIED, a.plan)
        assertNull(a.accessUntil)
        assertNull(a.trialDaysLeft)
    }

    @Test
    fun trialInTheFutureCanEditWithDaysLeft() {
        val a = accessOf(entitlement(Plan.PLAN_TRIAL, NOW + day.multipliedBy(9) + Duration.ofHours(1)), NOW)
        assertTrue(a.canEdit)
        assertTrue(a.billing)
        assertEquals(10, a.trialDaysLeft) // rounded up
        assertEquals(9, accessOf(entitlement(Plan.PLAN_TRIAL, NOW + day.multipliedBy(9)), NOW).trialDaysLeft)
        assertEquals(1, accessOf(entitlement(Plan.PLAN_TRIAL, NOW.plusMillis(1)), NOW).trialDaysLeft)
    }

    @Test
    fun trialInThePastCannotEdit() {
        val a = accessOf(entitlement(Plan.PLAN_TRIAL, NOW - day), NOW)
        assertFalse(a.canEdit)
        assertTrue(a.billing)
        assertNull(a.trialDaysLeft)
        assertFalse(accessOf(entitlement(Plan.PLAN_TRIAL, NOW), NOW).canEdit) // the end itself is past
    }

    @Test
    fun lifetimeWithNoEndCanEdit() {
        val a = accessOf(entitlement(Plan.PLAN_LIFETIME, null), NOW)
        assertTrue(a.canEdit)
        assertTrue(a.billing)
        assertNull(a.trialDaysLeft)
    }

    // A one-time year pass (pay once, ADR 0088) gates like any plan with an end: editing until its access_until.
    @Test
    fun yearPassGatesOnItsEnd() {
        val running = accessOf(entitlement(Plan.PLAN_YEAR_PASS, NOW + day.multipliedBy(300)), NOW)
        assertTrue(running.canEdit)
        assertTrue(running.billing)
        assertNull(running.trialDaysLeft)
        val ended = accessOf(entitlement(Plan.PLAN_YEAR_PASS, NOW - day), NOW)
        assertFalse(ended.canEdit)
        assertTrue(ended.billing)
    }

    @Test
    fun unlimitedIsNotBilling() {
        val a = accessOf(entitlement(Plan.PLAN_UNLIMITED, null), NOW)
        assertTrue(a.canEdit)
        assertFalse(a.billing)
    }

    @Test
    fun anUnspecifiedPlanCanEditWhateverItsEnd() {
        val a = accessOf(entitlement(Plan.PLAN_UNSPECIFIED, NOW - day), NOW)
        assertTrue(a.canEdit)
        assertFalse(a.billing)
    }

    @Test
    fun aSubscriptionCarriesItsFlagsAndAPastPeriodEndCannotEdit() {
        val row = entitlement(Plan.PLAN_PRO_MONTHLY, NOW + day).copy(renews = true, payment_failed = true)
        val a = accessOf(row, NOW)
        assertEquals(Plan.PLAN_PRO_MONTHLY, a.plan)
        assertEquals(NOW + day, a.accessUntil)
        assertTrue(a.renews)
        assertTrue(a.paymentFailed)
        assertNull(a.trialDaysLeft) // only a trial counts days
        assertTrue(a.canEdit)
        assertTrue(a.billing)
        val lapsed = accessOf(entitlement(Plan.PLAN_PRO_YEARLY, NOW - day), NOW)
        assertFalse(lapsed.canEdit) // a past period end cannot edit
        assertTrue(lapsed.billing)
    }
}
