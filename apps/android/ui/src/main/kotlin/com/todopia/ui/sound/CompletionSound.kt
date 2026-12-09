package com.todopia.ui.sound

import android.content.Context
import android.media.AudioAttributes
import android.media.AudioFormat
import android.media.AudioManager
import android.media.AudioTrack
import android.os.SystemClock
import com.todopia.core.Faults
import com.todopia.ui.theme.Voice
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors

/** What plays a completion's voice (the app's port; tests fake it). Every call returns at once. */
interface CompletionPlayer {
    /** A completion at [nowMs] (a monotonic clock): [voice] one step higher inside a streak. */
    fun play(voice: Voice, nowMs: Long)

    /** A day's ring closed right after a completion: the fanfare in [voice]. */
    fun dayClosed(voice: Voice)

    /** [voice] at its designed pitch, the streak untouched (the settings' preview). */
    fun preview(voice: Voice)

    /** Readies [voice] before its first completion (the shown theme's): renders it ahead of time. */
    fun prepare(voice: Voice)

    /** Frees the audio; the player cannot play again. */
    fun release()
}

/**
 * Plays the completion voices (port of web/src/lib/ui/sound.ts): every voice is rendered by [CompletionSynth] once per
 * pitch step (and its fanfare once) into a static [AudioTrack] on a background thread, the next step rendered ahead
 * after each play. A sound that would start more than [LATE_MS] after its completion is dropped (late is worse than
 * silent).
 *
 * The sounds use the media stream (`USAGE_GAME`): the volume keys pressed in the app set its level, as they set every
 * app's media sound. They stay silent while the phone's ringer is on vibrate or silent (Android's sound-effect rule).
 *
 * A render or an audio call that throws on the sound thread is reported (`Faults`, [AREA]) and the player goes silent
 * for the rest of its life (reliability spec §B): a completion never crashes for its sound. [executor] runs the work
 * (a plain executor, so a fatal error still reaches the thread's uncaught-exception handler); [render] renders a voice
 * at a pitch ratio (tests inject both).
 */
class CompletionSound internal constructor(
    context: Context,
    private val executor: ExecutorService,
    private val render: (Voice, Double) -> ShortArray
) : CompletionPlayer {
    constructor(context: Context) : this(
        context,
        Executors.newSingleThreadExecutor { r -> Thread(r, "completion-sound").apply { isDaemon = true } },
        CompletionSynth::render
    )

    private val app = context.applicationContext
    private val audio = app.getSystemService(AudioManager::class.java)

    /** A task failed: nothing plays any more. */
    @Volatile
    var silenced: Boolean = false
        private set
    private val streak = CompletionStreak()
    private val attributes = AudioAttributes.Builder()
        .setUsage(AudioAttributes.USAGE_GAME)
        .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
        .build()

    // Touched only on the executor's thread: the last tracks played, the least recent released past [MAX_TRACKS].
    private val tracks = object : LinkedHashMap<Int, AudioTrack>(MAX_TRACKS, 0.75f, true) {
        override fun removeEldestEntry(eldest: MutableMap.MutableEntry<Int, AudioTrack>): Boolean {
            if (size <= MAX_TRACKS) return false
            eldest.value.release()
            return true
        }
    }

    override fun play(voice: Voice, nowMs: Long) {
        if (!audible()) return
        val step = streak.next(nowMs)
        val asked = SystemClock.uptimeMillis()
        submit {
            start(key(voice, step), asked) { render(voice, CompletionStreak.ratio(step)) }
            if (step + 1 < CompletionStreak.RATIOS.size) {
                ready(key(voice, step + 1)) { render(voice, CompletionStreak.ratio(step + 1)) }
            }
        }
    }

    override fun dayClosed(voice: Voice) {
        if (!audible()) return
        val asked = SystemClock.uptimeMillis()
        submit { start(key(voice, FANFARE_STEP), asked) { CompletionSynth.renderFanfare(voice) } }
    }

    override fun preview(voice: Voice) {
        if (!audible()) return
        val asked = SystemClock.uptimeMillis()
        submit { start(key(voice, 0), asked) { render(voice, 1.0) } }
    }

    /** The settings' preview of a choice (Off is silent). */
    fun preview(choice: CompletionSoundChoice) {
        choice.chosenVoice()?.let(::preview)
    }

    override fun prepare(voice: Voice) {
        submit { ready(key(voice, 0)) { render(voice, 1.0) } }
    }

    override fun release() {
        executor.execute {
            tracks.values.forEach { it.release() }
            tracks.clear()
        }
        executor.shutdown()
    }

    /** Silent while the ringer is on vibrate or silent, and for good once a task failed. */
    private fun audible(): Boolean = !silenced && audio?.ringerMode == AudioManager.RINGER_MODE_NORMAL

    /** Runs [task] on the sound thread; one that throws silences the player (a fatal error still crashes). */
    private fun submit(task: () -> Unit) {
        if (silenced) return
        executor.execute { if (!silenced) Faults.guard(AREA, { silenced = true }) { task() } }
    }

    private fun key(voice: Voice, step: Int) = voice.ordinal * KEY_STRIDE + step

    /** Plays the track of [key], rendering it first if needed; a render that made it late skips the play. */
    private fun start(key: Int, askedAt: Long, render: () -> ShortArray) {
        val cached = tracks[key]?.takeIf { it.state == AudioTrack.STATE_INITIALIZED }
        val track = cached ?: build(render())?.also { tracks[key] = it } ?: return
        if (cached == null && SystemClock.uptimeMillis() - askedAt > LATE_MS) return
        track.stop()
        track.reloadStaticData()
        track.play()
    }

    /** Renders the track of [key] ahead of its first play. */
    private fun ready(key: Int, render: () -> ShortArray) {
        if (tracks.containsKey(key)) return
        build(render())?.let { tracks[key] = it }
    }

    private fun build(pcm: ShortArray): AudioTrack? {
        if (pcm.isEmpty()) return null
        val track = AudioTrack.Builder()
            .setAudioAttributes(attributes)
            .setAudioFormat(
                AudioFormat.Builder()
                    .setEncoding(AudioFormat.ENCODING_PCM_16BIT)
                    .setSampleRate(CompletionSynth.SAMPLE_RATE)
                    .setChannelMask(AudioFormat.CHANNEL_OUT_MONO)
                    .build()
            ).setBufferSizeInBytes(pcm.size * Short.SIZE_BYTES)
            .setTransferMode(AudioTrack.MODE_STATIC)
            .build()
        if (track.state == AudioTrack.STATE_UNINITIALIZED || track.write(pcm, 0, pcm.size) != pcm.size) {
            track.release()
            return null
        }
        return track
    }

    companion object {
        /** The fault seam's name for a sound that failed. */
        const val AREA = "sound"

        /** A sound later than this after its completion is dropped (the web's `LATE_MS`). */
        private const val LATE_MS = 150L
        private const val KEY_STRIDE = 16
        private const val FANFARE_STEP = 15
        private const val MAX_TRACKS = 8
    }
}
