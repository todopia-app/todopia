package com.todopia.feature.capture

import android.os.Looper
import com.todopia.core.Faults
import java.util.concurrent.Executor
import kotlin.test.assertEquals
import kotlin.test.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf

@RunWith(RobolectricTestRunner::class)
class CaptureTest : CaptureTestBase() {
    @Test
    fun drainHandsTheQueuedEntriesToTheInstalledSink() {
        val a = entry("a")
        val b = entry("b")
        CaptureQueue.of(app).append(a)
        CaptureQueue.of(app).append(b)
        val received = mutableListOf<CaptureEntry>()
        Capture.install { entries ->
            received += entries
            true
        }

        val result = Capture.drain(app)

        assertEquals(listOf(a, b), received)
        assertEquals(2, result.delivered)
        assertTrue(queued().isEmpty())
    }

    @Test
    fun entriesTheSinkRefusesStayQueued() {
        val a = entry("a")
        CaptureQueue.of(app).append(a)
        Capture.install { false }

        val result = Capture.drain(app)

        assertEquals(DrainResult(delivered = 0, skipped = 0, pending = true), result)
        assertEquals(listOf(a), queued())
    }

    @Test
    fun aSinkThatThrowsIsReportedAndTheEntriesStayForTheNextDrain() {
        val reported = mutableListOf<String>()
        Faults.install { area, _ -> reported += area }
        try {
            val a = entry("a")
            CaptureQueue.of(app).append(a)
            Capture.install { error("the store refused") }

            val result = Capture.drain(app)

            assertEquals(DrainResult(delivered = 0, skipped = 0, pending = true), result)
            assertEquals(listOf(Capture.AREA), reported)
            val received = mutableListOf<CaptureEntry>()
            Capture.install { entries ->
                received += entries
                true
            }
            Capture.drain(app)
            assertEquals(listOf(a), received, "the capture was not lost")
        } finally {
            Faults.reset()
        }
    }

    @Test
    fun withoutASinkNothingIsReadOrRemoved() {
        val a = entry("a")
        CaptureQueue.of(app).append(a)

        val result = Capture.drain(app)

        assertEquals(DrainResult(delivered = 0, skipped = 0, pending = true), result)
        assertEquals(listOf(a), queued())
    }

    @Test
    fun aSaveDrainsOffTheMainThreadAndTheSinkStillRunsOnIt() {
        var sinkThread: Thread? = null
        val received = mutableListOf<CaptureEntry>()
        Capture.install { entries ->
            sinkThread = Thread.currentThread()
            received += entries
            true
        }
        val queuedWork = mutableListOf<Runnable>()
        Capture.executor = Executor { queuedWork += it }
        val a = entry("a")
        CaptureQueue.of(app).append(a)

        Capture.saved(app)
        assertTrue(received.isEmpty(), "the drain is handed to the background executor, not run inside the save")
        assertEquals(1, queuedWork.size)
        val background = Thread { queuedWork.single().run() }
        background.start()
        // The background drain waits for the sink, which runs when the main looper does.
        val deadline = System.currentTimeMillis() + 5_000
        while (background.isAlive && System.currentTimeMillis() < deadline) {
            shadowOf(Looper.getMainLooper()).idle()
            background.join(10)
        }

        assertEquals(listOf(a), received)
        assertEquals(Looper.getMainLooper().thread, sinkThread)
        assertTrue(queued().isEmpty())
    }

    @Test
    fun clearDeletesTheQueueAndALeftoverDrainingFile() {
        CaptureQueue.of(app).append(entry("queued"))
        java.io.File(app.noBackupFilesDir, CaptureQueue.DRAINING_NAME)
            .writeText(CaptureQueue.encode(entry("interrupted")))
        assertEquals(2, queued().size)

        Capture.clear(app)

        assertTrue(queued().isEmpty())
        assertEquals(false, CaptureQueue.of(app).hasPending())
        // Nothing of the old account reaches a sink that comes next.
        val received = mutableListOf<CaptureEntry>()
        Capture.install { entries ->
            received += entries
            true
        }
        Capture.drain(app)
        assertTrue(received.isEmpty())
    }

    @Test
    fun queuedCountsWhatARefusedDrainLeftAndTheNewSaves() {
        assertEquals(0, Capture.queued(app))
        CaptureQueue.of(app).append(entry("a"))
        CaptureQueue.of(app).append(entry("b"))
        Capture.install { false }
        Capture.drain(app) // refused: the batch stays as the `.draining` file
        CaptureQueue.of(app).append(entry("c"))

        assertEquals(3, Capture.queued(app))
        Capture.install { true }
        Capture.drain(app)
        assertEquals(0, Capture.queued(app))
    }

    @Test
    fun aQueueThatCannotBeReadIsReportedAndCountsAsUnknown() {
        val reported = mutableListOf<String>()
        Faults.install { area, _ -> reported += area }
        try {
            // A directory where the queue file should be: reading it throws an IOException.
            java.io.File(app.noBackupFilesDir, CaptureQueue.QUEUE_NAME).mkdirs()

            assertEquals(null, Capture.queued(app))
            assertEquals(listOf(Capture.AREA), reported)
        } finally {
            java.io.File(app.noBackupFilesDir, CaptureQueue.QUEUE_NAME).deleteRecursively()
            Faults.reset()
        }
    }

    @Test
    fun clearWithNothingQueuedIsHarmless() {
        Capture.clear(app)

        assertTrue(queued().isEmpty())
    }

    @Test
    fun aSaveWithoutASinkLeavesTheEntryForTheNextAppStart() {
        val a = entry("a")
        CaptureQueue.of(app).append(a)

        Capture.saved(app)
        shadowOf(Looper.getMainLooper()).idle()

        assertEquals(listOf(a), queued())
    }
}
