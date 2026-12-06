// Port of apps/android/core/src/main/kotlin/com/todopia/core/Ids.kt (web/src/lib/core/id.ts and the link id of
// web/src/lib/model/task-tag.ts through `uuidv5`).
import Foundation
import CryptoKit

/// UUID helpers. UUIDv7 follows RFC 9562 §6.2 method 1 (a 48-bit unix-ms timestamp, a 12-bit counter in rand_a, 62
/// random bits in rand_b): the counter is seeded randomly (top bit clear) on each new millisecond and incremented
/// within one; on counter overflow or a clock that went backwards the timestamp is held or advanced, so ids are
/// strictly increasing within the process. Thread-safe.
public enum Ids {
    private static let lock = NSLock()
    nonisolated(unsafe) private static var lastMs: Int64 = -1
    nonisolated(unsafe) private static var counter = 0

    private static let hex: [UInt8] = Array("0123456789abcdef".utf8)

    /// A new UUIDv7 from the system clock: monotonic within the process, canonical lowercase.
    public static func uuidv7() -> String { uuidv7(nowMs: Date().epochMillis) }

    /// A new UUIDv7 for the wall-clock time `nowMs`; still strictly after every id this process made.
    public static func uuidv7(nowMs: Int64) -> String {
        var rnd = [UInt8](repeating: 0, count: 10)
        var generator = SystemRandomNumberGenerator()
        for i in 0..<10 { rnd[i] = UInt8.random(in: 0...255, using: &generator) }
        let seed = ((Int(rnd[8]) << 8) | Int(rnd[9])) & 0x7ff
        let (ms, c): (Int64, Int) = lock.withLock {
            var t = nowMs
            if t > lastMs {
                lastMs = t
                counter = seed
            } else {
                t = lastMs
                counter += 1
                if counter > 0xfff {
                    t += 1
                    lastMs = t
                    counter = seed
                }
            }
            return (t, counter)
        }
        var b = [UInt8](repeating: 0, count: 16)
        var t = ms
        for i in stride(from: 5, through: 0, by: -1) {
            b[i] = UInt8(truncatingIfNeeded: t & 0xff)
            t >>= 8
        }
        b[6] = UInt8(0x70 | (c >> 8))
        b[7] = UInt8(c & 0xff)
        b[8] = 0x80 | (rnd[0] & 0x3f)
        for i in 1..<8 { b[8 + i] = rnd[i] }
        return format(b)
    }

    /// Never generate an id ≤ `id` afterwards, even if the clock has gone backwards since (a restored outbox after a
    /// restart). Never lowers the generator. The counter is saturated so the next id in that millisecond rolls over to
    /// the following one. A non-v7 `id` is ignored.
    public static func floor(_ id: String) {
        guard let ms = millisOfOrNil(id) else { return }
        floorMillis(ms)
    }

    /// `floor` by a timestamp: every later id sorts after any id whose timestamp is `ms`.
    public static func floorMillis(_ ms: Int64) {
        lock.withLock {
            if ms >= lastMs {
                lastMs = ms
                counter = 0xfff
            }
        }
    }

    /// Unix milliseconds encoded in a UUIDv7, or nil when `id` is not a version-7 UUID.
    public static func millisOfOrNil(_ id: String) -> Int64? {
        guard isUuid(id) else { return nil }
        let u = Array(id.utf8)
        guard u[14] == UInt8(ascii: "7") else { return nil }
        switch u[19] {
        case UInt8(ascii: "8"), UInt8(ascii: "9"), UInt8(ascii: "a"), UInt8(ascii: "b"),
             UInt8(ascii: "A"), UInt8(ascii: "B"):
            break
        default:
            return nil
        }
        var v: Int64 = 0
        for i in 0..<13 where i != 8 { v = (v << 4) | Int64(hexValue(u[i])) }
        return v
    }

    /// Name-based UUIDv5 (RFC 9562 §5.5) over the raw bytes `name`. Throws when `namespace` is not a UUID.
    public static func uuidv5(namespace: String, name: [UInt8]) throws(IdError) -> String {
        var sha1 = Insecure.SHA1()
        sha1.update(data: try bytes(namespace))
        sha1.update(data: name)
        var b = Array(sha1.finalize().prefix(16))
        b[6] = (b[6] & 0x0f) | 0x50
        b[8] = (b[8] & 0x3f) | 0x80
        return format(b)
    }

    /// Name-based UUIDv5 over the UTF-8 bytes of `name`.
    public static func uuidv5(namespace: String, name: String) throws(IdError) -> String {
        try uuidv5(namespace: namespace, name: Array(name.utf8))
    }

    /// True for a UUID string in the 8-4-4-4-12 hex form (any case).
    public static func isUuid(_ s: String) -> Bool {
        let u = s.utf8
        guard u.count == 36 else { return false }
        for (i, ch) in u.enumerated() {
            if i == 8 || i == 13 || i == 18 || i == 23 {
                if ch != UInt8(ascii: "-") { return false }
            } else if hexValue(ch) < 0 {
                return false
            }
        }
        return true
    }

    /// The 16 raw bytes of a UUID string.
    public static func bytes(_ uuid: String) throws(IdError) -> [UInt8] {
        guard isUuid(uuid) else { throw IdError.invalidUuid(uuid) }
        let u = Array(uuid.utf8)
        var out = [UInt8](repeating: 0, count: 16)
        var j = 0
        var i = 0
        while j < 16 {
            if u[i] == UInt8(ascii: "-") { i += 1 }
            out[j] = UInt8(hexValue(u[i]) << 4 | hexValue(u[i + 1]))
            j += 1
            i += 2
        }
        return out
    }

    private static func hexValue(_ c: UInt8) -> Int {
        switch c {
        case UInt8(ascii: "0")...UInt8(ascii: "9"): Int(c - UInt8(ascii: "0"))
        case UInt8(ascii: "a")...UInt8(ascii: "f"): Int(c - UInt8(ascii: "a")) + 10
        case UInt8(ascii: "A")...UInt8(ascii: "F"): Int(c - UInt8(ascii: "A")) + 10
        default: -1
        }
    }

    private static func format(_ b: [UInt8]) -> String {
        var s = [UInt8]()
        s.reserveCapacity(36)
        for i in 0..<16 {
            if i == 4 || i == 6 || i == 8 || i == 10 { s.append(UInt8(ascii: "-")) }
            s.append(hex[Int(b[i] >> 4)])
            s.append(hex[Int(b[i] & 0x0f)])
        }
        return String(decoding: s, as: UTF8.self)
    }

    /// Test-only: forget the monotonic state so tests do not depend on each other.
    static func resetForTest() {
        lock.withLock {
            lastMs = -1
            counter = 0
        }
    }
}

/// A malformed id handed to `Ids`.
public enum IdError: Error, Equatable, Sendable {
    case invalidUuid(String)
}
