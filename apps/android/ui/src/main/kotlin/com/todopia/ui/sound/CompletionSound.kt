package com.todopia.ui.sound

import android.content.Context
import android.media.AudioAttributes
import android.media.AudioFormat
import android.media.AudioManager
import android.media.AudioTrack
import android.media.SoundPool
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import com.todopia.core.Faults
import com.todopia.ui.R
import com.todopia.ui.theme.Voice
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors
import kotlin.math.pow

/** What plays a completion's voice (the app's port; tests fake it). Every call returns at once. */
interface CompletionPlayer {
    /** A completion at [nowMs] (a monotonic clock): [voice] one step higher inside a streak. */
    fun play(voice: Voice, nowMs: Long)

    /** A day's ring closed right after a completion: the fanfare in [voice]. */
    fun dayClosed(voice: Voice)

    /** [voice] at its designed pitch, the streak untouched (the settings' preview). */
    fun preview(voice: Voice)

    /** Readies [voice] before its first completion (the shown theme's): renders it or loads its clips. */
    fun prepare(voice: Voice)

    /** Frees the audio; the player cannot play again. */
    fun release()
}

/**
 * Plays the completion voices (port of web/src/lib/ui/sound.ts): a synthesized voice is rendered by [CompletionSynth]
 * once per pitch step (and its fanfare once) into a static [AudioTrack] on a background thread, the next step rendered
 * ahead after each play; Bells, the recording, plays its clips (`res/raw`, the web's `sounds/`) through a [SoundPool],
 * silent until they are decoded, as on the web. A sound that would start more than [LATE_MS] after its completion is
 * dropped (late is worse than silent).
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
    private val main = Handler(Looper.getMainLooper())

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

    // The recording's clips: created on the executor, their load completions arrive on the main thread.
    private var pool: SoundPool? = null
    private val clipIds = HashMap<Int, Int>()
    private val decoded = ConcurrentHashMap.newKeySet<Int>()

    override fun play(voice: Voice, nowMs: Long) {
        if (!audible()) return
        val step = streak.next(nowMs)
        val asked = SystemClock.uptimeMillis()
        submit {
            if (voice.recorded) {
                playClip(R.raw.sleigh_bells_ching, CompletionStreak.ratio(step).pow(BELLS_LIFT).toFloat())
            } else {
                start(key(voice, step), asked) { render(voice, CompletionStreak.ratio(step)) }
                if (step + 1 < CompletionStreak.RATIOS.size) {
                    ready(key(voice, step + 1)) { render(voice, CompletionStreak.ratio(step + 1)) }
                }
            }
        }
    }

    override fun dayClosed(voice: Voice) {
        if (!audible()) return
        val asked = SystemClock.uptimeMillis()
        if (voice.recorded) {
            // The fanfare follows the completion's own cue, 120 ms later (the web's lead).
            main.postDelayed({ submit { playClip(R.raw.sleigh_bells_jingle, 1f) } }, FANFARE_LEAD_MS)
        } else {
            submit { start(key(voice, FANFARE_STEP), asked) { CompletionSynth.renderFanfare(voice) } }
        }
    }

    override fun preview(voice: Voice) {
        if (!audible()) return
        val asked = SystemClock.uptimeMillis()
        submit {
            if (voice.recorded) {
                playClip(R.raw.sleigh_bells_ching, 1f)
            } else {
                start(key(voice, 0), asked) { render(voice, 1.0) }
            }
        }
    }

    /** The settings' preview of a choice (Off is silent). */
    fun preview(choice: CompletionSoundChoice) {
        choice.chosenVoice()?.let(::preview)
    }

    override fun prepare(voice: Voice) {
        submit {
            if (voice.recorded) {
                clip(R.raw.sleigh_bells_ching)
                clip(R.raw.sleigh_bells_jingle)
            } else {
                ready(key(voice, 0)) { render(voice, 1.0) }
            }
        }
    }

    override fun release() {
        main.removeCallbacksAndMessages(null)
        executor.execute {
            tracks.values.forEach { it.release() }
            tracks.clear()
            pool?.release()
            pool = null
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

    /** The pool's id of a clip, loading it on first use. */
    private fun clip(res: Int): Int {
        val p =
            pool ?: SoundPool.Builder().setMaxStreams(MAX_CLIP_STREAMS).setAudioAttributes(attributes).build().also {
                it.setOnLoadCompleteListener { _, id, status -> if (status == 0) decoded += id }
                pool = it
            }
        return clipIds.getOrPut(res) { p.load(app, res, 1) }
    }

    /** Plays a decoded clip at [rate]; not decoded yet, it stays silent (it is loading). */
    private fun playClip(res: Int, rate: Float) {
        val id = clip(res)
        if (id !in decoded) return
        pool?.play(id, CLIP_VOLUME, CLIP_VOLUME, 1, 0, rate.coerceIn(MIN_RATE, MAX_RATE))
    }

    companion object {
        /** The fault seam's name for a sound that failed. */
        const val AREA = "sound"

        /** A sound later than this after its completion is dropped (the web's `LATE_MS`). */
        private const val LATE_MS = 150L
        private const val FANFARE_LEAD_MS = 120L
        private const val KEY_STRIDE = 16
        private const val FANFARE_STEP = 15
        private const val MAX_TRACKS = 8
        private const val MAX_CLIP_STREAMS = 4

        /** A clip's level next to the synthesized voices: the web's `CLIP_GAIN` 0.85 under its master gain 0.24. */
        private const val CLIP_VOLUME = 0.85f * 0.24f

        /** The streak lifts the bells a fifth of its interval (`r ** 0.35`). */
        private const val BELLS_LIFT = 0.35
        private const val MIN_RATE = 0.5f
        private const val MAX_RATE = 2f
    }
}
