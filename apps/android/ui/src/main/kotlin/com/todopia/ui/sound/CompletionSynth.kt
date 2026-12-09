package com.todopia.ui.sound

import com.todopia.ui.theme.ThemeId
import com.todopia.ui.theme.Voice
import com.todopia.ui.theme.voice
import java.util.Random
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.ceil
import kotlin.math.cos
import kotlin.math.pow
import kotlin.math.roundToInt
import kotlin.math.sin
import kotlin.math.sqrt

/** The completion sound the user chose (`user_settings.completion_sound`); the default reads as Bubble. */
enum class CompletionSoundChoice { Bubble, Glass, Off }

/**
 * The voice a completion plays (the web's `cueSound`, `app/Shell.svelte`): nothing when the user chose Off, else the
 * shown theme's own voice, else the user's Bubble or Glass.
 */
fun completionVoice(choice: CompletionSoundChoice, theme: ThemeId): Voice? = when (choice) {
    CompletionSoundChoice.Off -> null
    CompletionSoundChoice.Bubble -> theme.voice ?: Voice.Bubble
    CompletionSoundChoice.Glass -> theme.voice ?: Voice.Glass
}

/** The voice of a sound the user picks in Settings (its preview: never a theme's), or null for Off. */
fun CompletionSoundChoice.chosenVoice(): Voice? = when (this) {
    CompletionSoundChoice.Bubble -> Voice.Bubble
    CompletionSoundChoice.Glass -> Voice.Glass
    CompletionSoundChoice.Off -> null
}

/**
 * The web's synthesized completion voices (web/src/lib/ui/sound.ts: `tone`, `theremin`, `noiseBurst`, `clink`, `blip`,
 * `pluck`, `hall` and the `SOUNDS` entries; the day-closed fanfare `playDayClosed`) rendered offline into 16-bit mono
 * PCM at the web's master gain 0.24, as Web Audio would: sines, triangles and band-limited squares with exponential
 * glides, linear attacks and exponential decays, white noise through the spec's biquad band-pass (static or
 * exponentially swept) and low-pass, Karplus-Strong plucks and a convolution hall normalised as Chromium's
 * `ConvolverNode` does. Noise is seeded, so a render is deterministic. A pitch ratio lifts a sound a step (the streak);
 * durations stay. Pure: no Android classes.
 */
object CompletionSynth {
    const val SAMPLE_RATE = 44_100

    /** The web's master gain (the design playground's volume 0.6 x 0.4). */
    private const val MASTER_GAIN = 0.24

    /** The fanfare starts this late (s), after the completion's own cue. */
    private const val FANFARE_LEAD = 0.12
    private val FANFARE = doubleArrayOf(1.0, 1.26, 1.5, 2.0)

    /** Ghost's fanfare climbs a minor arpeggio (A C E A). */
    private val FANFARE_MINOR = doubleArrayOf(1.0, 1.19, 1.5, 2.0)

    /** Christmas's day-closed fanfare: seven ascending crystal pings in the hall after the final snowball lands. */
    private const val SNOWBALL_FANFARE_LEAD = 0.3
    private val SNOWBALL_FANFARE = doubleArrayOf(783.99, 987.77, 1174.66, 1567.98, 1975.53, 2349.32, 3135.96)

    /** [voice] at pitch [ratio] (1 = as designed), trimmed after its last audible sample. */
    fun render(voice: Voice, ratio: Double = 1.0): ShortArray {
        val g = Graph(seconds(voice) + TAIL_S)
        play(g, voice, ratio, 0.0)
        return g.finish()
    }

    /** The day-closed fanfare in [voice]: the voice at a rising arpeggio (Ghost: minor; Snowball: a crystal sweep). */
    fun renderFanfare(voice: Voice): ShortArray {
        if (voice == Voice.Snowball) {
            val g = Graph(SNOWBALL_FANFARE_LEAD + (SNOWBALL_FANFARE.size - 1) * 0.048 + 0.78 + HALL_S + TAIL_S)
            SNOWBALL_FANFARE.forEachIndexed { i, f ->
                val last = i == SNOWBALL_FANFARE.lastIndex
                g.tone(
                    f,
                    SNOWBALL_FANFARE_LEAD + i * 0.048,
                    if (last) 0.78 else 0.36,
                    gain = 0.22 + if (last) 0.08 else i * 0.012,
                    attack = 0.0015,
                    wet = true
                )
            }
            g.noiseBurst(SNOWBALL_FANFARE_LEAD + 0.24, 0.32, 6200.0, 1.4, 0.14, swell = 0.04, freqEnd = 3400.0)
            return g.finish()
        }
        val gap = fanfareGap(voice)
        val ratios = if (voice == Voice.Ghost) FANFARE_MINOR else FANFARE
        val g = Graph(FANFARE_LEAD + gap * (ratios.size - 1) + seconds(voice) + TAIL_S)
        ratios.forEachIndexed { i, r -> play(g, voice, r, FANFARE_LEAD + i * gap) }
        return g.finish()
    }

    /** The web's `FANFARE_GAP` (s). */
    private fun fanfareGap(voice: Voice): Double = when (voice) {
        Voice.Bubble -> 0.085
        Voice.Glass -> 0.07
        Voice.Ghost -> 0.2
        Voice.Drop, Voice.Sparkle, Voice.Stutter -> 0.1
        Voice.Breeze -> 0.14
        Voice.Bowl -> 0.18
        Voice.Hum -> 0.16
        Voice.Snowball -> 0.0
        Voice.Compass, Voice.Spoon, Voice.Oil, Voice.Meteor, Voice.Koto -> 0.12
    }

    /** How long a voice's cue rings (s), its last tone's end with its stop margin; the hall's tail for wet voices. */
    private fun seconds(voice: Voice): Double = when (voice) {
        Voice.Bubble -> 0.19
        Voice.Glass -> 1.12
        Voice.Snowball -> 0.52 + HALL_S
        Voice.Ghost -> 0.64
        Voice.Hum -> 0.58
        Voice.Drop -> 0.11
        Voice.Breeze -> 0.7
        Voice.Bowl -> 1.22
        Voice.Compass -> 0.68
        Voice.Spoon -> 0.53
        Voice.Oil -> 0.16
        Voice.Meteor -> 0.3
        Voice.Stutter -> 0.28
        Voice.Koto -> 0.2 + 1.1 + HALL_S
        Voice.Sparkle -> 0.53
    }

    /** Each sound at pitch ratio [r], starting at [t] (s): the web's `SOUNDS`. */
    @Suppress("CyclomaticComplexMethod")
    private fun play(g: Graph, voice: Voice, r: Double, t: Double) {
        when (voice) {
            Voice.Bubble -> {
                g.tone(480 * r, t, 0.08, gain = 0.5, glideTo = 950 * r)
                g.tone(720 * r, t + 0.065, 0.1, gain = 0.4, glideTo = 1400 * r)
            }

            Voice.Glass -> {
                g.tone(2093 * r, t, 1.1, gain = 0.2)
                g.tone(3136 * r, t + 0.015, 0.8, gain = 0.08)
                g.tone(5274 * r, t, 0.25, gain = 0.025)
            }

            Voice.Ghost -> g.theremin(440 * r, t, 0.62, 0.13)

            Voice.Hum -> {
                g.tone(523 * r, t, 0.55, gain = 0.23, attack = 0.1)
                g.tone(784 * r, t + 0.02, 0.5, gain = 0.11, attack = 0.1)
                g.tone(2093 * r, t + 0.12, 0.3, gain = 0.045, attack = 0.02)
            }

            Voice.Drop -> {
                g.noiseBurst(t, 0.012, 1800 * r, 0.8, 0.65)
                g.tone(260 * r, t + 0.004, 0.09, gain = 1.4, attack = 0.002, glideTo = 720 * r, glideAt = 0.45)
                g.tone(110.0, t, 0.05, gain = 0.9, attack = 0.001, glideTo = 66.0, glideAt = 0.6)
            }

            Voice.Breeze -> {
                g.noiseBurst(t, 0.25, 2400 * r, 0.5, 0.5, swell = 0.08)
                g.tone(3136 * r, t + 0.08, 0.6, gain = 0.21, attack = 0.004)
                g.tone(4699 * r, t + 0.12, 0.4, gain = 0.09, attack = 0.004)
            }

            Voice.Bowl -> {
                g.tone(523 * r, t, 1.2, gain = 0.18, attack = 0.02)
                g.tone(526.5 * r, t, 1.2, gain = 0.144, attack = 0.02)
                g.tone(1417 * r, t, 0.6, gain = 0.036, attack = 0.02)
                g.noiseBurst(t, 0.01, 1500.0, 1.0, 0.06)
            }

            Voice.Compass -> {
                COMPASS_TICKS.forEachIndexed { i, dt -> g.noiseBurst(t + dt, 0.008, 3200 * r, 3.0, 0.54 - i * 0.054) }
                g.tone(2093 * r, t + 0.16, 0.5, gain = 0.25, attack = 0.002)
            }

            Voice.Spoon -> {
                g.clink(2650 * r, t, 0.27)
                g.clink(2650 * r, t + 0.11, 0.18)
            }

            Voice.Oil -> {
                g.tone(180 * r, t, 0.14, gain = 1.41, attack = 0.004, glideTo = 380 * r, glideAt = 0.5)
                g.tone(360 * r, t + 0.02, 0.08, gain = 0.26, attack = 0.003, glideTo = 700 * r)
            }

            Voice.Meteor -> {
                g.tone(3200 * r, t, 0.3, gain = 0.29, attack = 0.005, glideTo = 1400 * r, glideAt = 0.9)
                g.tone(4800 * r, t, 0.2, gain = 0.12, attack = 0.005, glideTo = 2100 * r, glideAt = 0.9)
                g.noiseBurst(t, 0.25, 7000.0, 0.6, 0.12, swell = 0.01)
            }

            Voice.Stutter -> STUTTER.forEachIndexed { i, f -> g.blip(f * r, t + i * 0.08, 0.19 - i * 0.024) }

            Voice.Koto -> {
                g.pluck(880 * r, t, 0.64)
                g.pluck(988 * r, t + 0.09, 0.575)
                g.pluck(1319 * r, t + 0.2, 0.51)
            }

            Voice.Sparkle -> SPARKLE.forEachIndexed { i, (dt, f) ->
                g.tone(f * r, t + dt, 0.35, gain = 0.195 - i * 0.021, attack = 0.002)
            }

            Voice.Snowball -> {
                g.noiseBurst(t, 0.135, 1746.0, 1.3, 0.34, swell = 0.026, freqEnd = 661.0)
                g.noiseBurst(t, 0.032, 920.0, 0.9, 0.14, swell = 0.006, freqEnd = 480.0)
                val hit = t + SNOWBALL_HIT
                g.tone(210.0, hit, 0.055, gain = 0.58, attack = 0.0015, glideTo = 82.0, glideAt = 0.7, triangle = true)
                g.tone(166.0, hit, 0.082, gain = 0.68, attack = 0.003, glideTo = 54.0, glideAt = 0.78)
                for (i in SNOWBALL_GRAINS.indices step 6) {
                    g.noiseBurst(
                        hit + SNOWBALL_GRAINS[i],
                        SNOWBALL_GRAINS[i + 5],
                        SNOWBALL_GRAINS[i + 1],
                        SNOWBALL_GRAINS[i + 3],
                        SNOWBALL_GRAINS[i + 4],
                        freqEnd = SNOWBALL_GRAINS[i + 2]
                    )
                }
                g.noiseBurst(hit + 0.008, 0.128, 2006.0, 0.75, 0.34, swell = 0.014, freqEnd = 760.0)
                val lift = r.pow(0.6)
                for (i in SNOWBALL_SPARKLES.indices step 3) {
                    g.tone(
                        SNOWBALL_SPARKLES[i + 1] * lift,
                        hit + SNOWBALL_SPARKLES[i],
                        0.22,
                        gain = SNOWBALL_SPARKLES[i + 2],
                        attack = 0.0015,
                        wet = true
                    )
                }
            }
        }
    }

    private val COMPASS_TICKS = doubleArrayOf(0.0, 0.025, 0.055, 0.09, 0.13)
    private val STUTTER = doubleArrayOf(1568.0, 2349.0, 1175.0, 1760.0)

    /** Sparkle's five tiny bells: each its delay (s) and pitch (Hz). */
    private val SPARKLE = listOf(0.0 to 2794.0, 0.035 to 3520.0, 0.07 to 3136.0, 0.11 to 4186.0, 0.16 to 3729.0)

    /** Snowball's impact delay (s), six crunch grains (dt, f0, f1, q, gain, dur) and three frost sparkles (dt, f, gain). */
    private const val SNOWBALL_HIT = 0.185
    private val SNOWBALL_GRAINS = doubleArrayOf(
        0.0, 2832.0, 1770.0, 2.1, 0.42, 0.017,
        0.006, 4602.0, 3068.0, 2.5, 0.36, 0.015,
        0.014, 3658.0, 2242.0, 2.0, 0.34, 0.02,
        0.023, 5782.0, 3658.0, 2.7, 0.3, 0.016,
        0.033, 3186.0, 1652.0, 1.8, 0.24, 0.024,
        0.045, 4956.0, 2596.0, 2.2, 0.16, 0.022
    )
    private val SNOWBALL_SPARKLES = doubleArrayOf(0.015, 2637.0, 0.22, 0.052, 3136.0, 0.17, 0.095, 3951.0, 0.13)

    /** Room after the last event for filter tails before the trim (s). */
    private const val TAIL_S = 0.06

    /** The hall's impulse (s). */
    private const val HALL_S = 1.2

    /** The hall's level (the web's `wet` gain). */
    private const val HALL_WET = 0.28

    /** Chromium's convolver calibration (-58 dB) and the power floor it guards against. */
    private const val GAIN_CALIBRATION = 0.0012589254
    private const val MIN_POWER = 0.000125

    private const val FLOOR = 0.0001
    private const val TWO_PI = 2.0 * PI

    /** One render: the mix, the hall's send and the seeded noise. */
    private class Graph(seconds: Double) {
        val sr = SAMPLE_RATE
        val out = DoubleArray(ceil(seconds * SAMPLE_RATE).toInt())
        private var send: DoubleArray? = null
        private val random = Random(SEED)

        private fun noise() = random.nextDouble() * 2 - 1

        fun tone(
            freq: Double,
            t0: Double,
            dur: Double,
            gain: Double = 0.5,
            attack: Double = 0.004,
            glideTo: Double? = null,
            glideAt: Double = 0.8,
            triangle: Boolean = false,
            wet: Boolean = false
        ) {
            val first = ceil(t0 * sr).toInt()
            val last = minOf(out.size, ((t0 + dur) * sr).toInt() + 1)
            val glideSpan = dur * glideAt
            val hall = if (wet) send ?: DoubleArray(out.size).also { send = it } else null
            var phase = 0.0
            for (i in first until last) {
                val t = i.toDouble() / sr - t0
                val f = when {
                    glideTo == null -> freq
                    t >= glideSpan -> glideTo
                    else -> freq * (glideTo / freq).pow(t / glideSpan)
                }
                phase += TWO_PI * f / sr
                val env = if (t <
                    attack
                ) {
                    gain * t / attack
                } else {
                    gain * (FLOOR / gain).pow((t - attack) / (dur - attack))
                }
                val wave = if (triangle) triangleWave(phase, f) else sin(phase)
                val sample = env * wave
                out[i] += sample
                if (hall != null) hall[i] += sample
            }
        }

        /** A band-limited triangle (Web Audio's is a Fourier series): alternating odd harmonics below Nyquist. */
        private fun triangleWave(phase: Double, f: Double): Double {
            var sum = 0.0
            var k = 1
            var sign = 1.0
            while (k * f < sr / 2) {
                sum += sign * sin(k * phase) / (k * k)
                k += 2
                sign = -sign
            }
            return sum * 8 / (PI * PI)
        }

        /** A band-limited square (Web Audio's is a Fourier series): its odd harmonics below Nyquist. */
        private fun square(phase: Double, f: Double): Double {
            var sum = 0.0
            var k = 1
            while (k * f < sr / 2) {
                sum += sin(k * phase) / k
                k += 2
            }
            return sum * 4 / PI
        }

        /** The web's `theremin`: a sine swooping up to [freq] and settling, a soft octave, a wide slow vibrato. */
        fun theremin(freq: Double, t0: Double, dur: Double, gain: Double) {
            val first = ceil(t0 * sr).toInt()
            val last = minOf(out.size, ((t0 + dur) * sr).toInt() + 1)
            val depth = freq * 0.022
            var po = 0.0
            var pover = 0.0
            for (i in first until last) {
                val t = i.toDouble() / sr - t0
                val vib = depth * sin(TWO_PI * 5.2 * t)
                po += TWO_PI * (swoop(freq, 0.74, 1.06, 1.0, t, dur) + vib) / sr
                pover += TWO_PI * (swoop(freq, 1.48, 2.12, 2.0, t, dur) + vib) / sr
                val env = when {
                    t < 0.07 -> gain * t / 0.07
                    t < dur * 0.6 -> gain
                    else -> gain * (FLOOR / gain).pow((t - dur * 0.6) / (dur * 0.4))
                }
                out[i] += env * (sin(po) + 0.18 * sin(pover))
            }
        }

        /** From `a` x freq to `b` x freq at 42 % of [dur], then to `c` x freq at 70 % (exponential ramps). */
        private fun swoop(freq: Double, a: Double, b: Double, c: Double, t: Double, dur: Double): Double = when {
            t < dur * 0.42 -> freq * a * (b / a).pow(t / (dur * 0.42))
            t < dur * 0.7 -> freq * b * (c / b).pow((t - dur * 0.42) / (dur * 0.28))
            else -> freq * c
        }

        /** The web's `noiseBurst`: white noise through a band-pass (Q linear, 0 dB peak, optionally sweeping to [freqEnd]); a [swell] rises first. */
        fun noiseBurst(
            t0: Double,
            dur: Double,
            freq: Double,
            q: Double,
            gain: Double,
            swell: Double = 0.0,
            freqEnd: Double? = null
        ) {
            val n = ceil(sr * dur).toInt()
            val rise = swell * sr
            val w0 = TWO_PI * freq / sr
            val alpha = sin(w0) / (2 * q)
            val filter = Biquad(alpha, 0.0, -alpha, 1 + alpha, -2 * cos(w0), 1 - alpha)
            val first = (t0 * sr).roundToInt()
            val total = n + (sr * TAIL_S).toInt()
            for (i in 0 until total) {
                if (freqEnd != null && i > 0 && i <= n) {
                    val f = freq * (freqEnd / freq).pow(i.toDouble() / n)
                    val wi = TWO_PI * f / sr
                    val ai = sin(wi) / (2 * q)
                    filter.set(ai, 0.0, -ai, 1 + ai, -2 * cos(wi), 1 - ai)
                }
                val x = if (i < n) {
                    val env = if (swell >
                        0
                    ) {
                        minOf(1.0, i / rise) * (1.0 - i.toDouble() / n)
                    } else {
                        (1.0 - i.toDouble() / n).pow(3)
                    }
                    noise() * env
                } else {
                    0.0
                }
                val y = filter.next(x)
                if (first + i < out.size) out[first + i] += y * gain
            }
        }

        /** The web's `clink`: a bright tone, two inharmonic partials and a tiny tick of contact. */
        fun clink(f: Double, t: Double, gain: Double) {
            tone(f, t, 0.4, gain = gain, attack = 0.001)
            tone(f * 2.32, t, 0.18, gain = gain * 0.45, attack = 0.001)
            tone(f * 4.1, t, 0.06, gain = gain * 0.25, attack = 0.001)
            noiseBurst(t, 0.005, 6000.0, 1.0, gain * 0.6)
        }

        /** The web's `blip`: a square under a 3.5 kHz low-pass (Q 1 dB), on for 25 ms. */
        fun blip(f: Double, t0: Double, gain: Double) {
            val w0 = TWO_PI * 3500 / sr
            val alpha = sin(w0) / (2 * 10.0.pow(1.0 / 20))
            val c = cos(w0)
            val filter = Biquad((1 - c) / 2, 1 - c, (1 - c) / 2, 1 + alpha, -2 * c, 1 - alpha)
            val first = ceil(t0 * sr).toInt()
            val n = (0.035 * sr).toInt() + (sr * TAIL_S).toInt()
            var phase = 0.0
            for (k in 0 until n) {
                val t = k.toDouble() / sr
                val env = when {
                    t < 0.002 -> gain * t / 0.002
                    t < 0.022 -> gain
                    t < 0.025 -> gain * (0.025 - t) / 0.003
                    else -> 0.0
                }
                phase += TWO_PI * f / sr
                val x = if (t < 0.035) env * square(phase, f) else 0.0
                val i = first + k
                if (i < out.size) out[i] += filter.next(x)
            }
        }

        /** The web's `pluck` (Karplus-Strong, 1.1 s): dry, and into the hall's send. */
        fun pluck(f: Double, t0: Double, gain: Double) {
            val n = (sr * 1.1).toInt()
            val p = (sr / f).roundToInt()
            val line = DoubleArray(p)
            var lp = 0.0
            for (i in 0 until p) {
                lp += 0.8 * (noise() - lp)
                line[i] = lp
            }
            val hall = send ?: DoubleArray(out.size).also { send = it }
            val first = (t0 * sr).roundToInt()
            for (i in 0 until n) {
                val j = i % p
                val d = line[j]
                line[j] = 0.4975 * (line[j] + line[(j + 1) % p])
                val at = first + i
                if (at < out.size) {
                    out[at] += d * gain
                    hall[at] += d * gain
                }
            }
        }

        /** Mixes the hall in, applies the master gain and trims the silence after the last audible sample. */
        fun finish(): ShortArray {
            send?.let { addHall(it) }
            var end = out.size
            while (end > 0 && abs(out[end - 1] * MASTER_GAIN) < SILENT) end--
            return ShortArray(end) { i ->
                (out[i] * MASTER_GAIN).coerceIn(-1.0, 1.0).times(Short.MAX_VALUE).toInt().toShort()
            }
        }

        /** The web's `hall`: darkened noise decaying over 1.2 s, convolved (FFT) and normalised as Chromium does. */
        private fun addHall(input: DoubleArray) {
            val n = (sr * HALL_S).toInt()
            val ir = DoubleArray(n)
            var lp = 0.0
            var power = 0.0
            for (i in 0 until n) {
                lp += 0.35 * (noise() - lp)
                ir[i] = lp * (1.0 - i.toDouble() / n).pow(3)
                power += ir[i] * ir[i]
            }
            val rms = sqrt(power / n).coerceAtLeast(MIN_POWER)
            val wet = convolve(input, ir)
            val scale = GAIN_CALIBRATION / rms * HALL_WET
            for (i in out.indices) out[i] += wet[i] * scale
        }

        /** [a] convolved with [b], the first `out.size` samples. */
        private fun convolve(a: DoubleArray, b: DoubleArray): FloatArray {
            var size = 1
            while (size < a.size + b.size) size = size shl 1
            val ar = FloatArray(size)
            val ai = FloatArray(size)
            val br = FloatArray(size)
            val bi = FloatArray(size)
            for (i in a.indices) ar[i] = a[i].toFloat()
            for (i in b.indices) br[i] = b[i].toFloat()
            fft(ar, ai, inverse = false)
            fft(br, bi, inverse = false)
            for (i in 0 until size) {
                val re = ar[i] * br[i] - ai[i] * bi[i]
                val im = ar[i] * bi[i] + ai[i] * br[i]
                ar[i] = re
                ai[i] = im
            }
            fft(ar, ai, inverse = true)
            return FloatArray(out.size) { if (it < size) ar[it] / size else 0f }
        }
    }

    /** One biquad section (direct form I), coefficients normalised by `a0`. */
    private class Biquad(b0: Double, b1: Double, b2: Double, a0: Double, a1: Double, a2: Double) {
        private var nb0 = b0 / a0
        private var nb1 = b1 / a0
        private var nb2 = b2 / a0
        private var na1 = a1 / a0
        private var na2 = a2 / a0
        private var x1 = 0.0
        private var x2 = 0.0
        private var y1 = 0.0
        private var y2 = 0.0

        fun set(b0: Double, b1: Double, b2: Double, a0: Double, a1: Double, a2: Double) {
            nb0 = b0 / a0
            nb1 = b1 / a0
            nb2 = b2 / a0
            na1 = a1 / a0
            na2 = a2 / a0
        }

        fun next(x: Double): Double {
            val y = nb0 * x + nb1 * x1 + nb2 * x2 - na1 * y1 - na2 * y2
            x2 = x1
            x1 = x
            y2 = y1
            y1 = y
            return y
        }
    }

    /** An in-place iterative radix-2 FFT of a power-of-two length (unscaled both ways). */
    private fun fft(re: FloatArray, im: FloatArray, inverse: Boolean) {
        val n = re.size
        var j = 0
        for (i in 1 until n) {
            var bit = n shr 1
            while (j and bit != 0) {
                j = j xor bit
                bit = bit shr 1
            }
            j = j xor bit
            if (i < j) {
                var t = re[i]
                re[i] = re[j]
                re[j] = t
                t = im[i]
                im[i] = im[j]
                im[j] = t
            }
        }
        var len = 2
        while (len <= n) {
            val angle = (if (inverse) TWO_PI else -TWO_PI) / len
            val wr = cos(angle)
            val wi = sin(angle)
            var start = 0
            while (start < n) {
                var cr = 1.0
                var ci = 0.0
                for (k in 0 until len / 2) {
                    val a = start + k
                    val b = a + len / 2
                    val tr = (re[b] * cr - im[b] * ci).toFloat()
                    val ti = (re[b] * ci + im[b] * cr).toFloat()
                    re[b] = re[a] - tr
                    im[b] = im[a] - ti
                    re[a] += tr
                    im[a] += ti
                    val nr = cr * wr - ci * wi
                    ci = cr * wi + ci * wr
                    cr = nr
                }
                start += len
            }
            len = len shl 1
        }
    }

    /** Below one step of 16-bit PCM. */
    private const val SILENT = 1.0 / Short.MAX_VALUE

    /** The noise's seed: a render is the same every time. */
    private const val SEED = 0x5EED_D09EL
}
