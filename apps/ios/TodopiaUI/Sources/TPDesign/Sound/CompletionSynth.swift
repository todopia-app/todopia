// Port of apps/android/ui/src/main/kotlin/com/todopia/ui/sound/CompletionSynth.kt (web/src/lib/ui/sound.ts: `tone`,
// `theremin`, `noiseBurst`, `clink`, `blip`, `pluck`, `hall` and the `SOUNDS` entries)
import Foundation

/// The web's synthesized completion voices rendered offline into mono Float32 PCM at ``sampleRate`` and the web's master
/// gain 0.24, as Web Audio would: sines, triangles and band-limited squares with exponential glides, linear attacks and
/// exponential decays, white noise through the spec's biquad band-pass (static or exponentially swept) and low-pass,
/// Karplus-Strong plucks and a convolution hall normalised as Chromium's `ConvolverNode` does. Noise is seeded, so a
/// render is deterministic. A pitch ratio lifts a sound a step (the streak); durations stay. Pure. (The day-closed
/// fanfare waits for the day ring's round on iOS.)
public nonisolated enum CompletionSynth {
    public static let sampleRate = 44_100

    /// The web's master gain (the design playground's volume 0.6 x 0.4).
    private static let masterGain = 0.24

    /// `voice` at pitch `ratio` (1 = as designed), trimmed after its last audible sample.
    public static func render(_ voice: Voice, ratio: Double = 1) -> [Float] {
        let g = Graph(seconds: seconds(voice) + tailS)
        play(g, voice, ratio, 0)
        return g.finish()
    }

    /// How long a voice's cue rings (s), its last tone's end with its stop margin; the hall's tail for wet voices.
    static func seconds(_ voice: Voice) -> Double {
        switch voice {
        case .bubble: 0.19
        case .glass: 1.12
        case .snowball: 0.52 + hallS
        case .ghost: 0.64
        case .hum: 0.58
        case .drop: 0.11
        case .breeze: 0.7
        case .bowl: 1.22
        case .compass: 0.68
        case .spoon: 0.53
        case .oil: 0.16
        case .meteor: 0.3
        case .stutter: 0.28
        case .koto: 0.2 + 1.1 + hallS
        case .sparkle: 0.53
        }
    }

    /// Each sound at pitch ratio `r`, starting at `t` (s): the web's `SOUNDS`.
    private static func play(_ g: Graph, _ voice: Voice, _ r: Double, _ t: Double) {
        switch voice {
        case .bubble:
            g.tone(480 * r, t, 0.08, gain: 0.5, glideTo: 950 * r)
            g.tone(720 * r, t + 0.065, 0.1, gain: 0.4, glideTo: 1400 * r)
        case .glass:
            g.tone(2093 * r, t, 1.1, gain: 0.2)
            g.tone(3136 * r, t + 0.015, 0.8, gain: 0.08)
            g.tone(5274 * r, t, 0.25, gain: 0.025)
        case .ghost:
            g.theremin(440 * r, t, 0.62, 0.13)
        case .hum:
            g.tone(523 * r, t, 0.55, gain: 0.23, attack: 0.1)
            g.tone(784 * r, t + 0.02, 0.5, gain: 0.11, attack: 0.1)
            g.tone(2093 * r, t + 0.12, 0.3, gain: 0.045, attack: 0.02)
        case .drop:
            g.noiseBurst(t, 0.012, 1800 * r, 0.8, 0.65)
            g.tone(260 * r, t + 0.004, 0.09, gain: 1.4, attack: 0.002, glideTo: 720 * r, glideAt: 0.45)
            g.tone(110, t, 0.05, gain: 0.9, attack: 0.001, glideTo: 66, glideAt: 0.6)
        case .breeze:
            g.noiseBurst(t, 0.25, 2400 * r, 0.5, 0.5, swell: 0.08)
            g.tone(3136 * r, t + 0.08, 0.6, gain: 0.21, attack: 0.004)
            g.tone(4699 * r, t + 0.12, 0.4, gain: 0.09, attack: 0.004)
        case .bowl:
            g.tone(523 * r, t, 1.2, gain: 0.18, attack: 0.02)
            g.tone(526.5 * r, t, 1.2, gain: 0.144, attack: 0.02)
            g.tone(1417 * r, t, 0.6, gain: 0.036, attack: 0.02)
            g.noiseBurst(t, 0.01, 1500, 1, 0.06)
        case .compass:
            for (i, dt) in compassTicks.enumerated() {
                g.noiseBurst(t + dt, 0.008, 3200 * r, 3, 0.54 - Double(i) * 0.054)
            }
            g.tone(2093 * r, t + 0.16, 0.5, gain: 0.25, attack: 0.002)
        case .spoon:
            g.clink(2650 * r, t, 0.27)
            g.clink(2650 * r, t + 0.11, 0.18)
        case .oil:
            g.tone(180 * r, t, 0.14, gain: 1.41, attack: 0.004, glideTo: 380 * r, glideAt: 0.5)
            g.tone(360 * r, t + 0.02, 0.08, gain: 0.26, attack: 0.003, glideTo: 700 * r)
        case .meteor:
            g.tone(3200 * r, t, 0.3, gain: 0.29, attack: 0.005, glideTo: 1400 * r, glideAt: 0.9)
            g.tone(4800 * r, t, 0.2, gain: 0.12, attack: 0.005, glideTo: 2100 * r, glideAt: 0.9)
            g.noiseBurst(t, 0.25, 7000, 0.6, 0.12, swell: 0.01)
        case .stutter:
            for (i, f) in stutter.enumerated() { g.blip(f * r, t + Double(i) * 0.08, 0.19 - Double(i) * 0.024) }
        case .koto:
            g.pluck(880 * r, t, 0.64)
            g.pluck(988 * r, t + 0.09, 0.575)
            g.pluck(1319 * r, t + 0.2, 0.51)
        case .sparkle:
            for (i, (dt, f)) in sparkle.enumerated() {
                g.tone(f * r, t + dt, 0.35, gain: 0.195 - Double(i) * 0.021, attack: 0.002)
            }
        case .snowball:
            g.noiseBurst(t, 0.135, 1746, 1.3, 0.34, swell: 0.026, freqEnd: 661)
            g.noiseBurst(t, 0.032, 920, 0.9, 0.14, swell: 0.006, freqEnd: 480)
            let hit = t + snowballHit
            g.tone(210, hit, 0.055, gain: 0.58, attack: 0.0015, glideTo: 82, glideAt: 0.7, triangle: true)
            g.tone(166, hit, 0.082, gain: 0.68, attack: 0.003, glideTo: 54, glideAt: 0.78)
            for grain in snowballGrains {
                g.noiseBurst(hit + grain.0, grain.5, grain.1, grain.3, grain.4, freqEnd: grain.2)
            }
            g.noiseBurst(hit + 0.008, 0.128, 2006, 0.75, 0.34, swell: 0.014, freqEnd: 760)
            let lift = pow(r, 0.6)
            for s in snowballSparkles {
                g.tone(s.1 * lift, hit + s.0, 0.22, gain: s.2, attack: 0.0015, wet: true)
            }
        }
    }

    private static let compassTicks = [0.0, 0.025, 0.055, 0.09, 0.13]
    private static let stutter = [1568.0, 2349.0, 1175.0, 1760.0]
    /// Sparkle's five tiny bells: each its delay (s) and pitch (Hz).
    private static let sparkle: [(Double, Double)] = [(0, 2794), (0.035, 3520), (0.07, 3136), (0.11, 4186), (0.16, 3729)]
    /// Snowball's impact delay (s), six crunch grains (dt, f0, f1, q, gain, dur) and three frost sparkles (dt, f, gain).
    private static let snowballHit = 0.185
    private static let snowballGrains: [(Double, Double, Double, Double, Double, Double)] = [
        (0, 2832, 1770, 2.1, 0.42, 0.017),
        (0.006, 4602, 3068, 2.5, 0.36, 0.015),
        (0.014, 3658, 2242, 2.0, 0.34, 0.02),
        (0.023, 5782, 3658, 2.7, 0.3, 0.016),
        (0.033, 3186, 1652, 1.8, 0.24, 0.024),
        (0.045, 4956, 2596, 2.2, 0.16, 0.022),
    ]
    private static let snowballSparkles: [(Double, Double, Double)] = [(0.015, 2637, 0.22), (0.052, 3136, 0.17), (0.095, 3951, 0.13)]

    /// Room after the last event for filter tails before the trim (s).
    private static let tailS = 0.06
    /// The hall's impulse (s).
    private static let hallS = 1.2
    /// The hall's level (the web's `wet` gain).
    private static let hallWet = 0.28
    /// Chromium's convolver calibration (-58 dB) and the power floor it guards against.
    private static let gainCalibration = 0.0012589254
    private static let minPower = 0.000125
    private static let floor = 0.0001
    private static let twoPi = 2.0 * Double.pi
    /// Below one step of 16-bit PCM.
    private static let silent = 1.0 / 32767
    /// The noise's seed: a render is the same every time.
    private static let seed: UInt64 = 0x5EED_D09E

    /// One render: the mix, the hall's send and the seeded noise.
    private final class Graph {
        let sr = Double(sampleRate)
        var out: [Double]
        private var send: [Double]?
        private var random = SplitMix(seed: seed)

        init(seconds: Double) {
            out = [Double](repeating: 0, count: Int((seconds * Double(sampleRate)).rounded(.up)))
        }

        private func noise() -> Double { random.nextUnit() * 2 - 1 }

        func tone(
            _ freq: Double, _ t0: Double, _ dur: Double, gain: Double = 0.5, attack: Double = 0.004,
            glideTo: Double? = nil, glideAt: Double = 0.8, triangle: Bool = false, wet: Bool = false
        ) {
            let first = Int((t0 * sr).rounded(.up))
            let last = min(out.count, Int((t0 + dur) * sr) + 1)
            guard first < last else { return }
            let glideSpan = dur * glideAt
            var hall = wet ? (send ?? [Double](repeating: 0, count: out.count)) : nil
            var phase = 0.0
            for i in first..<last {
                let t = Double(i) / sr - t0
                let f: Double =
                    if let glideTo { t >= glideSpan ? glideTo : freq * pow(glideTo / freq, t / glideSpan) } else { freq }
                phase += twoPi * f / sr
                let env = t < attack ? gain * t / attack : gain * pow(floor / gain, (t - attack) / (dur - attack))
                let wave = triangle ? triangleWave(phase, f) : sin(phase)
                let sample = env * wave
                out[i] += sample
                if hall != nil { hall![i] += sample }
            }
            if let hall { send = hall }
        }

        /// A band-limited triangle (Web Audio's is a Fourier series): alternating odd harmonics below Nyquist.
        private func triangleWave(_ phase: Double, _ f: Double) -> Double {
            var sum = 0.0
            var k = 1.0
            var sign = 1.0
            while k * f < sr / 2 {
                sum += sign * sin(k * phase) / (k * k)
                k += 2
                sign = -sign
            }
            return sum * 8 / (.pi * .pi)
        }

        /// A band-limited square (Web Audio's is a Fourier series): its odd harmonics below Nyquist.
        private func square(_ phase: Double, _ f: Double) -> Double {
            var sum = 0.0
            var k = 1.0
            while k * f < sr / 2 {
                sum += sin(k * phase) / k
                k += 2
            }
            return sum * 4 / .pi
        }

        /// The web's `theremin`: a sine swooping up to `freq` and settling, a soft octave, a wide slow vibrato.
        func theremin(_ freq: Double, _ t0: Double, _ dur: Double, _ gain: Double) {
            let first = Int((t0 * sr).rounded(.up))
            let last = min(out.count, Int((t0 + dur) * sr) + 1)
            guard first < last else { return }
            let depth = freq * 0.022
            var po = 0.0
            var pover = 0.0
            for i in first..<last {
                let t = Double(i) / sr - t0
                let vib = depth * sin(twoPi * 5.2 * t)
                po += twoPi * (swoop(freq, 0.74, 1.06, 1, t, dur) + vib) / sr
                pover += twoPi * (swoop(freq, 1.48, 2.12, 2, t, dur) + vib) / sr
                let env: Double =
                    if t < 0.07 { gain * t / 0.07 } else if t < dur * 0.6 { gain } else {
                        gain * pow(floor / gain, (t - dur * 0.6) / (dur * 0.4))
                    }
                out[i] += env * (sin(po) + 0.18 * sin(pover))
            }
        }

        /// From `a` x freq to `b` x freq at 42 % of `dur`, then to `c` x freq at 70 % (exponential ramps).
        private func swoop(_ freq: Double, _ a: Double, _ b: Double, _ c: Double, _ t: Double, _ dur: Double) -> Double {
            if t < dur * 0.42 { return freq * a * pow(b / a, t / (dur * 0.42)) }
            if t < dur * 0.7 { return freq * b * pow(c / b, (t - dur * 0.42) / (dur * 0.28)) }
            return freq * c
        }

        /// The web's `noiseBurst`: white noise through a band-pass (Q linear, 0 dB peak, optionally sweeping to `freqEnd`); a `swell` rises first.
        func noiseBurst(
            _ t0: Double, _ dur: Double, _ freq: Double, _ q: Double, _ gain: Double, swell: Double = 0,
            freqEnd: Double? = nil
        ) {
            let n = Int((sr * dur).rounded(.up))
            let rise = swell * sr
            let w0 = twoPi * freq / sr
            let alpha = sin(w0) / (2 * q)
            var filter = Biquad(b0: alpha, b1: 0, b2: -alpha, a0: 1 + alpha, a1: -2 * cos(w0), a2: 1 - alpha)
            let first = Int((t0 * sr).rounded())
            let total = n + Int(sr * tailS)
            for i in 0..<total {
                if let freqEnd, i > 0, i <= n {
                    let f = freq * pow(freqEnd / freq, Double(i) / Double(n))
                    let wi = twoPi * f / sr
                    let ai = sin(wi) / (2 * q)
                    filter.set(b0: ai, b1: 0, b2: -ai, a0: 1 + ai, a1: -2 * cos(wi), a2: 1 - ai)
                }
                var x = 0.0
                if i < n {
                    let env = swell > 0 ? min(1, Double(i) / rise) * (1 - Double(i) / Double(n)) : pow(1 - Double(i) / Double(n), 3)
                    x = noise() * env
                }
                let y = filter.next(x)
                if first + i < out.count { out[first + i] += y * gain }
            }
        }

        /// The web's `clink`: a bright tone, two inharmonic partials and a tiny tick of contact.
        func clink(_ f: Double, _ t: Double, _ gain: Double) {
            tone(f, t, 0.4, gain: gain, attack: 0.001)
            tone(f * 2.32, t, 0.18, gain: gain * 0.45, attack: 0.001)
            tone(f * 4.1, t, 0.06, gain: gain * 0.25, attack: 0.001)
            noiseBurst(t, 0.005, 6000, 1, gain * 0.6)
        }

        /// The web's `blip`: a square under a 3.5 kHz low-pass (Q 1 dB), on for 25 ms.
        func blip(_ f: Double, _ t0: Double, _ gain: Double) {
            let w0 = twoPi * 3500 / sr
            let alpha = sin(w0) / (2 * pow(10, 1.0 / 20))
            let c = cos(w0)
            var filter = Biquad(b0: (1 - c) / 2, b1: 1 - c, b2: (1 - c) / 2, a0: 1 + alpha, a1: -2 * c, a2: 1 - alpha)
            let first = Int((t0 * sr).rounded(.up))
            let n = Int(0.035 * sr) + Int(sr * tailS)
            var phase = 0.0
            for k in 0..<n {
                let t = Double(k) / sr
                let env: Double =
                    if t < 0.002 { gain * t / 0.002 } else if t < 0.022 { gain } else if t < 0.025 {
                        gain * (0.025 - t) / 0.003
                    } else { 0 }
                phase += twoPi * f / sr
                let x = t < 0.035 ? env * square(phase, f) : 0
                let i = first + k
                let y = filter.next(x)
                if i < out.count { out[i] += y }
            }
        }

        /// The web's `pluck` (Karplus-Strong, 1.1 s): dry, and into the hall's send.
        func pluck(_ f: Double, _ t0: Double, _ gain: Double) {
            let n = Int(sr * 1.1)
            let p = Int((sr / f).rounded())
            var line = [Double](repeating: 0, count: p)
            var lp = 0.0
            for i in 0..<p {
                lp += 0.8 * (noise() - lp)
                line[i] = lp
            }
            var hall = send ?? [Double](repeating: 0, count: out.count)
            let first = Int((t0 * sr).rounded())
            for i in 0..<n {
                let j = i % p
                let d = line[j]
                line[j] = 0.4975 * (line[j] + line[(j + 1) % p])
                let at = first + i
                if at < out.count {
                    out[at] += d * gain
                    hall[at] += d * gain
                }
            }
            send = hall
        }

        /// Mixes the hall in, applies the master gain and trims the silence after the last audible sample.
        func finish() -> [Float] {
            if let send { addHall(send) }
            var end = out.count
            while end > 0, abs(out[end - 1] * masterGain) < silent { end -= 1 }
            return (0..<end).map { Float(min(1, max(-1, out[$0] * masterGain))) }
        }

        /// The web's `hall`: darkened noise decaying over 1.2 s, convolved (FFT) and normalised as Chromium does.
        private func addHall(_ input: [Double]) {
            let n = Int(sr * hallS)
            var ir = [Double](repeating: 0, count: n)
            var lp = 0.0
            var power = 0.0
            for i in 0..<n {
                lp += 0.35 * (noise() - lp)
                ir[i] = lp * pow(1 - Double(i) / Double(n), 3)
                power += ir[i] * ir[i]
            }
            let rms = max(sqrt(power / Double(n)), minPower)
            let wet = convolve(input, ir, count: out.count)
            let scale = gainCalibration / rms * hallWet
            for i in out.indices { out[i] += Double(wet[i]) * scale }
        }
    }

    /// `a` convolved with `b`, the first `count` samples.
    private static func convolve(_ a: [Double], _ b: [Double], count: Int) -> [Float] {
        var size = 1
        while size < a.count + b.count { size <<= 1 }
        var ar = [Float](repeating: 0, count: size)
        var ai = [Float](repeating: 0, count: size)
        var br = [Float](repeating: 0, count: size)
        var bi = [Float](repeating: 0, count: size)
        for i in a.indices { ar[i] = Float(a[i]) }
        for i in b.indices { br[i] = Float(b[i]) }
        fft(&ar, &ai, inverse: false)
        fft(&br, &bi, inverse: false)
        for i in 0..<size {
            let re = ar[i] * br[i] - ai[i] * bi[i]
            let im = ar[i] * bi[i] + ai[i] * br[i]
            ar[i] = re
            ai[i] = im
        }
        fft(&ar, &ai, inverse: true)
        return (0..<count).map { $0 < size ? ar[$0] / Float(size) : 0 }
    }

    /// An in-place iterative radix-2 FFT of a power-of-two length (unscaled both ways).
    private static func fft(_ re: inout [Float], _ im: inout [Float], inverse: Bool) {
        let n = re.count
        var j = 0
        for i in 1..<n {
            var bit = n >> 1
            while j & bit != 0 {
                j ^= bit
                bit >>= 1
            }
            j ^= bit
            if i < j {
                re.swapAt(i, j)
                im.swapAt(i, j)
            }
        }
        var len = 2
        while len <= n {
            let angle = (inverse ? twoPi : -twoPi) / Double(len)
            let wr = cos(angle)
            let wi = sin(angle)
            var start = 0
            while start < n {
                var cr = 1.0
                var ci = 0.0
                for k in 0..<(len / 2) {
                    let a = start + k
                    let b = a + len / 2
                    let tr = Float(Double(re[b]) * cr - Double(im[b]) * ci)
                    let ti = Float(Double(re[b]) * ci + Double(im[b]) * cr)
                    re[b] = re[a] - tr
                    im[b] = im[a] - ti
                    re[a] += tr
                    im[a] += ti
                    let nr = cr * wr - ci * wi
                    ci = cr * wi + ci * wr
                    cr = nr
                }
                start += len
            }
            len <<= 1
        }
    }
}

/// One biquad section (direct form I), coefficients normalised by `a0`.
private nonisolated struct Biquad {
    private var nb0, nb1, nb2, na1, na2: Double
    private var x1 = 0.0, x2 = 0.0, y1 = 0.0, y2 = 0.0

    init(b0: Double, b1: Double, b2: Double, a0: Double, a1: Double, a2: Double) {
        nb0 = b0 / a0
        nb1 = b1 / a0
        nb2 = b2 / a0
        na1 = a1 / a0
        na2 = a2 / a0
    }

    mutating func set(b0: Double, b1: Double, b2: Double, a0: Double, a1: Double, a2: Double) {
        nb0 = b0 / a0
        nb1 = b1 / a0
        nb2 = b2 / a0
        na1 = a1 / a0
        na2 = a2 / a0
    }

    mutating func next(_ x: Double) -> Double {
        let y = nb0 * x + nb1 * x1 + nb2 * x2 - na1 * y1 - na2 * y2
        x2 = x1
        x1 = x
        y2 = y1
        y1 = y
        return y
    }
}

/// A seeded generator (SplitMix64): the noise of a render is the same every time.
private nonisolated struct SplitMix {
    private var state: UInt64

    init(seed: UInt64) { state = seed }

    /// A uniform value in 0..<1.
    mutating func nextUnit() -> Double {
        state &+= 0x9E37_79B9_7F4A_7C15
        var z = state
        z = (z ^ (z >> 30)) &* 0xBF58_476D_1CE4_E5B9
        z = (z ^ (z >> 27)) &* 0x94D0_49BB_1331_11EB
        z ^= z >> 31
        return Double(z >> 11) / Double(1 << 53)
    }
}
