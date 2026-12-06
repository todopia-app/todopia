// Port of apps/android/model/src/main/kotlin/com/todopia/model/search/Normalize.kt
// web/src/lib/search/normalize.ts.
import Foundation

private let rootLocale = Locale(identifier: "")

@inline(__always)
private func isMark(_ s: Unicode.Scalar) -> Bool {
    switch s.properties.generalCategory {
    case .nonspacingMark, .spacingMark, .enclosingMark: true
    default: false
    }
}

/// Lower case, NFD, combining marks removed (`ё` = `е`, `й` = `и`, `é` = `e`). One normalization for everything the
/// index and the `#tag` matcher compare, so a term means the same on both sides. An ASCII string skips the NFD pass (it
/// has no marks to remove). The lower case is the root locale's full mapping with its context rules (a final `Σ` is
/// `ς`), as JavaScript's `toLowerCase` and Java's `lowercase(Locale.ROOT)`; Swift's `lowercased()` maps scalar by scalar
/// and has no final sigma.
public func normalize(_ s: String) -> String {
    var ascii = true
    var upper = false
    for b in s.utf8 {
        if b >= 0x80 {
            ascii = false
            break
        }
        if b >= 0x41 && b <= 0x5A { upper = true }
    }
    if ascii { return upper ? s.lowercased() : s }
    let decomposed = s.lowercased(with: rootLocale).decomposedStringWithCanonicalMapping
    var out = String.UnicodeScalarView()
    for c in decomposed.unicodeScalars where !isMark(c) { out.append(c) }
    return String(out)
}
