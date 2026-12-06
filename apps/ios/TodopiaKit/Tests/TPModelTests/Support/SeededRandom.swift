// No Kotlin counterpart: `kotlin.random.Random(seed)` for the property tests. SplitMix64: deterministic per seed, so a
// failing trial reproduces (the sequence differs from Kotlin's; the properties hold for any seed).
struct SeededRandom: RandomNumberGenerator {
    private var state: UInt64

    init(seed: UInt64) { state = seed }

    mutating func next() -> UInt64 {
        state &+= 0x9E37_79B9_7F4A_7C15
        var z = state
        z = (z ^ (z >> 30)) &* 0xBF58_476D_1CE4_E5B9
        z = (z ^ (z >> 27)) &* 0x94D0_49BB_1331_11EB
        return z ^ (z >> 31)
    }

    /// 0 ..< n.
    mutating func int(_ n: Int) -> Int { Int.random(in: 0..<n, using: &self) }

    /// a ..< b.
    mutating func int(_ a: Int, _ b: Int) -> Int { Int.random(in: a..<b, using: &self) }

    mutating func double() -> Double { Double.random(in: 0..<1, using: &self) }
}
