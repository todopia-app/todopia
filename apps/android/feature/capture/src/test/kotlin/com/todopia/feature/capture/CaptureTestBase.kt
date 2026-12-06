package com.todopia.feature.capture

import android.app.Application
import java.util.concurrent.Executor
import org.junit.After
import org.junit.Before
import org.robolectric.RuntimeEnvironment

/** The base of the capture tests: a clean queue, no installed sink and no saved palette. */
abstract class CaptureTestBase {
    protected val app: Application get() = RuntimeEnvironment.getApplication()

    @Before
    fun resetCaptureState() {
        Capture.uninstall()
        Capture.executor = Executor { it.run() }
        CapturePalette.clear(app)
        CaptureQueue.of(app).let { queue ->
            // A clean slate: take whatever an earlier test left (the files live in a per-test temp dir, but be explicit).
            queue.drain { true }
        }
    }

    @After
    fun uninstallSink() {
        Capture.uninstall()
        Capture.executor = Executor { it.run() }
    }

    protected fun queued(): List<CaptureEntry> = CaptureQueue.of(app).peek()

    protected fun entry(title: String, millis: Long = 1L, id: String = CaptureIds.uuidv7()) =
        CaptureEntry(id, millis, title)
}
