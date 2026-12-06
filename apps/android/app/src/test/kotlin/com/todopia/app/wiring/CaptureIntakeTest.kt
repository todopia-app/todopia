package com.todopia.app.wiring

import android.app.Application
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.todopia.feature.capture.Capture
import com.todopia.feature.capture.CaptureEntry
import java.io.File
import kotlin.test.AfterTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue
import org.junit.runner.RunWith
import org.robolectric.annotation.Config

/**
 * Billing spec §5.4: a lock-screen capture made while the account cannot edit stays in the queue (nothing typed is lost)
 * and becomes an Inbox task once editing resumes. Drives the real queue file through `Capture`.
 */
@RunWith(AndroidJUnit4::class)
@Config(application = Application::class)
class CaptureIntakeTest {
    private val context: Application = ApplicationProvider.getApplicationContext()
    private val created = ArrayList<CaptureEntry>()
    private var canEdit = false
    private val inStore = HashSet<String>()

    private val intake = CaptureIntake(
        ready = { true },
        canEdit = { canEdit },
        has = { it in inStore },
        create = {
            if (it.id in failing) {
                false
            } else {
                created += it
                inStore += it.id
                true
            }
        }
    )

    /** Ids whose create the runner does not run (refused or failed). */
    private val failing = HashSet<String>()

    /** One line of the queue's v1 format (feature/capture AGENTS.md), as the capture window appends it. */
    private fun queue(vararg entries: CaptureEntry) {
        val text = entries.joinToString("") { "v1\t${it.id}\t${it.capturedAtMillis}\t${it.title}\n" }
        File(context.noBackupFilesDir, "capture.queue").appendText(text)
    }

    @AfterTest
    fun tearDown() {
        Capture.uninstall()
        Capture.clear(context)
    }

    @Test
    fun captureKeptWhileExpiredDrainedAfter() {
        val milk = CaptureEntry("01890a5d-ac96-774b-bcce-b302099a8057", 1_000L, "Buy milk")
        val call = CaptureEntry("01890a5d-ac96-774b-bcce-b302099a8058", 2_000L, "Call mum")
        queue(milk, call)
        Capture.install(intake)

        val held = Capture.drain(context)
        assertTrue(held.pending)
        assertEquals(0, held.delivered)
        assertTrue(created.isEmpty())
        assertEquals(2, Capture.queued(context), "both captures are still on the phone")

        canEdit = true
        val drained = Capture.drain(context)
        assertEquals(2, drained.delivered)
        assertFalse(drained.pending)
        assertEquals(listOf(milk, call), created)
        assertEquals(0, Capture.queued(context))
    }

    @Test
    fun aCreateTheRunnerDidNotRunKeepsTheQueueAndTheNextDrainSkipsTheOnesCreated() {
        val milk = CaptureEntry("01890a5d-ac96-774b-bcce-b302099a8057", 1_000L, "Buy milk")
        val call = CaptureEntry("01890a5d-ac96-774b-bcce-b302099a8058", 2_000L, "Call mum")
        queue(milk, call)
        canEdit = true
        failing += call.id
        Capture.install(intake)

        assertTrue(Capture.drain(context).pending)
        assertEquals(listOf(milk), created)
        assertEquals(2, Capture.queued(context), "the queue file stays until every create ran")

        failing.clear()
        assertFalse(Capture.drain(context).pending)
        assertEquals(listOf(milk, call), created)
        assertEquals(0, Capture.queued(context))
    }

    @Test
    fun anEntryAlreadyInTheStoreIsNotCreatedTwice() {
        val milk = CaptureEntry("01890a5d-ac96-774b-bcce-b302099a8057", 1_000L, "Buy milk")
        inStore += milk.id
        canEdit = true
        assertTrue(intake.accept(listOf(milk)))
        assertTrue(created.isEmpty())
    }

    @Test
    fun refusesWhileTheStoreIsNotReady() {
        val notReady = CaptureIntake(
            ready = { false },
            canEdit = { true },
            has = { false },
            create = { created.add(it) }
        )
        assertFalse(notReady.accept(listOf(CaptureEntry("01890a5d-ac96-774b-bcce-b302099a8057", 1L, "x"))))
        assertTrue(created.isEmpty())
    }
}
