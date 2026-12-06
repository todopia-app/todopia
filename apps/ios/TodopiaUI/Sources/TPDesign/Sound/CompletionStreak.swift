// Port of apps/android/ui/src/main/kotlin/com/todopia/ui/sound/CompletionStreak.kt (web/src/lib/ui/streak.ts)

/// A run of completions that climbs a pentatonic ladder: a completion within ``windowMs`` of the previous one is one step
/// higher, up to the octave; a pause starts again at the sound as designed.
public nonisolated struct CompletionStreak: Sendable {
    /// A completion within this many ms of the previous one continues the streak (exclusive).
    public static let windowMs = 3500.0
    /// The pitch ratios of a streak, a major pentatonic climb to the octave: step 0 is the sound as designed.
    public static let ratios: [Double] = [1, 9.0 / 8, 5.0 / 4, 3.0 / 2, 5.0 / 3, 2]

    private var lastAt = 0.0
    private var step = -1

    public init() {}

    /// The step of a completion at `nowMs` (a monotonic clock): advances the streak.
    public mutating func next(_ nowMs: Double) -> Int {
        step = step >= 0 && nowMs - lastAt < Self.windowMs ? min(step + 1, Self.ratios.count - 1) : 0
        lastAt = nowMs
        return step
    }

    public static func ratio(_ step: Int) -> Double { ratios[min(max(step, 0), ratios.count - 1)] }
}
