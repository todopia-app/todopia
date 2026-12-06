package com.todopia.ui.sound

import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.todopia.core.Faults
import com.todopia.ui.theme.Voice
import java.util.concurrent.AbstractExecutorService
import java.util.concurrent.TimeUnit
import kotlin.test.AfterTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue
import org.junit.runner.RunWith

/** Runs each task on the caller's thread (the test's), so a play's work is done when the call returns. */
private class DirectExecutor : AbstractExecutorService() {
    private var shut = false

    override fun execute(command: Runnable) = command.run()

    override fun shutdown() {
        shut = true
    }

    override fun shutdownNow(): MutableList<Runnable> = mutableListOf<Runnable>().also { shut = true }

    override fun isShutdown() = shut

    override fun isTerminated() = shut

    override fun awaitTermination(timeout: Long, unit: TimeUnit) = true
}

/** Reliability spec §B: a sound that fails goes silent; the completion goes on. */
@RunWith(AndroidJUnit4::class)
class CompletionSoundFailureTest {
    private val reported = mutableListOf<String>()

    @AfterTest
    fun after() = Faults.reset()

    @Test
    fun aRenderThatThrowsIsReportedAndSilencesThePlayer() {
        Faults.install { area, _ -> reported += area }
        var renders = 0
        val sound = CompletionSound(ApplicationProvider.getApplicationContext(), DirectExecutor()) { _, _ ->
            renders++
            throw IllegalStateException("synth")
        }
        assertFalse(sound.silenced)
        sound.play(Voice.Bubble, 0L)
        assertTrue(sound.silenced)
        assertEquals(listOf(CompletionSound.AREA), reported)
        sound.play(Voice.Glass, 1_000L)
        sound.preview(Voice.Bubble)
        sound.prepare(Voice.Drop)
        assertEquals(1, renders, "nothing is rendered once silenced")
        sound.release()
    }
}
