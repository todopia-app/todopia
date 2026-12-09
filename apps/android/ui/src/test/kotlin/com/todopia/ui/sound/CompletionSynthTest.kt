package com.todopia.ui.sound

import com.todopia.ui.theme.Voice
import kotlin.math.abs
import kotlin.test.Test
import kotlin.test.assertContentEquals
import kotlin.test.assertNotEquals
import kotlin.test.assertTrue

class CompletionSynthTest {
    private val synthesized = Voice.entries

    private fun peak(pcm: ShortArray, from: Int = 0, to: Int = pcm.size) = (from until to).maxOf {
        abs(pcm[it].toInt())
    }

    @Test
    fun everySynthesizedVoiceIsAudibleAndWithinFullScale() {
        for (voice in synthesized) {
            val pcm = CompletionSynth.render(voice)
            val peak = peak(pcm)
            assertTrue(peak > 500, "$voice is silent (peak $peak)")
            assertTrue(peak < Short.MAX_VALUE * 0.9, "$voice clips (peak $peak)")
        }
    }

    @Test
    fun aVoiceIsShortAndEndsInSilence() {
        for (voice in synthesized) {
            val pcm = CompletionSynth.render(voice)
            assertTrue(pcm.size < CompletionSynth.SAMPLE_RATE * 3, "$voice lasts ${pcm.size} samples")
            // Trimmed after its last audible sample, never in the middle of a note: no click at the end.
            assertTrue(abs(pcm.last().toInt()) <= 2, "$voice ends at ${pcm.last()}")
        }
    }

    @Test
    fun aRingingVoiceDiesAway() {
        for (voice in listOf(Voice.Glass, Voice.Bowl, Voice.Koto, Voice.Sparkle, Voice.Spoon, Voice.Snowball)) {
            val pcm = CompletionSynth.render(voice)
            val tail = peak(pcm, maxOf(0, pcm.size - 2000))
            assertTrue(tail < peak(pcm) / 10, "$voice: the tail ($tail) is not much quieter than the peak")
        }
    }

    @Test
    fun aRenderIsTheSameEveryTime() {
        for (voice in synthesized) {
            assertContentEquals(
                CompletionSynth.render(voice),
                CompletionSynth.render(voice),
                "$voice"
            )
        }
    }

    @Test
    fun aHigherStepOfTheStreakChangesTheSound() {
        for (voice in synthesized) {
            val base = CompletionSynth.render(voice, 1.0)
            val up = CompletionSynth.render(voice, CompletionStreak.ratio(3))
            assertNotEquals(base.toList(), up.toList(), "$voice")
        }
    }

    @Test
    fun theFanfareFollowsTheCueAndOutlastsIt() {
        val lead = (CompletionSynth.SAMPLE_RATE * 0.1).toInt()
        for (voice in synthesized) {
            val fanfare = CompletionSynth.renderFanfare(voice)
            assertTrue(fanfare.size > CompletionSynth.render(voice).size, "$voice's fanfare is no longer than its cue")
            assertTrue(peak(fanfare, 0, lead) == 0, "$voice's fanfare starts before the completion's cue rang")
            assertTrue(peak(fanfare) < Short.MAX_VALUE * 0.95, "$voice's fanfare clips")
        }
    }

    @Test
    fun snowballFanfareIsACrystalSweepAfterImpact() {
        val fanfare = CompletionSynth.renderFanfare(Voice.Snowball)
        val beforeSweep = (CompletionSynth.SAMPLE_RATE * 0.29).toInt()
        val afterSweep = minOf((CompletionSynth.SAMPLE_RATE * 0.9).toInt(), fanfare.size)
        assertTrue(peak(fanfare, 0, beforeSweep) == 0, "Christmas's crystal sweep starts before the snowball lands")
        assertTrue(peak(fanfare, beforeSweep, afterSweep) > 500, "Christmas's crystal sweep is silent")
    }
}
