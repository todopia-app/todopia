// Port of apps/android/feature/calendar/src/main/kotlin/com/todopia/feature/calendar/data/TitleCase.kt
import Foundation

/// A title shown in Title Case (the synced `title_case`, display only: the stored title is never rewritten), as the
/// web's CSS `text-transform: capitalize`: the first letter of every word upper-cased, the rest as typed.
nonisolated func titleCase(_ s: String) -> String {
    var out = ""
    out.reserveCapacity(s.utf8.count)
    var start = true
    for c in s {
        if c.isWhitespace {
            start = true
            out.append(c)
        } else if start && c.isLetter {
            start = false
            // Kotlin's `Character.toTitleCase` is the simple mapping: "ǆ" → "ǅ", while a letter whose title case is
            // two letters ("ß" → "Ss") stays as typed.
            let title = c.unicodeScalars.count == 1 ? c.unicodeScalars.first!.properties.titlecaseMapping : String(c)
            if title.count == 1 { out += title } else { out.append(c) }
        } else {
            if c.isLetter || c.isNumber { start = false }
            out.append(c)
        }
    }
    return out
}
