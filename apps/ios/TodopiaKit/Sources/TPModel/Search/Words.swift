// Port of apps/android/model/src/main/kotlin/com/todopia/model/search/Words.kt
// The index's tokenizer: MiniSearch's default `SPACE_OR_PUNCTUATION` (`[\n\r\p{Z}\p{P}]+`) and the web's WORD regex of
// web/src/lib/search/highlight.ts, without a regex. Positions are UTF-16 code units of the original text, as on the
// web and Android (a `MatchRange` maps to a `String.Index` with `String.Index(utf16Offset:in:)`).

/// JavaScript's `\s` on one UTF-16 code unit: the characters a regex treats as white space.
@inline(__always)
func jsSpace(_ c: UInt16) -> Bool {
    switch c {
    case 0x09...0x0D, 0x20, 0xA0, 0x1680, 0x2000...0x200A, 0x2028, 0x2029, 0x202F, 0x205F, 0x3000, 0xFEFF: true
    default: false
    }
}

@inline(__always)
private func separatorCategory(_ s: Unicode.Scalar) -> Bool {
    switch s.properties.generalCategory {
    case .spaceSeparator, .lineSeparator, .paragraphSeparator, .connectorPunctuation, .dashPunctuation,
         .openPunctuation, .closePunctuation, .initialPunctuation, .finalPunctuation, .otherPunctuation:
        true
    default:
        false
    }
}

/// `isSeparator` of each ASCII code point, read once from the Unicode tables (the hot path of every tokenizer pass).
private let asciiSeparators: [Bool] = (0..<128).map { (cp: Int) -> Bool in
    if cp == 0x0A || cp == 0x0D { return true }
    // Every value below 128 is a scalar.
    guard let s = Unicode.Scalar(UInt32(cp)) else { return false }
    return separatorCategory(s)
}

/// A separator of the tokenizer: a line break, a separator (`\p{Z}`) or a punctuation (`\p{P}`) character. A lone
/// surrogate (no scalar) is none, as Java's `Character.getType` says.
@inline(__always)
func isSeparator(_ cp: UInt32) -> Bool {
    if cp < 0x80 { return asciiSeparators[Int(cp)] }
    guard let s = Unicode.Scalar(cp) else { return false }
    return separatorCategory(s)
}

@inline(__always)
func isSeparator(_ s: Unicode.Scalar) -> Bool { isSeparator(s.value) }

/// `text.split(SPACE_OR_PUNCTUATION)`: the pieces between runs of separators, an empty piece first when the text starts
/// with a separator and last when it ends with one (`""` is one empty piece), as JavaScript's `split` gives.
func tokenize(_ text: String) -> [String] {
    var out: [String] = []
    let scalars = text.unicodeScalars
    let end = scalars.endIndex
    var tokenStart = scalars.startIndex
    var i = tokenStart
    while i < end {
        if !isSeparator(scalars[i]) {
            i = scalars.index(after: i)
            continue
        }
        out.append(String(scalars[tokenStart..<i]))
        while i < end, isSeparator(scalars[i]) { i = scalars.index(after: i) }
        tokenStart = i
    }
    out.append(String(scalars[tokenStart..<end]))
    return out
}

/// The code point at UTF-16 offset `i` and its width in units (an unpaired surrogate is its own unit).
@inline(__always)
func codePoint(_ u: [UInt16], _ i: Int) -> (cp: UInt32, width: Int) {
    let c = u[i]
    if c >= 0xD800, c < 0xDC00, i + 1 < u.count {
        let d = u[i + 1]
        if d >= 0xDC00, d < 0xE000 { return (0x10000 + ((UInt32(c) - 0xD800) << 10) + (UInt32(d) - 0xDC00), 2) }
    }
    return (UInt32(c), 1)
}

/// The text of UTF-16 units `start..<end`.
@inline(__always)
func text(_ u: [UInt16], _ start: Int, _ end: Int) -> String { String(decoding: u[start..<end], as: UTF16.self) }

/// Walks the words of a text (maximal runs of non-separator characters): `start` and `end` of the current one, UTF-16
/// offsets.
struct WordScanner {
    let units: [UInt16]
    private var pos: Int
    private(set) var start = 0
    private(set) var end = 0

    init(_ units: [UInt16], from: Int = 0) {
        self.units = units
        pos = from
    }

    /// Moves to the next word; false at the end of the text.
    mutating func advance() -> Bool {
        let n = units.count
        while pos < n {
            let (cp, w) = codePoint(units, pos)
            if !isSeparator(cp) { break }
            pos += w
        }
        if pos >= n { return false }
        start = pos
        while pos < n {
            let (cp, w) = codePoint(units, pos)
            if isSeparator(cp) { break }
            pos += w
        }
        end = pos
        return true
    }

    /// The current word.
    var word: String { text(units, start, end) }
}
