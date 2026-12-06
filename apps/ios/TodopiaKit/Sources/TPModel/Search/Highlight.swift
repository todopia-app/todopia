// Port of apps/android/model/src/main/kotlin/com/todopia/model/search/Highlight.kt
// web/src/lib/search/highlight.ts.

/// A `[start, end)` range of the original text, in UTF-16 code units (as on the web and Android; a view maps it with
/// `String.Index(utf16Offset:in:)`). Kotlin's `TextRange`: the SDK's Foundation has a type of that name.
public struct MatchRange: Hashable, Sendable {
    public let start: Int
    public let end: Int

    public init(_ start: Int, _ end: Int) {
        self.start = start
        self.end = end
    }
}

/// A window of a description around the first match, with the matched words inside it.
public struct Snippet: Hashable, Sendable {
    public let text: String
    public let ranges: [MatchRange]

    public init(text: String, ranges: [MatchRange]) {
        self.text = text
        self.ranges = ranges
    }
}

/// Whether `text` has at least one searchable word (a term the index would keep).
public func hasTerms(_ text: String) -> Bool {
    var scan = WordScanner(Array(text.utf16))
    while scan.advance() { if !normalize(scan.word).isEmpty { return true } }
    return false
}

/// The ranges of the words of `text` whose normalized form is one of `terms` (the index's matched terms). Ranges index
/// the ORIGINAL text, whole words: a decomposed character or `ё` never splits one.
public func markTerms<C: Collection>(_ text: String, _ terms: C) -> [MatchRange] where C.Element == String {
    if terms.isEmpty || text.isEmpty { return [] }
    let wanted = Set(terms)
    var out: [MatchRange] = []
    var scan = WordScanner(Array(text.utf16))
    while scan.advance() { if wanted.contains(normalize(scan.word)) { out.append(MatchRange(scan.start, scan.end)) } }
    return out
}

private let ellipsis: UInt16 = 0x2026

/// How far before the first match a snippet may start.
private let leadUnits = 30

@inline(__always)
private func isSpaceAt(_ u: [UInt16], _ i: Int) -> Bool { i < 0 || i >= u.count || jsSpace(u[i]) }

/// `end` would cut a surrogate pair or part a combining mark from its base letter.
private func splits(_ u: [UInt16], _ end: Int) -> Bool {
    if end >= u.count { return false }
    let c = u[end]
    if c >= 0xDC00 && c < 0xE000 { return true }
    if c < 0x300 { return false }
    guard let s = Unicode.Scalar(UInt32(c)) else { return false }
    switch s.properties.generalCategory {
    case .nonspacingMark, .spacingMark, .enclosingMark: return true
    default: return false
    }
}

/// About `width` UTF-16 units of `text` around the first matched word: starting at a word boundary at most 30 units
/// before it, `…` where the text is cut (counted in the width), with the ranges of the matched words inside it. Line
/// breaks become spaces (one for one, so no range moves). Scanning stops once the window is filled, so a long
/// description costs no more than a short one. Nil when no word matches. A match longer than the window gets no range.
public func snippet<C: Collection>(_ text: String, _ terms: C, width: Int = 90) -> Snippet? where C.Element == String {
    if terms.isEmpty { return nil }
    let wanted = Set(terms)
    let u = Array(text.utf16)
    var scan = WordScanner(u)
    var bound = Int.max

    func nextMatch() -> MatchRange? {
        while scan.advance() {
            if scan.start >= bound { return nil }
            if wanted.contains(normalize(scan.word)) { return MatchRange(scan.start, scan.end) }
        }
        return nil
    }

    guard let first = nextMatch() else { return nil }
    var start = max(0, first.start - leadUnits)
    // move forward to the start of a word (never past the match)
    while start > 0 && start < first.start && !(isSpaceAt(u, start - 1) && !isSpaceAt(u, start)) { start += 1 }
    let leadLength = start > 0 ? 1 : 0

    var end = min(u.count, start + width - leadLength)
    if end < u.count {
        end = min(u.count, start + width - leadLength - 1)
        // back up to a word boundary, but keep the first match whole
        var cut = end
        while cut > first.end && !isSpaceAt(u, cut) { cut -= 1 }
        if cut > first.end { end = cut }
        while end > first.end && splits(u, end) { end -= 1 }
    }
    let trail = end < u.count
    bound = end

    var body: [UInt16] = []
    body.reserveCapacity(max(0, end - start) + 2)
    if leadLength > 0 { body.append(ellipsis) }
    var i = start
    while i < end {
        body.append(jsSpace(u[i]) ? 0x20 : u[i])
        i += 1
    }
    while body.count > leadLength && body[body.count - 1] == 0x20 { body.removeLast() }
    let bodyLength = body.count - leadLength
    if trail { body.append(ellipsis) }

    var ranges: [MatchRange] = []
    var m: MatchRange? = first
    while let r = m {
        if r.start >= start && r.end <= start + bodyLength {
            ranges.append(MatchRange(r.start - start + leadLength, r.end - start + leadLength))
        }
        m = nextMatch()
    }
    return Snippet(text: String(decoding: body, as: UTF16.self), ranges: ranges)
}
