// Folded headings in the description's field, read-only and while it is edited (owner 2026-11-28, after the web's
// `widgets/editor/folds.ts`): a heading of level 1–3 with something under it has a chevron; a press folds the lines
// under it up to the next heading of its level or higher. A fold is a view of this device (`HeadingFolds`, keyed by
// `foldKeys`): the Markdown and the saved text never change. While the text is edited the folds follow it: a folded
// heading whose text is edited stays folded under its new key (the line is carried over, `carriedFolds`); a heading
// deleted or turned into another block drops its fold; a caret or selection that lands in a folded section unfolds what
// hides it (`unfolded`), so no edit is ever made out of sight. Pure.
import Foundation

/// A heading that folds: its line, level and fold key.
nonisolated struct FoldHeading: Hashable, Sendable {
    let line: Int
    let level: Int
    let key: String
}

/// The headings of `doc` that fold (level 1–3, outside quotes, code and tables), in order, with their keys (read by the
/// analysis, `LiveDoc.foldHeads`).
nonisolated func foldHeadings(_ doc: LiveDoc) -> [FoldHeading] { doc.foldHeads }

/// The folds a view shows: which lines a folded heading hides, and every foldable heading's key.
nonisolated struct LiveFolds: Equatable, Sendable {
    var hidden: Set<Int> = []
    /// Foldable headings (something under them to fold), shown: line → (key, folded).
    var headings: [Int: (key: String, folded: Bool)] = [:]

    static func == (a: LiveFolds, b: LiveFolds) -> Bool {
        a.hidden == b.hidden && a.headings.mapValues(\.key) == b.headings.mapValues(\.key)
            && a.headings.mapValues(\.folded) == b.headings.mapValues(\.folded)
    }

    /// The folds of `doc` with the headings `folded` (fold keys, `Folds.swift`).
    static func of(_ doc: LiveDoc, folded: Set<String>, heads: [FoldHeading]? = nil) -> LiveFolds {
        let heads = heads ?? foldHeadings(doc)
        var out = LiveFolds()
        for (k, h) in heads.enumerated() {
            // Something to fold: a non-blank line before the next heading of its level or higher, or a deeper heading.
            let next = heads[(k + 1)...].first { $0.level <= h.level }
            let end = next?.line ?? doc.lineCount
            let below = (h.line + 1)..<max(h.line + 1, end)
            let nextDeeper = k + 1 < heads.count && heads[k + 1].level > h.level
            guard below.contains(where: { !doc.isBlank($0) }) || nextDeeper else { continue }
            out.headings[h.line] = (h.key, folded.contains(h.key))
        }
        // A folded heading hides what follows up to the next heading of its level or higher.
        var hiding = 0
        var levelAt: [Int: Int] = [:]
        for h in heads { levelAt[h.line] = h.level }
        for i in 0..<doc.lineCount {
            let level = levelAt[i] ?? 0
            if hiding > 0 && level > 0 && level <= hiding { hiding = 0 }
            if hiding > 0 {
                out.hidden.insert(i)
                continue
            }
            if level > 0, out.headings[i]?.folded == true { hiding = level }
        }
        // A folded heading inside a hidden section is hidden: no chevron.
        for i in out.hidden { out.headings[i] = nil }
        return out
    }

    /// The lines heading `line` folds: up to the next heading of its level or higher.
    static func section(_ doc: LiveDoc, of line: Int, heads: [FoldHeading]? = nil) -> Range<Int> {
        let heads = heads ?? foldHeadings(doc)
        guard let h = heads.first(where: { $0.line == line }) else { return (line + 1)..<(line + 1) }
        let end = heads.first { $0.line > line && $0.level <= h.level }?.line ?? doc.lineCount
        return (line + 1)..<max(line + 1, end)
    }
}

/// `folded` carried from the text of `old` to the text of `new` (an edit): a folded heading keeps its fold on the line it
/// moved to, under that line's key (an edited heading's new name); one no longer a heading there (deleted, turned into
/// another block) drops it. Lines are matched as the field restyles them: the lines before and after the edit by their
/// place, an edited line by its place when the edit kept the number of lines, else by its text.
nonisolated func carriedFolds(from old: LiveDoc, to new: LiveDoc, _ folded: Set<String>) -> Set<String> {
    guard !folded.isEmpty else { return folded }
    let o = old.lineTexts
    let n = new.lineTexts
    var top = 0
    while top < o.count && top < n.count && o[top] == n[top] { top += 1 }
    var bottom = 0
    while bottom < o.count - top && bottom < n.count - top && o[o.count - 1 - bottom] == n[n.count - 1 - bottom] {
        bottom += 1
    }
    let newKeys = Dictionary(foldHeadings(new).map { ($0.line, $0.key) }, uniquingKeysWith: { a, _ in a })
    var out = Set<String>()
    for h in foldHeadings(old) where folded.contains(h.key) {
        let l = h.line
        var m: Int?
        if l < top {
            m = l
        } else if l >= o.count - bottom {
            m = l + n.count - o.count
        } else if o.count == n.count {
            m = l
        } else {
            m = (top..<(n.count - bottom)).first { n[$0] == o[l] }
        }
        if let m, let key = newKeys[m] { out.insert(key) }
    }
    return out
}

/// `folded` without the folds that hide any of `lines` (a caret or a selection there), nested ones included.
nonisolated func unfolded(_ doc: LiveDoc, _ folded: Set<String>, lines: ClosedRange<Int>, heads: [FoldHeading]? = nil) -> Set<String> {
    guard !folded.isEmpty else { return folded }
    let heads = heads ?? foldHeadings(doc)
    var keys = folded
    while true {
        let folds = LiveFolds.of(doc, folded: keys, heads: heads)
        let hiddenHere = lines.filter { folds.hidden.contains($0) }
        if hiddenHere.isEmpty { return keys }
        for l in hiddenHere {
            // The folded headings above the line whose sections hold it.
            var least = heads.first { $0.line == l }?.level ?? Int.max
            for h in heads.reversed() where h.line < l {
                if h.level < least {
                    keys.remove(h.key)
                    least = h.level
                }
            }
        }
    }
}
