package com.todopia.core

import kotlin.coroutines.cancellation.CancellationException
import kotlin.test.AfterTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertSame
import kotlin.test.assertTrue

class FaultsTest {
    private val reported = mutableListOf<Pair<String, Throwable>>()

    private fun record() = Faults.install { area, e -> reported += area to e }

    @AfterTest
    fun tearDown() = Faults.reset()

    @Test
    fun aFailureIsReportedAndAnsweredByTheFallback() {
        record()
        val boom = IllegalStateException("boom")
        val out = Faults.guard("search.index", { "degraded" }) { throw boom }
        assertEquals("degraded", out)
        assertEquals(listOf("search.index" to boom as Throwable), reported)
    }

    @Test
    fun anErrorThatIsNotTheVmsIsIsolatedToo() {
        record()
        val stripped = NoClassDefFoundError("a.b.C")
        assertEquals(0, Faults.guard("cover.load", { 0 }) { throw stripped })
        assertSame(stripped, reported.single().second)
    }

    @Test
    fun aSuccessReportsNothing() {
        record()
        assertEquals(3, Faults.guard("x", { 0 }) { 3 })
        assertTrue(reported.isEmpty())
    }

    @Test
    fun aCancellationPassesThroughUnreported() {
        record()
        val c = CancellationException("left")
        assertSame(c, assertFailsWith<CancellationException> { Faults.guard("x", { 0 }) { throw c } })
        assertTrue(reported.isEmpty())
    }

    @Test
    fun vmErrorsPassThroughUnreportedForTheCrashJournal() {
        record()
        for (e in listOf<Throwable>(OutOfMemoryError("heap"), StackOverflowError(), InternalError("vm"))) {
            assertSame(e, assertFailsWith<VirtualMachineError> { Faults.guard("x", { 0 }) { throw e } })
            assertSame(e, assertFailsWith<VirtualMachineError> { Faults.isolate("x", e) })
        }
        assertTrue(reported.isEmpty())
    }

    @Test
    fun aReporterThatThrowsDoesNotTurnTheFailureIntoACrash() {
        Faults.install { _, _ -> throw IllegalStateException("disk full") }
        assertEquals("degraded", Faults.guard("x", { "degraded" }) { error("boom") })
    }
}
