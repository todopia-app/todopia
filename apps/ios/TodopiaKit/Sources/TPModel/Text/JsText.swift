// Port of apps/android/model/src/main/kotlin/com/todopia/model/text/JsText.kt
// The white space of JavaScript's `String.prototype.trim()` and regex `\s`, which the web's text cleaners use
// (cleanTitle, cleanName, cleanTagName, normalizeMotto): the ported rules keep its exact set so a title trims the same on
// every client. They work on Unicode scalars (JS trims UTF-16 code units; every one of these is a single BMP unit), never
// on Characters: a space followed by a combining mark is one Character but two scalars, and JS trims the space.

/// ECMAScript WhiteSpace and LineTerminator: TAB..CR, space, NBSP, U+1680, U+2000..U+200A, U+2028/9, U+202F, U+205F,
/// U+3000, BOM.
@inline(__always)
func isJsSpace(_ c: Unicode.Scalar) -> Bool {
    switch c.value {
    case 0x09...0x0D, 0x20, 0xA0, 0x1680, 0x2000...0x200A, 0x2028, 0x2029, 0x202F, 0x205F, 0x3000, 0xFEFF: true
    default: false
    }
}

/// Go's `unicode.IsSpace` (what the server trims and rejects in a tag name): JS `\s` plus U+0085 (NEL).
@inline(__always)
func isGoSpace(_ c: Unicode.Scalar) -> Bool { isJsSpace(c) || c.value == 0x85 }

extension String {
    /// The string without its leading and trailing scalars for which `space` holds (and, with `dropNul`, without every
    /// U+0000: PostgreSQL text cannot hold one). One pass; the string itself when nothing changes.
    func trimmedScalars(dropNul: Bool = false, leading: Bool = true, _ space: (Unicode.Scalar) -> Bool) -> String {
        let scalars = unicodeScalars
        var start = scalars.startIndex
        var end = scalars.endIndex
        func skip(_ c: Unicode.Scalar) -> Bool { space(c) || (dropNul && c.value == 0) }
        if leading { while start < end, skip(scalars[start]) { start = scalars.index(after: start) } }
        while start < end {
            let before = scalars.index(before: end)
            if !skip(scalars[before]) { break }
            end = before
        }
        let slice = scalars[start..<end]
        if !dropNul || !slice.contains(where: { $0.value == 0 }) {
            return start == scalars.startIndex && end == scalars.endIndex ? self : String(slice)
        }
        var out = String.UnicodeScalarView()
        for c in slice where c.value != 0 { out.append(c) }
        return String(out)
    }

    /// `trim()` as JavaScript does it.
    func trimJs() -> String { trimmedScalars(isJsSpace) }

    /// `trimEnd()` as JavaScript does it.
    func trimEndJs() -> String { trimmedScalars(leading: false, isJsSpace) }

    /// The number of code points (Kotlin's `codePointCount`, Go's runes).
    var codePointCount: Int { unicodeScalars.count }
}
