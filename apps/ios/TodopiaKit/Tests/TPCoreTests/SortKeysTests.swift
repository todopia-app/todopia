// Port of apps/android/core/src/test/kotlin/com/todopia/core/SortKeysTest.kt
import Testing
@testable import TPCore

struct SortKeysTests {
    @Test func betweenOfNothingIsAValidKey() throws {
        #expect(try SortKeys.between(nil, nil) == "V")
    }

    @Test func betweenThrowsWhenLowerIsNotBelowUpper() {
        #expect(throws: SortKeyError.self) { try SortKeys.between("a1", "a1") }
        #expect(throws: SortKeyError.self) { try SortKeys.between("b", "a") }
    }

    @Test func betweenRejectsInvalidInputs() {
        #expect(throws: SortKeyError.invalidKey("a0")) { try SortKeys.between("a0", nil) }
        #expect(throws: SortKeyError.invalidKey("")) { try SortKeys.between(nil, "") }
        #expect(throws: SortKeyError.invalidKey("a-")) { try SortKeys.between("a-", nil) }
    }

    @Test func betweenHandlesBoundaries() throws {
        let first = try SortKeys.between(nil, "1")
        #expect(SortKeys.isValid(first) && SortKeys.compareCodeUnits(first, "1") < 0)
        let after = try SortKeys.between("zzz", nil)
        #expect(SortKeys.isValid(after) && SortKeys.compareCodeUnits(after, "zzz") > 0)
        let tight = try SortKeys.between("1", "11")
        #expect(SortKeys.isValid(tight))
        #expect(SortKeys.compareCodeUnits("1", tight) < 0 && SortKeys.compareCodeUnits(tight, "11") < 0)
    }

    @Test func betweenComparesByCodeUnitsUppercaseBeforeLowercase() throws {
        let k = try SortKeys.between("Z", "a")
        #expect(SortKeys.compareCodeUnits("Z", k) < 0 && SortKeys.compareCodeUnits(k, "a") < 0)
    }

    @Test func randomInsertionsStayOrderedAndValid() throws {
        var rng = SplitMix(seed: 42)
        var keys: [String] = []
        for _ in 0..<2_000 {
            let pos = Int(rng.next() % UInt64(keys.count + 1))
            let k = try SortKeys.between(pos > 0 ? keys[pos - 1] : nil, pos < keys.count ? keys[pos] : nil)
            #expect(SortKeys.isValid(k))
            keys.insert(k, at: pos)
        }
        for i in 1..<keys.count { #expect(SortKeys.compareCodeUnits(keys[i - 1], keys[i]) < 0) }
    }

    @Test func appendingAndPrependingGrowSlowly() throws {
        var tail = try SortKeys.between(nil, nil)
        for _ in 0..<1_000 {
            let k = try SortKeys.between(tail, nil)
            #expect(SortKeys.compareCodeUnits(k, tail) > 0)
            tail = k
        }
        #expect(tail.count <= 20)
        var head = try SortKeys.between(nil, nil)
        for _ in 0..<1_000 {
            let k = try SortKeys.between(nil, head)
            #expect(SortKeys.isValid(k) && SortKeys.compareCodeUnits(k, head) < 0)
            head = k
        }
    }

    @Test func evenKeysAreIncreasingShortAndDeterministic() throws {
        #expect(SortKeys.even(0).isEmpty)
        for n in [1, 2, 61, 62, 100, 3_843, 3_844, 10_000] {
            let keys = SortKeys.even(n)
            #expect(keys.count == n)
            for k in keys { #expect(SortKeys.isValid(k)) }
            for i in 1..<max(1, keys.count) { #expect(SortKeys.compareCodeUnits(keys[i - 1], keys[i]) < 0) }
            #expect(keys == SortKeys.even(n))
        }
        let five = SortKeys.even(5)
        #expect(SortKeys.isValid(try SortKeys.between(nil, five[0])))
        #expect(SortKeys.isValid(try SortKeys.between(five[4], nil)))
        #expect(SortKeys.even(4) == ["C", "O", "b", "n"])
    }

    @Test func compareOrdersByKeyThenId() {
        #expect(SortKeys.compare("a", "2", "b", "1") < 0)
        #expect(SortKeys.compare("a", "1", "a", "2") < 0)
        #expect(SortKeys.compare("a", "1", "a", "1") == 0)
    }
}

/// A small deterministic generator for property tests (SplitMix64).
struct SplitMix: RandomNumberGenerator {
    var state: UInt64
    init(seed: UInt64) { state = seed }
    mutating func next() -> UInt64 {
        state &+= 0x9E37_79B9_7F4A_7C15
        var z = state
        z = (z ^ (z >> 30)) &* 0xBF58_476D_1CE4_E5B9
        z = (z ^ (z >> 27)) &* 0x94D0_49BB_1331_11EB
        return z ^ (z >> 31)
    }
}
