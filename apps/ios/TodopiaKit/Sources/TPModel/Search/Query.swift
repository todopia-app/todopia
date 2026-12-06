// Port of apps/android/model/src/main/kotlin/com/todopia/model/search/Query.kt
// web/src/lib/search/query.ts.

/// Zero-width space, non-joiner, joiner, word joiner and the byte-order mark: tag names may contain them, so neither a
/// query nor a name is compared with them.
@inline(__always)
private func isZeroWidth(_ c: Unicode.Scalar) -> Bool {
    switch c.value {
    case 0x200B...0x200D, 0x2060, 0xFEFF: true
    default: false
    }
}

private func withoutZeroWidth(_ s: String) -> String {
    if !s.unicodeScalars.contains(where: isZeroWidth) { return s }
    var out = String.UnicodeScalarView()
    for c in s.unicodeScalars where !isZeroWidth(c) { out.append(c) }
    return String(out)
}

/// The text of a name or token as tags are compared: normalized, zero-width characters removed.
private func tagKey(_ s: String) -> String { normalize(withoutZeroWidth(s)) }

/// Whether `s` starts with `prefix`, code unit by code unit (Kotlin's `startsWith`; Swift's `hasPrefix` compares
/// Characters, so a prefix ending inside a grapheme would not match).
@inline(__always)
func hasUnitPrefix(_ s: String, _ prefix: String) -> Bool { s.utf8.starts(with: prefix.utf8) }

/// A search string split into its text and its `#tag` tokens.
public struct ParsedQuery: Hashable, Sendable {
    public let text: String
    public let tagTokens: [String]

    public init(text: String, tagTokens: [String]) {
        self.text = text
        self.tagTokens = tagTokens
    }
}

/// Splits a search string into its text and its `#tag` tokens (spec M4b §6.3). A token is a whitespace-separated word
/// that starts with `#` and has characters after it; it is normalized (zero-width characters removed). A lone `#` is
/// dropped. The rest, joined by single spaces, is the text.
public func parseQuery(_ q: String) -> ParsedQuery {
    var text: [Substring] = []
    var tagTokens: [String] = []
    let s = withoutZeroWidth(q)
    // Every JavaScript white space character is a single UTF-16 unit and a single scalar.
    for word in s.unicodeScalars.split(whereSeparator: { $0.value <= 0xFFFF && jsSpace(UInt16($0.value)) }) {
        if word.first != "#" {
            text.append(Substring(word))
        } else if word.count > 1 {
            tagTokens.append(tagKey(String(word.dropFirst())))
        }
    }
    return ParsedQuery(text: text.joined(separator: " "), tagTokens: tagTokens)
}

/// A live tag as the matcher reads it.
public struct TagName: Hashable, Sendable {
    public let id: String
    public let name: String

    public init(_ id: String, _ name: String) {
        self.id = id
        self.name = name
    }
}

/// Per token, the ids of the given (live) tags whose normalized name starts with it (spec M4b A15: `#deep` finds "deep
/// work"); nil when a token matches no tag. No tokens, no groups.
public func matchTags(_ tokens: [String], _ tags: [TagName]) -> [[String]]? {
    if tokens.isEmpty { return [] }
    let keys = tags.map { ($0.id, tagKey($0.name)) }
    var groups: [[String]] = []
    for token in tokens {
        let ids = keys.filter { hasUnitPrefix($0.1, token) }.map(\.0)
        if ids.isEmpty { return nil }
        groups.append(ids)
    }
    return groups
}
