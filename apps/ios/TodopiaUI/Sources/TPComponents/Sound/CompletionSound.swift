// Port of apps/android/ui/src/main/kotlin/com/todopia/ui/sound/CompletionSound.kt (web/src/lib/ui/sound.ts:
// `playCompletion`, `playPreview`, `prepareVoice`, the clips of `VOICE_CLIPS`)
import AVFoundation
import Foundation
import QuartzCore
import TPCore
public import TPDesign

/// What plays a completion's voice (the shell's ``CompletionSound``; tests fake it). Every call returns at once.
@MainActor
public protocol CompletionPlayer: AnyObject {
    /// A completion at `nowMs` (a monotonic clock): `voice` one step higher inside a streak.
    func play(_ voice: Voice, nowMs: Double)
    /// `voice` at its designed pitch, the streak untouched (the settings' preview).
    func preview(_ voice: Voice)
    /// Readies `voice` before its first completion (the shown theme's): renders it or loads its clips.
    func prepare(_ voice: Voice)
}

/// Plays the completion voices: a synthesized voice is rendered by ``CompletionSynth`` once per pitch step on a
/// background queue (the next step rendered ahead after each play) and played by an `AVAudioEngine`; Bells, the
/// recording, plays its clips (`Sound/Clips`, the web's `sounds/`), silent until they are decoded, as on the web. A
/// sound that would start more than 150 ms after its completion is dropped (late is worse than silent).
///
/// The audio session is `.ambient`: the sounds mix with other audio and stay silent while the ring / silent switch is on
/// silent (as Android's sound effects follow the ringer). The engine runs only around a sound and stops when idle.
///
/// A render or an audio call that fails is reported (`Faults`, ``area``) and the player goes silent for the rest of its
/// life (reliability spec §B): a completion never fails for its sound. Main actor; the audio work is on its own queue.
@MainActor
public final class CompletionSound: CompletionPlayer {
    /// The fault seam's name for a sound that failed.
    public nonisolated static let area = "sound"

    private var streak = CompletionStreak()
    private let audio = SoundEngine()

    public init() {}

    /// Whether a failure silenced the player (tests).
    var isSilenced: Bool { audio.isSilenced }

    /// Waits for the audio work asked so far (tests).
    func drained() async { await audio.drained() }

    public func play(_ voice: Voice, nowMs: Double) {
        audio.play(voice, step: streak.next(nowMs), askedAt: CACurrentMediaTime())
    }

    public func preview(_ voice: Voice) {
        audio.play(voice, step: 0, askedAt: CACurrentMediaTime())
    }

    public func prepare(_ voice: Voice) {
        audio.prepare(voice)
    }
}

/// The audio half of ``CompletionSound``: everything here runs on `queue`.
// @unchecked Sendable: every mutable property is touched on `queue` only (`silenced` is also read under `lock`).
private nonisolated final class SoundEngine: @unchecked Sendable {
    private enum Clip: String {
        case ching = "sleigh-bells-ching"
        case jingle = "sleigh-bells-jingle"
    }

    /// A sound later than this after its completion is dropped (the web's and Android's `LATE_MS`).
    private static let lateSeconds = 0.15
    /// The engine stops this long after the last sound was asked for (the longest voice rings 2.5 s).
    private static let idleSeconds = 4.0
    private static let players = 4
    private static let maxBuffers = 12
    private static let keyStride = 16
    /// A clip's level next to the synthesized voices: the web's `CLIP_GAIN` 0.85 under its master gain 0.24.
    private static let clipVolume: Float = 0.85 * 0.24
    /// The streak lifts the bells a fifth of its interval (`r ** 0.35`).
    private static let bellsLift = 0.35

    private let queue = DispatchQueue(label: "com.todopia.completion-sound", qos: .userInitiated)
    private let lock = NSLock()
    private var silenced = false

    private var engine: AVAudioEngine?
    private var voices: [AVAudioPlayerNode] = []
    private var next = 0
    private var clipPlayer: AVAudioPlayerNode?
    private var varispeed: AVAudioUnitVarispeed?
    private var idleToken = 0
    private let synthFormat = AVAudioFormat(standardFormatWithSampleRate: Double(CompletionSynth.sampleRate), channels: 1)
    /// The clips' own format (mono, 22.05 kHz, as recorded).
    private let clipFormat = AVAudioFormat(standardFormatWithSampleRate: 22_050, channels: 1)

    private var buffers: [Int: AVAudioPCMBuffer] = [:]
    private var order: [Int] = []
    private var clips: [Clip: AVAudioPCMBuffer] = [:]

    var isSilenced: Bool { lock.withLock { silenced } }

    func drained() async {
        await withCheckedContinuation { (done: CheckedContinuation<Void, Never>) in queue.async { done.resume() } }
    }

    func play(_ voice: Voice, step: Int, askedAt: Double) {
        run {
            if voice.isRecorded {
                try self.playClip(.ching, rate: pow(CompletionStreak.ratio(step), Self.bellsLift))
            } else {
                try self.start(voice, step: step, askedAt: askedAt)
                if step + 1 < CompletionStreak.ratios.count { try self.ready(voice, step: step + 1) }
            }
        }
    }

    func prepare(_ voice: Voice) {
        run {
            if voice.isRecorded {
                try self.load(.ching)
                try self.load(.jingle)
            } else {
                try self.ready(voice, step: 0)
            }
        }
    }

    /// Runs `task` on the queue; one that throws silences the player.
    private func run(_ task: @escaping @Sendable () throws -> Void) {
        guard !isSilenced else { return }
        queue.async {
            guard !self.isSilenced else { return }
            do {
                try task()
            } catch {
                Faults.report(area: CompletionSound.area, error: error)
                self.lock.withLock { self.silenced = true }
                self.engine?.stop()
            }
        }
    }

    private func key(_ voice: Voice, _ step: Int) -> Int {
        (Voice.allCases.firstIndex(of: voice) ?? 0) * Self.keyStride + step
    }

    /// Plays the voice's step, rendering it first if needed; a render that made it late skips the play.
    private func start(_ voice: Voice, step: Int, askedAt: Double) throws {
        let k = key(voice, step)
        let cached = buffers[k]
        guard let buffer = try cached ?? render(voice, step: step) else { return }
        if cached == nil, CACurrentMediaTime() - askedAt > Self.lateSeconds { return }
        let player = try running().voices
        let node = player[next]
        next = (next + 1) % player.count
        node.scheduleBuffer(buffer, at: nil, options: .interrupts)
        if !node.isPlaying { node.play() }
        idleLater()
    }

    /// Renders the voice's step ahead of its first play.
    private func ready(_ voice: Voice, step: Int) throws {
        guard buffers[key(voice, step)] == nil else { return }
        _ = try render(voice, step: step)
    }

    private func render(_ voice: Voice, step: Int) throws -> AVAudioPCMBuffer? {
        let pcm = CompletionSynth.render(voice, ratio: CompletionStreak.ratio(step))
        guard !pcm.isEmpty else { return nil }
        guard let format = synthFormat,
              let buffer = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: AVAudioFrameCount(pcm.count)),
              let channel = buffer.floatChannelData?[0]
        else { throw SoundError.buffer }
        pcm.withUnsafeBufferPointer { channel.update(from: $0.baseAddress!, count: pcm.count) }
        buffer.frameLength = AVAudioFrameCount(pcm.count)
        let k = key(voice, step)
        buffers[k] = buffer
        order.removeAll { $0 == k }
        order.append(k)
        if order.count > Self.maxBuffers { buffers[order.removeFirst()] = nil }
        return buffer
    }

    /// The decoded clip, loading it on first use.
    @discardableResult
    private func load(_ clip: Clip) throws -> AVAudioPCMBuffer {
        if let loaded = clips[clip] { return loaded }
        guard let url = Bundle.module.url(forResource: clip.rawValue, withExtension: "mp3") else { throw SoundError.clip }
        let file = try AVAudioFile(forReading: url)
        guard file.processingFormat == clipFormat,
              let buffer = AVAudioPCMBuffer(pcmFormat: file.processingFormat, frameCapacity: AVAudioFrameCount(file.length))
        else { throw SoundError.clip }
        try file.read(into: buffer)
        clips[clip] = buffer
        return buffer
    }

    /// Plays a clip at `rate`; one that was never prepared starts loading and stays silent this time (late is worse
    /// than silent), as on the web.
    private func playClip(_ clip: Clip, rate: Double) throws {
        guard let buffer = clips[clip] else {
            try load(clip)
            return
        }
        let graph = try running()
        guard let player = graph.clip, let speed = graph.speed else { return }
        speed.rate = Float(min(2, max(0.5, rate)))
        player.scheduleBuffer(buffer, at: nil, options: .interrupts)
        if !player.isPlaying { player.play() }
        idleLater()
    }

    /// The engine, built on first use and started again after an interruption or a route change stopped it.
    private func running() throws -> (voices: [AVAudioPlayerNode], clip: AVAudioPlayerNode?, speed: AVAudioUnitVarispeed?) {
        let engine = self.engine ?? build()
        if !engine.isRunning {
            try AVAudioSession.sharedInstance().setCategory(.ambient, options: [.mixWithOthers])
            engine.prepare()
            try engine.start()
        }
        return (voices, clipPlayer, varispeed)
    }

    private func build() -> AVAudioEngine {
        let engine = AVAudioEngine()
        let mixer = engine.mainMixerNode
        voices = (0..<Self.players).map { _ in
            let node = AVAudioPlayerNode()
            engine.attach(node)
            engine.connect(node, to: mixer, format: synthFormat)
            return node
        }
        let clip = AVAudioPlayerNode()
        let speed = AVAudioUnitVarispeed()
        engine.attach(clip)
        engine.attach(speed)
        engine.connect(clip, to: speed, format: clipFormat)
        engine.connect(speed, to: mixer, format: clipFormat)
        clip.volume = Self.clipVolume
        clipPlayer = clip
        varispeed = speed
        self.engine = engine
        return engine
    }

    /// Stops the engine once no sound was asked for a while (a running engine keeps the audio hardware awake).
    private func idleLater() {
        idleToken += 1
        let token = idleToken
        queue.asyncAfter(deadline: .now() + Self.idleSeconds) { [weak self] in
            guard let self, token == self.idleToken else { return }
            self.engine?.stop()
        }
    }
}

private nonisolated enum SoundError: Error {
    case buffer
    case clip
}
