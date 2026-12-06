// Port of apps/android/core/src/main/kotlin/com/todopia/core/SortKeys.kt (web/src/lib/core/order.ts).

/// Fractional ordering keys. Base-62 digits in ASCII order (0-9A-Za-z), compared by code units (bytes: keys are
/// ASCII), never by a collator. Validity matches the server's `IsValidSortKey`: non-empty, only `[0-9A-Za-z]`, and not
/// ending in '0' (so every key has a strictly smaller and larger neighbour). Keys are fractions: "a" < "a1" < "b".
/// Midpoint algorithm after D. Greenspan.
public enum SortKeys {
    private static let digits: [UInt8] = Array("0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz".utf8)
    private static let base = 62

    /// The (sort_key, id) order of siblings: the key by code units, then the id. Negative, zero or positive.
    public static func compare(_ keyA: String, _ idA: String, _ keyB: String, _ idB: String) -> Int {
        let byKey = compareCodeUnits(keyA, keyB)
        return byKey != 0 ? byKey : compareCodeUnits(idA, idB)
    }

    /// Whether (keyA, idA) sorts before (keyB, idB).
    public static func less(_ keyA: String, _ idA: String, _ keyB: String, _ idB: String) -> Bool {
        compare(keyA, idA, keyB, idB) < 0
    }

    /// Byte-wise comparison (UTF-16 code units and UTF-8 bytes order ASCII alike).
    public static func compareCodeUnits(_ a: String, _ b: String) -> Int {
        var ia = a.utf8.makeIterator()
        var ib = b.utf8.makeIterator()
        while true {
            switch (ia.next(), ib.next()) {
            case (nil, nil): return 0
            case (nil, _): return -1
            case (_, nil): return 1
            case let (x?, y?): if x != y { return x < y ? -1 : 1 }
            }
        }
    }

    public static func isValid(_ key: String) -> Bool {
        let u = key.utf8
        guard let last = u.last, last != UInt8(ascii: "0") else { return false }
        return u.allSatisfy { digit($0) >= 0 }
    }

    private static func digit(_ c: UInt8) -> Int {
        switch c {
        case UInt8(ascii: "0")...UInt8(ascii: "9"): Int(c - UInt8(ascii: "0"))
        case UInt8(ascii: "A")...UInt8(ascii: "Z"): Int(c - UInt8(ascii: "A")) + 10
        case UInt8(ascii: "a")...UInt8(ascii: "z"): Int(c - UInt8(ascii: "a")) + 36
        default: -1
        }
    }

    /// Midpoint of fractions a < b; a is empty for the lower bound, b is nil for the upper bound.
    private static func midpoint(_ a: ArraySlice<UInt8>, _ b: ArraySlice<UInt8>?) -> [UInt8] {
        if let b {
            // Strip the common prefix (a is implicitly padded with zeros).
            var n = 0
            while n < b.count, (n < a.count ? a[a.startIndex + n] : UInt8(ascii: "0")) == b[b.startIndex + n] { n += 1 }
            if n > 0 {
                let restA = a.count > n ? a.dropFirst(n) : []
                return Array(b.prefix(n)) + midpoint(restA, b.dropFirst(n))
            }
        }
        let digitA = a.isEmpty ? 0 : digit(a[a.startIndex])
        let digitB = b.map { digit($0[$0.startIndex]) } ?? base
        if digitB - digitA > 1 { return [digits[(digitA + digitB + 1) / 2]] }
        if let b, b.count > 1 { return [b[b.startIndex]] }
        return [digits[digitA]] + midpoint(a.dropFirst(), nil)
    }

    /// Smallest-step successor: a valid key > a, growing by about one character per 61 calls.
    private static func after(_ a: ArraySlice<UInt8>) -> [UInt8] {
        guard let first = a.first else { return [UInt8(ascii: "V")] }
        let d = digit(first)
        if d < base - 1 { return [digits[d + 1]] }
        // Start a new trailing digit at the low end so each added character buys 61 more steps.
        return [first] + (a.count == 1 ? [UInt8(ascii: "1")] : after(a.dropFirst()))
    }

    /// Valid key < b (b valid), stepping one digit at a time.
    private static func before(_ b: ArraySlice<UInt8>) -> [UInt8] {
        let d = digit(b[b.startIndex])
        if d > 1 { return [digits[d - 1]] }
        if d == 1 { return b.count > 1 ? [UInt8(ascii: "1")] : [UInt8(ascii: "0"), UInt8(ascii: "z")] }
        return [UInt8(ascii: "0")] + before(b.dropFirst()) // d == 0, so b has a nonzero tail
    }

    /// A valid key strictly between a and b (nil = unbounded). Throws when a >= b or an input is invalid.
    public static func between(_ a: String?, _ b: String?) throws(SortKeyError) -> String {
        if let a, !isValid(a) { throw .invalidKey(a) }
        if let b, !isValid(b) { throw .invalidKey(b) }
        if let a, let b, compareCodeUnits(a, b) >= 0 { throw .notAscending(a, b) }
        let result: [UInt8]
        if let b {
            if let a {
                result = midpoint(ArraySlice(Array(a.utf8)), ArraySlice(Array(b.utf8)))
            } else {
                result = before(ArraySlice(Array(b.utf8)))
            }
        } else {
            result = after(ArraySlice(Array((a ?? "").utf8)))
        }
        return String(decoding: result, as: UTF8.self)
    }

    /// n strictly increasing valid keys spread evenly over the key space, each as short as n allows (at most
    /// ceil(log62(n + 1)) characters). Deterministic for a given n, so two devices rebalancing the same order compute
    /// the same keys. Key i is the base-62 fraction floor(i * 62^L / (n + 1)) / 62^L with L the smallest length that has
    /// room for n keys; trailing zeros are dropped to keep them valid.
    public static func even(_ n: Int) -> [String] {
        guard n > 0 else { return [] }
        var len = 1
        var span = Int64(base)
        while span < Int64(n) + 1 {
            len += 1
            span *= Int64(base)
        }
        return (1...n).map { i in
            var v = Int64(i) * span / Int64(n + 1)
            var key = [UInt8](repeating: UInt8(ascii: "0"), count: len)
            for d in stride(from: len - 1, through: 0, by: -1) {
                key[d] = digits[Int(v % Int64(base))]
                v /= Int64(base)
            }
            while key.last == UInt8(ascii: "0") { key.removeLast() }
            return String(decoding: key, as: UTF8.self)
        }
    }
}

/// A sort key request that has no answer.
public enum SortKeyError: Error, Equatable, Sendable {
    case invalidKey(String)
    case notAscending(String, String)
}
