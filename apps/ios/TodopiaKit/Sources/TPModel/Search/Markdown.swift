// Port of apps/android/model/src/main/kotlin/com/todopia/model/search/Markdown.kt
// web/src/lib/search/markdown.ts.
//
// Markdown reduced to plain text for the search index (spec M4a §7.2): a small own function, no markdown library. Not a
// parser: it drops the markup that would otherwise become search terms (markers, link targets) and keeps every word the
// user wrote. The patterns run on `NSRegularExpression` (ICU, the engine Android runs them on, over UTF-16 as
// JavaScript). `WS` / `NWS` spell JavaScript's `\s` / `\S` out (ICU's `\s` lacks U+000B and U+FEFF), and `[0-9]` is
// JavaScript's `\d` (ICU's and Android's match every Unicode digit: the web is the reference). Each pattern runs only
// when its line holds the character it needs (a guard that changes no result), so a plain description costs no regex.
import Foundation

private let ws = "[\\t\\n\\u000B\\f\\r \\u00A0\\u1680\\u2000-\\u200A\\u2028\\u2029\\u202F\\u205F\\u3000\\uFEFF]"
private let nws = "[^\\t\\n\\u000B\\f\\r \\u00A0\\u1680\\u2000-\\u200A\\u2028\\u2029\\u202F\\u205F\\u3000\\uFEFF]"

/// A pattern of this file; a literal that does not compile is a programmer error caught by the first test.
private func regex(_ pattern: String) -> NSRegularExpression {
    do {
        return try NSRegularExpression(pattern: pattern)
    } catch {
        preconditionFailure("invalid pattern \(pattern): \(error)")
    }
}

private let fence = regex("^\(ws)*(```|~~~)")
private let rule = regex("^\(ws)*([-*_=])(\(ws)*\\1){2,}\(ws)*$")
private let blockMarker = regex("^\(ws)*(?:(?:>\(ws)*)+|#{1,6}\(ws)+|(?:[-*+]|[0-9]+[.)])\(ws)+(?:\\[[ xX]\\]\(ws)+)?)+")
private let escape = regex("\\\\([\\\\`*_{}\\[\\]()#+\\-.!|>~<])")
private let codeSpan = regex("`+([^`]+?)`+")
private let imageInline = regex("!\\[([^\\]]*)\\]\\([^)]*\\)")
private let imageRef = regex("!\\[([^\\]]*)\\]\\[[^\\]]*\\]")
private let linkInline = regex("\\[([^\\]]*)\\]\\([^)]*\\)")
private let linkRef = regex("\\[([^\\]]+)\\]\\[[^\\]]*\\]")
// Word characters in any script: `привет_мир_тест` is one word, not emphasis.
private let stars = regex("(?<![\\p{L}\\p{N}_*])\\*{1,3}(?=\(nws))([^*]+?)(?<=\(nws))\\*{1,3}(?![\\p{L}\\p{N}_*])")
private let underscores = regex("(?<![\\p{L}\\p{N}_])_{1,3}(?=\(nws))([^_]+?)(?<=\(nws))_{1,3}(?![\\p{L}\\p{N}_])")
private let strike = regex("~~(?=\(nws))(.+?)(?<=\(nws))~~")
private let stashed = regex("\u{E000}([0-9]+)\u{E001}")
private let entity = regex("&(?:#([0-9]+)|#[xX]([0-9a-fA-F]+)|(amp|lt|gt|quot|apos));")

private let entities = ["amp": "&", "lt": "<", "gt": ">", "quot": "\"", "apos": "'"]

/// `s` with every match of `re` replaced by `with(match, s)` (the text of a capture group via `group`).
private func replacing(_ re: NSRegularExpression, in s: String, _ with: (NSTextCheckingResult, NSString) -> String) -> String {
    let ns = s as NSString
    let matches = re.matches(in: s, range: NSRange(location: 0, length: ns.length))
    if matches.isEmpty { return s }
    var out = ""
    var last = 0
    for m in matches {
        out += ns.substring(with: NSRange(location: last, length: m.range.location - last))
        out += with(m, ns)
        last = m.range.location + m.range.length
    }
    out += ns.substring(from: last)
    return out
}

/// `s` with every match of `re` replaced by its first group (`"$1"`).
private func firstGroup(_ re: NSRegularExpression, in s: String) -> String {
    replacing(re, in: s) { m, ns in group(m, 1, ns) ?? "" }
}

/// The text of group `i` of `m`; nil when it did not take part.
private func group(_ m: NSTextCheckingResult, _ i: Int, _ ns: NSString) -> String? {
    let r = m.range(at: i)
    return r.location == NSNotFound ? nil : ns.substring(with: r)
}

private func matchesAnywhere(_ re: NSRegularExpression, _ s: String) -> Bool {
    re.firstMatch(in: s, range: NSRange(location: 0, length: (s as NSString).length)) != nil
}

/// The first non-white-space unit of a line (where a fence, a rule or a block marker starts), nil for a blank line.
private func firstNonSpace(_ s: String) -> UInt16? { s.utf16.first { !jsSpace($0) } }

// The editor stores & < > as named entities and a leading space or tab as a numeric one; left alone they would index as
// the terms `amp`, `lt`, `32`. One pass, so `&amp;lt;` decodes to `&lt;` and not further. Unknown names and invalid code
// points stay as written.
private func decodeEntities(_ s: String) -> String {
    if !s.utf8.contains(UInt8(ascii: "&")) { return s }
    return replacing(entity, in: s) { m, ns in
        if let name = group(m, 3, ns) { return entities[name] ?? ns.substring(with: m.range) }
        let cp = group(m, 1, ns).map { UInt32($0) } ?? group(m, 2, ns).map { UInt32($0, radix: 16) }
        if let cp = cp ?? nil, cp > 0, cp <= 0x10FFFF, !(0xD800...0xDFFF).contains(cp), let scalar = Unicode.Scalar(cp) {
            return String(Character(scalar))
        }
        return ns.substring(with: m.range)
    }
}

/// `s` split on `\r?\n` (JavaScript's `split(/\r?\n/)`: an empty text is one empty line).
private func lines(_ s: String) -> [Substring] {
    var out: [Substring] = []
    var start = s.startIndex
    var i = s.utf8.startIndex
    let u = s.utf8
    while i < u.endIndex {
        if u[i] == UInt8(ascii: "\n") {
            var end = i
            if end > start, u[u.index(before: end)] == UInt8(ascii: "\r") { end = u.index(before: end) }
            out.append(s[start..<end])
            start = u.index(after: i)
        }
        i = u.index(after: i)
    }
    out.append(s[start...])
    return out
}

/// Runs of JavaScript white space collapsed to one space, the ends trimmed (`replace(/\s+/g, " ").trim()`).
private func collapseSpaces(_ s: String) -> String {
    var out = String.UnicodeScalarView()
    var pending = false
    for c in s.unicodeScalars {
        if c.value <= 0xFFFF && jsSpace(UInt16(c.value)) {
            pending = !out.isEmpty
            continue
        }
        if pending {
            out.append(" ")
            pending = false
        }
        out.append(c)
    }
    return String(out)
}

/// Plain text of a markdown description: heading, list and quote markers dropped, link and image text kept without the
/// URL, emphasis and code markers dropped, code text kept, whitespace collapsed, the entities the editor writes decoded.
/// Text that merely looks like HTML stays as it is.
public func plainText(_ md: String) -> String {
    var stash: [String] = []
    func keep(_ s: String) -> String {
        stash.append(s)
        return "\u{E000}\(stash.count - 1)\u{E001}"
    }
    var out: [String] = []
    var fenced = false
    for line in lines(md) {
        let raw = String(line)
        let lead = firstNonSpace(raw)
        if lead == 0x60 || lead == 0x7E, matchesAnywhere(fence, raw) { // ` or ~
            fenced.toggle()
            continue
        }
        if fenced {
            out.append(keep(raw))
            continue
        }
        if let lead, "-*_=".utf16.contains(lead), matchesAnywhere(rule, raw) { continue }
        var s = raw
        if let lead, ">#-*+0123456789".utf16.contains(lead) { s = firstGroupless(blockMarker, in: s) }
        // protected first, so nothing below touches them: backslash escapes and code spans
        let u = s.utf8
        if u.contains(UInt8(ascii: "\\")) { s = replacing(escape, in: s) { m, ns in keep(group(m, 1, ns) ?? "") } }
        if u.contains(UInt8(ascii: "`")) { s = replacing(codeSpan, in: s) { m, ns in keep(group(m, 1, ns) ?? "") } }
        if s.utf8.contains(UInt8(ascii: "[")) {
            s = firstGroup(imageInline, in: s)
            s = firstGroup(imageRef, in: s)
            s = firstGroup(linkInline, in: s)
            s = firstGroup(linkRef, in: s)
        }
        if s.utf8.contains(UInt8(ascii: "*")) { s = firstGroup(stars, in: s) }
        if s.utf8.contains(UInt8(ascii: "_")) { s = firstGroup(underscores, in: s) }
        if s.utf8.contains(UInt8(ascii: "~")) { s = firstGroup(strike, in: s) }
        out.append(s)
    }
    var restored = out.joined(separator: " ")
    if !stash.isEmpty {
        restored = replacing(stashed, in: restored) { m, ns in
            group(m, 1, ns).flatMap { Int($0) }.flatMap { $0 < stash.count ? stash[$0] : nil } ?? ns.substring(with: m.range)
        }
    }
    return collapseSpaces(decodeEntities(restored))
}

/// `s` with the first match of `re` (anchored at the start) removed.
private func firstGroupless(_ re: NSRegularExpression, in s: String) -> String {
    let ns = s as NSString
    guard let m = re.firstMatch(in: s, range: NSRange(location: 0, length: ns.length)) else { return s }
    return ns.replacingCharacters(in: m.range, with: "")
}
