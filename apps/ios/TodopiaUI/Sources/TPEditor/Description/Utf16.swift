// The Kotlin string model the description's ports are written in: a text is UTF-16 code units (Kotlin's `Char`, and
// `NSString` / `UITextView` offsets), classified unit by unit as the JDK does, and matched by ICU regular expressions
// (`NSRegularExpression`, the same flavour as `java.util.regex` for the patterns used here: every `\s` and `\d` is
// spelled out as the JDK's ASCII class). Pure: no UIKit.
import Foundation

/// A text as UTF-16 code units, indexed like a Kotlin `String`.
nonisolated struct U16: Hashable, Sendable {
    let units: [UInt16]

    init(_ s: String) { units = Array(s.utf16) }

    init(units: [UInt16]) { self.units = units }

    init(_ slice: ArraySlice<UInt16>) { units = Array(slice) }

    var count: Int { units.count }

    var isEmpty: Bool { units.isEmpty }

    subscript(i: Int) -> UInt16 { units[i] }

    /// Kotlin's `getOrNull`.
    func at(_ i: Int) -> UInt16? { i >= 0 && i < units.count ? units[i] : nil }

    /// `substring(a, b)` (clamped to the text).
    func sub(_ a: Int, _ b: Int) -> U16 {
        let lo = max(0, min(a, units.count))
        let hi = max(lo, min(b, units.count))
        return U16(units[lo..<hi])
    }

    func sub(from a: Int) -> U16 { sub(a, units.count) }

    var string: String { String(decoding: units, as: UTF16.self) }

    func string(_ a: Int, _ b: Int) -> String { sub(a, b).string }

    /// `startsWith(prefix, at)`.
    func starts(_ prefix: String, at i: Int) -> Bool {
        let p = Array(prefix.utf16)
        guard i >= 0, i + p.count <= units.count else { return false }
        for k in 0..<p.count where units[i + k] != p[k] { return false }
        return true
    }

    /// `indexOf(needle, from)`; -1 when absent.
    func index(of needle: String, from: Int) -> Int {
        let p = Array(needle.utf16)
        guard !p.isEmpty else { return max(0, min(from, units.count)) }
        var i = max(0, from)
        while i + p.count <= units.count {
            if units[i] == p[0], starts(needle, at: i) { return i }
            i += 1
        }
        return -1
    }

    func index(of unit: UInt16, from: Int) -> Int {
        var i = max(0, from)
        while i < units.count {
            if units[i] == unit { return i }
            i += 1
        }
        return -1
    }

    /// `trim()`: JDK whitespace off both ends.
    func trimmed() -> U16 {
        var a = 0
        var b = units.count
        while a < b && isWs(units[a]) { a += 1 }
        while b > a && isWs(units[b - 1]) { b -= 1 }
        return sub(a, b)
    }

    func trimStart() -> U16 {
        var a = 0
        while a < units.count && isWs(units[a]) { a += 1 }
        return sub(from: a)
    }

    /// `trimEnd(chars)`.
    func trimEnd(_ chars: String) -> U16 {
        let set = Set(chars.utf16)
        var b = units.count
        while b > 0 && set.contains(units[b - 1]) { b -= 1 }
        return sub(0, b)
    }

    /// `trim(chars)`.
    func trim(_ chars: String) -> U16 {
        let set = Set(chars.utf16)
        var a = 0
        var b = units.count
        while a < b && set.contains(units[a]) { a += 1 }
        while b > a && set.contains(units[b - 1]) { b -= 1 }
        return sub(a, b)
    }

    /// `isBlank()`.
    var isBlank: Bool { units.allSatisfy(isWs) }

    func ends(with suffix: String) -> Bool {
        let p = Array(suffix.utf16)
        return p.count <= units.count && starts(suffix, at: units.count - p.count)
    }

    /// `split("\n")` (keeps empty pieces, as Kotlin does).
    func lines() -> [U16] {
        var out: [U16] = []
        var start = 0
        for (i, u) in units.enumerated() where u == nl {
            out.append(sub(start, i))
            start = i + 1
        }
        out.append(sub(from: start))
        return out
    }
}

nonisolated let nl: UInt16 = 0x0A

/// The unit of an ASCII character literal.
nonisolated func u(_ c: Character) -> UInt16 {
    guard let v = c.utf16.first, c.utf16.count == 1 else { preconditionFailure("not one UTF-16 unit: \(c)") }
    return v
}

/// Kotlin's `Char.isWhitespace()`: the JDK's `isWhitespace` or `isSpaceChar` (separators, NBSP included).
nonisolated func isWs(_ c: UInt16) -> Bool {
    if c == 0x20 || (c >= 0x09 && c <= 0x0D) || (c >= 0x1C && c <= 0x1F) { return true }
    if c < 0x80 { return false }
    guard let s = Unicode.Scalar(c) else { return false }
    switch s.properties.generalCategory {
    case .spaceSeparator, .lineSeparator, .paragraphSeparator: return true
    default: return false
    }
}

/// Kotlin's `Char.isLetterOrDigit()`: a letter (L*) or a decimal digit (Nd); a lone surrogate is neither.
nonisolated func isLetterOrDigit(_ c: UInt16) -> Bool {
    if c < 0x80 {
        return (c >= 0x30 && c <= 0x39) || (c >= 0x41 && c <= 0x5A) || (c >= 0x61 && c <= 0x7A)
    }
    guard let s = Unicode.Scalar(c) else { return false }
    switch s.properties.generalCategory {
    case .uppercaseLetter, .lowercaseLetter, .titlecaseLetter, .modifierLetter, .otherLetter, .decimalNumber: return true
    default: return false
    }
}

nonisolated func isDigit(_ c: UInt16) -> Bool { c >= 0x30 && c <= 0x39 }

/// A compiled pattern with Kotlin's `Regex` calls. Patterns are literals of this module: one that does not compile is
/// a programmer error.
nonisolated struct RX: @unchecked Sendable {
    // NSRegularExpression is immutable and documented thread-safe.
    private let find: NSRegularExpression
    private let entire: NSRegularExpression

    init(_ pattern: String) {
        do {
            find = try NSRegularExpression(pattern: pattern)
            entire = try NSRegularExpression(pattern: "\\A(?:" + pattern + ")\\z")
        } catch {
            preconditionFailure("bad pattern \(pattern): \(error)")
        }
    }

    /// `matches(s)`: the whole text.
    func matches(_ s: String) -> Bool { matchEntire(s) != nil }

    func matchEntire(_ s: String) -> RXMatch? {
        let ns = s as NSString
        return entire.firstMatch(in: s, range: NSRange(location: 0, length: ns.length)).map { RXMatch(ns, $0) }
    }

    /// `find(s, from)`.
    func first(_ s: String, from: Int = 0) -> RXMatch? {
        let ns = s as NSString
        guard from <= ns.length else { return nil }
        return find.firstMatch(in: s, range: NSRange(location: from, length: ns.length - from)).map { RXMatch(ns, $0) }
    }

    func contains(_ s: String) -> Bool { first(s) != nil }

    func all(_ s: String) -> [RXMatch] {
        let ns = s as NSString
        return find.matches(in: s, range: NSRange(location: 0, length: ns.length)).map { RXMatch(ns, $0) }
    }

    /// `replace(s) { m -> … }`.
    func replace(_ s: String, _ transform: (RXMatch) -> String) -> String {
        let ns = s as NSString
        var out = ""
        var last = 0
        for m in find.matches(in: s, range: NSRange(location: 0, length: ns.length)) {
            out += ns.substring(with: NSRange(location: last, length: m.range.location - last))
            out += transform(RXMatch(ns, m))
            last = m.range.location + m.range.length
        }
        out += ns.substring(from: last)
        return out
    }
}

/// One match: UTF-16 ranges, as Kotlin's `MatchResult`.
nonisolated struct RXMatch {
    private let ns: NSString
    private let result: NSTextCheckingResult

    init(_ ns: NSString, _ result: NSTextCheckingResult) {
        self.ns = ns
        self.result = result
    }

    /// The whole match's first unit and its end (exclusive).
    var start: Int { result.range.location }
    var end: Int { result.range.location + result.range.length }
    var value: String { ns.substring(with: result.range) }
    var length: Int { result.range.length }

    /// Group `i`, nil when it did not take part (Kotlin's `groups[i]`).
    func group(_ i: Int) -> String? {
        let r = result.range(at: i)
        return r.location == NSNotFound ? nil : ns.substring(with: r)
    }

    /// `groupValues[i]`: "" when the group did not take part.
    func groupValue(_ i: Int) -> String { group(i) ?? "" }
}
