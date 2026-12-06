// Port of apps/android/feature/editor/src/main/kotlin/com/todopia/feature/editor/description/MarkdownEdits.kt
// Formatting edits of the description's Markdown source: the formatting bar's buttons and the list helper of Return, as
// pure functions from the text and the selection to the changes that make the edit and the selection after it. They
// write the dialect the web's TipTap editor writes (web/src/lib/widgets/editor/corpus): `# ` headings 1-3, `**bold**`,
// `*italic*`, `~~struck~~`, `` `code` ``, `- ` bullets, `1. ` numbers, `- [ ] ` task items, `> ` quotes,
// `[label](url)` links, a nested item indented to its parent's content column (2 under `- `, 3 under `1. `). Offsets
// are UTF-16 units (Kotlin's, and `UITextView`'s `NSRange`). Every function reads the lines the selection touches (and
// their neighbours), never the whole text.
import Foundation

/// A selection: `start` is the anchor, `end` the caret (Compose's `TextRange`); either order.
nonisolated struct TextSel: Hashable, Sendable {
    let start: Int
    let end: Int

    init(_ start: Int, _ end: Int) {
        self.start = start
        self.end = end
    }

    init(_ caret: Int) { self.init(caret, caret) }

    var min: Int { Swift.min(start, end) }
    var max: Int { Swift.max(start, end) }
    var collapsed: Bool { start == end }

    /// The `NSRange` a text view takes.
    var nsRange: NSRange { NSRange(location: min, length: max - min) }
}

/// One replacement of `[start, end)` of the source by `text`.
nonisolated struct Change: Hashable, Sendable {
    let start: Int
    let end: Int
    let text: String

    init(_ start: Int, _ end: Int, _ text: String) {
        self.start = start
        self.end = end
        self.text = text
    }
}

/// An edit: `changes` in ascending, non-overlapping order, and the selection once they are applied.
nonisolated struct TextEdit: Hashable, Sendable {
    let changes: [Change]
    let selection: TextSel

    func apply(to source: String) -> String {
        let out = NSMutableString(string: source)
        for c in changes.reversed() {
            out.replaceCharacters(in: NSRange(location: c.start, length: c.end - c.start), with: c.text)
        }
        return out as String
    }
}

/// Where offset `o` of the source lands after `changes` (ascending). An offset at an insertion point or at the start of
/// a replaced range goes after the new text when `after`, else before it; one inside a replaced range goes to its end
/// (`after`) or its start.
nonisolated func mapOffset(_ o: Int, _ changes: [Change], after: Bool) -> Int {
    var d = 0
    for c in changes {
        let inserted = c.text.utf16.count
        if c.start == o && c.end == o {
            if after { d += inserted } else { return o + d }
        } else if c.end <= o && c.start < o {
            d += inserted - (c.end - c.start)
        } else if c.start > o || (c.start == o && !after) {
            return o + d
        } else {
            return c.start + d + (after ? inserted : 0)
        }
    }
    return o + d
}

nonisolated private func editOf(
    _ changes: [Change], _ start: Int, _ end: Int, startAfter: Bool = true, endAfter: Bool = false
) -> TextEdit {
    TextEdit(
        changes: changes,
        selection: TextSel(mapOffset(start, changes, after: startAfter), mapOffset(end, changes, after: endAfter))
    )
}

// MARK: - Lines

nonisolated enum BlockKind: Hashable, Sendable {
    case paragraph, heading, quote, bullet, ordered, task
}

/// One line of the source: `[start, end)` without its `\n`; its indent (`[start, indentEnd)`, `indent` columns wide);
/// its block marker (`[indentEnd, contentStart)`: `## `, `> `, `- `, `1. `, `- [ ] `); a list marker ends at `markerEnd`
/// (a task's box is its content, for the nesting column).
nonisolated struct MdLine: Hashable, Sendable {
    let start: Int
    let end: Int
    let indent: Int
    let indentEnd: Int
    let markerEnd: Int
    let contentStart: Int
    let kind: BlockKind
    var level = 0
    var bullet: UInt16 = 0x2D
    var number = 0
    var delimiter: UInt16 = 0x2E

    var isItem: Bool { kind == .bullet || kind == .ordered || kind == .task }

    /// The column a child item is indented to.
    var contentColumn: Int { indent + (markerEnd - indentEnd) }

    func isBlank(_ text: U16) -> Bool {
        kind == .paragraph && (start..<end).allSatisfy { isWs(text[$0]) }
    }
}

nonisolated private let leadRX = RX(
    "^([ \\t]*)(?:(#{1,6})[ \\t]+|(>)[ \\t]?|([-*+])([ \\t]+)\\[[ xX]\\][ \\t]+|([-*+])[ \\t]+|([0-9]{1,9})([.)])[ \\t]+)"
)
nonisolated private let tabColumns = 4

nonisolated private func lineStartOf(_ text: U16, _ offset: Int) -> Int {
    var i = Swift.max(0, Swift.min(offset, text.count))
    while i > 0 && text[i - 1] != nl { i -= 1 }
    return i
}

nonisolated private func lineEndOf(_ text: U16, _ offset: Int) -> Int {
    var i = Swift.max(0, Swift.min(offset, text.count))
    while i < text.count && text[i] != nl { i += 1 }
    return i
}

/// The line that holds `offset`.
nonisolated func lineAt(_ text: U16, _ offset: Int) -> MdLine {
    let start = lineStartOf(text, offset)
    return parseLine(text, start, lineEndOf(text, start))
}

/// The line `[start, end)` of `text` (no `\n` in it) as the bar reads it.
nonisolated func parseLine(_ text: U16, _ start: Int, _ end: Int) -> MdLine {
    let line = text.sub(start, end)
    let s = line.string
    var indent = 0
    var k = 0
    while k < line.count && (line[k] == u(" ") || line[k] == u("\t")) {
        indent += line[k] == u("\t") ? tabColumns : 1
        k += 1
    }
    let indentEnd = start + k
    guard let m = leadRX.first(s), !ruleRX.matches(s) else {
        return MdLine(
            start: start, end: end, indent: indent, indentEnd: indentEnd, markerEnd: indentEnd,
            contentStart: indentEnd, kind: .paragraph
        )
    }
    let contentStart = start + m.end
    if let hashes = m.group(2) {
        var l = MdLine(
            start: start, end: end, indent: indent, indentEnd: indentEnd, markerEnd: contentStart,
            contentStart: contentStart, kind: .heading
        )
        l.level = hashes.utf16.count
        return l
    }
    if m.group(3) != nil {
        return MdLine(
            start: start, end: end, indent: indent, indentEnd: indentEnd, markerEnd: contentStart,
            contentStart: contentStart, kind: .quote
        )
    }
    if let b = m.group(4), let gap = m.group(5) {
        var l = MdLine(
            start: start, end: end, indent: indent, indentEnd: indentEnd, markerEnd: indentEnd + 1 + gap.utf16.count,
            contentStart: contentStart, kind: .task
        )
        l.bullet = b.utf16.first ?? 0x2D
        return l
    }
    if let b = m.group(6) {
        var l = MdLine(
            start: start, end: end, indent: indent, indentEnd: indentEnd, markerEnd: contentStart,
            contentStart: contentStart, kind: .bullet
        )
        l.bullet = b.utf16.first ?? 0x2D
        return l
    }
    var l = MdLine(
        start: start, end: end, indent: indent, indentEnd: indentEnd, markerEnd: contentStart,
        contentStart: contentStart, kind: .ordered
    )
    l.number = Int(m.groupValue(7)) ?? 0
    l.delimiter = m.groupValue(8).utf16.first ?? 0x2E
    return l
}

/// The line before `line`, or nil on the first one.
nonisolated private func previousLine(_ text: U16, _ line: MdLine) -> MdLine? {
    line.start == 0 ? nil : lineAt(text, line.start - 1)
}

/// The line after `line`, or nil on the last one.
nonisolated private func nextLine(_ text: U16, _ line: MdLine) -> MdLine? {
    line.end >= text.count ? nil : lineAt(text, line.end + 1)
}

/// The lines `sel` touches: a selection that ends at a line's start does not touch that line.
nonisolated func touchedLines(_ text: U16, _ sel: TextSel) -> [MdLine] {
    let last = !sel.collapsed && sel.max > 0 && text[sel.max - 1] == nl ? sel.max - 1 : sel.max
    var out: [MdLine] = []
    var line = lineAt(text, sel.min)
    while true {
        out.append(line)
        if line.end >= last || line.end >= text.count { break }
        line = lineAt(text, line.end + 1)
    }
    return out
}

/// The lines a block edit changes: blank ones are skipped when the selection spans several.
nonisolated private func blockLines(_ text: U16, _ sel: TextSel) -> [MdLine] {
    let lines = touchedLines(text, sel)
    if lines.count == 1 { return lines }
    let kept = lines.filter { !$0.isBlank(text) }
    return kept.isEmpty ? Array(lines.prefix(1)) : kept
}

/// Whether `line` is inside a fenced code block (an odd number of fences before it).
nonisolated private func inCodeBlock(_ text: U16, _ line: MdLine) -> Bool {
    var inside = false
    var i = 0
    while i < line.start {
        let end = lineEndOf(text, i)
        if fenceRX.contains(text.string(i, end)) { inside.toggle() }
        i = end + 1
    }
    return inside
}

// MARK: - Block formats

/// The block marker `kind` writes, after the line's indent (a list kind) or at its start.
nonisolated private func leadFor(_ kind: BlockKind, _ level: Int, _ number: Int) -> String {
    switch kind {
    case .paragraph: ""
    case .heading: String(repeating: "#", count: level) + " "
    case .quote: "> "
    case .bullet: "- "
    case .task: "- [ ] "
    case .ordered: "\(number). "
    }
}

nonisolated private func isList(_ kind: BlockKind) -> Bool { kind == .bullet || kind == .ordered || kind == .task }

/// Makes every line `sel` touches a `kind` block (`level` for a heading; a paragraph drops the marker and the indent).
nonisolated func setBlock(_ text: U16, _ sel: TextSel, _ kind: BlockKind, level: Int = 1) -> TextEdit {
    let lines = blockLines(text, sel)
    let first = lines[0]
    var number = 0
    if kind == .ordered, let p = previousLine(text, first), p.kind == .ordered, p.indent == first.indent {
        number = p.number
    }
    var changes: [Change] = []
    for line in lines {
        if line.kind == kind && (kind != .heading || line.level == level) && kind != .ordered { continue }
        // A list keeps an item's indent (its nesting); anything else starts at the margin.
        let from = isList(kind) && line.isItem ? line.indentEnd : line.start
        if kind == .ordered { number += 1 }
        let lead = leadFor(kind, level, number)
        if text.string(from, line.contentStart) != lead { changes.append(Change(from, line.contentStart, lead)) }
    }
    let edit = editOf(changes, sel.min, sel.max, startAfter: true, endAfter: true)
    // A collapsed caret stays collapsed.
    return sel.collapsed ? TextEdit(changes: changes, selection: TextSel(edit.selection.start)) : edit
}

/// The block button: on when every touched line is `kind` already (then the lines become paragraphs).
nonisolated func toggleBlock(_ text: U16, _ sel: TextSel, _ kind: BlockKind, level: Int = 1) -> TextEdit {
    let all = blockLines(text, sel).allSatisfy { $0.kind == kind && (kind != .heading || $0.level == level) }
    return setBlock(text, sel, all ? .paragraph : kind, level: level)
}

/// The largest heading level the bar writes (TipTap's `levels: [1, 2, 3]`).
nonisolated let maxHeading = 3

/// The heading button: paragraph → H1 → H2 → H3 → paragraph, after the first touched line.
nonisolated func cycleHeading(_ text: U16, _ sel: TextSel) -> TextEdit {
    let first = blockLines(text, sel)[0]
    let next = first.kind == .heading ? first.level + 1 : 1
    return next > maxHeading ? setBlock(text, sel, .paragraph) : setBlock(text, sel, .heading, level: next)
}

// MARK: - List nesting

/// The item above `line` at `indent` (the one it would nest under), or nil when it is the first of its list.
nonisolated private func previousSibling(_ text: U16, _ line: MdLine, indent: Int? = nil) -> MdLine? {
    let at = indent ?? line.indent
    var l = previousLine(text, line)
    while let c = l, c.isItem {
        if c.indent == at { return c }
        if c.indent < at { return nil }
        l = previousLine(text, c)
    }
    return nil
}

/// The item `line` is nested under, or nil at the top level.
nonisolated private func parentItem(_ text: U16, _ line: MdLine) -> MdLine? {
    var l = previousLine(text, line)
    while let c = l, c.isItem {
        if c.indent < line.indent { return c }
        l = previousLine(text, c)
    }
    return nil
}

/// The column the first item would move to, or nil when it cannot (not an item, the first of its list, the margin).
nonisolated private func nestTarget(_ text: U16, _ first: MdLine, deeper: Bool) -> Int? {
    if !first.isItem { return nil }
    if deeper { return previousSibling(text, first)?.contentColumn }
    if first.indent == 0 { return nil }
    return parentItem(text, first)?.indent ?? 0
}

/// Whether `nest` would change anything.
nonisolated func canNestItems(_ text: U16, _ sel: TextSel, deeper: Bool) -> Bool {
    nestTarget(text, lineAt(text, sel.min), deeper: deeper) != nil
}

/// Indent (`deeper`) or outdent the list items `sel` touches: the first goes under its previous sibling's content column
/// (or out to its parent's indent) and the others keep their place relative to it. A moved numbered item takes the
/// next number of its new list. Nil when the first touched line cannot move.
nonisolated func nest(_ text: U16, _ sel: TextSel, deeper: Bool) -> TextEdit? {
    let lines = touchedLines(text, sel)
    let first = lines[0]
    guard let target = nestTarget(text, first, deeper: deeper) else { return nil }
    let delta = target - first.indent
    // The last number given at each column, for the moved numbered items.
    var numbers: [Int: Int] = [:]
    var changes: [Change] = []
    for line in lines where line.isItem {
        let indent = Swift.max(line.indent + delta, 0)
        numbers = numbers.filter { $0.key <= indent }
        var lead = String(repeating: " ", count: indent)
        var end = line.indentEnd
        if line.kind == .ordered {
            let before = numbers[indent]
                ?? previousSibling(text, first, indent: indent).flatMap { $0.kind == .ordered ? $0.number : nil }
                ?? 0
            let n = before + 1
            numbers[indent] = n
            lead += String(n)
            end = line.indentEnd + String(line.number).utf16.count
        }
        changes.append(Change(line.start, end, lead))
    }
    return editOf(changes, sel.min, sel.max, startAfter: true, endAfter: true)
}

// MARK: - Return in a list

/// What a typed newline at `newline` (the `\n` already in `text`) does in a list item or a quote: the new line continues
/// it (`- `, `- [ ] `, the next number, `> `; the numbered items below are renumbered). Return on an empty item ends it:
/// a nested one moves out a level, a top-level one drops its marker (after an item or a quote a blank line stays
/// between, so the next line is not read as part of it). Nil when the line is no list item or quote, or is code.
nonisolated func continueList(_ text: U16, _ newline: Int) -> TextEdit? {
    let start = lineStartOf(text, newline)
    let line = parseLine(text, start, newline)
    if line.kind == .paragraph || line.kind == .heading { return nil }
    if inCodeBlock(text, line) { return nil }
    let rest = lineEndOf(text, newline + 1)
    let empty = (line.contentStart..<newline).allSatisfy { isWs(text[$0]) }
        && (newline + 1..<Swift.max(newline + 1, rest)).allSatisfy { isWs(text[$0]) }
    if empty {
        let drop = Change(newline, newline + 1, "")
        if line.isItem && line.indent > 0 {
            guard let out = nest(text, TextSel(line.start), deeper: false) else { return nil }
            let changes = out.changes + [drop]
            return TextEdit(changes: changes, selection: TextSel(mapOffset(newline + 1, changes, after: false)))
        }
        let before = previousLine(text, line)
        let keepBlank = before.map { $0.isItem || $0.kind == .quote } == true
        let changes = [Change(line.start, newline, "")] + (keepBlank ? [] : [drop])
        return TextEdit(changes: changes, selection: TextSel(mapOffset(newline + 1, changes, after: false)))
    }
    let indent = text.string(line.start, line.indentEnd)
    let bullet = String(decoding: [line.bullet], as: UTF16.self)
    let lead: String =
        switch line.kind {
        case .bullet: indent + bullet + " "
        case .task: indent + bullet + " [ ] "
        case .ordered: indent + String(line.number + 1) + String(decoding: [line.delimiter], as: UTF16.self) + " "
        default: text.string(line.start, line.contentStart)
        }
    var changes = [Change(newline + 1, newline + 1, lead)]
    if line.kind == .ordered {
        // The numbered siblings below follow the new item.
        var n = line.number + 1
        var next = nextLine(text, lineAt(text, newline + 1))
        while let c = next, c.isItem, c.indent >= line.indent {
            if c.indent == line.indent {
                if c.kind != .ordered { break }
                n += 1
                if c.number != n {
                    changes.append(Change(c.indentEnd, c.indentEnd + String(c.number).utf16.count, String(n)))
                }
            }
            next = nextLine(text, c)
        }
    }
    return TextEdit(changes: changes, selection: TextSel(newline + 1 + lead.utf16.count))
}

// MARK: - Tables

/// The web's `/table` item (`slash.ts`: `insertTable({ rows: 3, cols: 3 })`): an empty table of `columns` × `rows` (the
/// header row included) in the web's canonical form (`emptyTableMarkdown`), as a block of its own: on the caret's line
/// when it is blank, else after it, with a blank line between it and any text above or below; the caret in its first
/// header cell.
nonisolated func insertTable(_ text: U16, _ sel: TextSel, columns: Int = 3, rows: Int = 3) -> TextEdit {
    let table = emptyTableMarkdown(columns: columns, rows: rows)
    let line = lineAt(text, sel.max)
    let next = nextLine(text, line)
    let textBelow = next.map { !$0.isBlank(text) } == true
    if line.isBlank(text) {
        let textAbove = previousLine(text, line).map { !$0.isBlank(text) } == true
        let before = textAbove ? "\n" : ""
        let change = Change(line.start, line.end, before + table + (textBelow ? "\n" : ""))
        return TextEdit(changes: [change], selection: TextSel(line.start + before.utf16.count + 2))
    }
    let change = Change(line.end, line.end, "\n\n" + table + (textBelow ? "\n" : ""))
    return TextEdit(changes: [change], selection: TextSel(line.end + 4))
}

// MARK: - Inline marks

/// The inline marks of the bar, as TipTap writes them.
nonisolated enum Mark: String, CaseIterable, Sendable {
    case bold = "**"
    case italic = "*"
    case strike = "~~"
    case code = "`"

    var marker: String { rawValue }
}

nonisolated private let markChars = Set("*~`".utf16)

/// A run of text a mark applies to: its core `[coreStart, coreEnd)` and the marker characters around it
/// (`[leftStart, coreStart)`, `[coreEnd, rightEnd)`).
nonisolated private struct Span {
    let coreStart: Int
    let coreEnd: Int
    let leftStart: Int
    let rightEnd: Int
}

nonisolated private func spanOf(_ text: U16, _ line: MdLine, _ from: Int, _ to: Int) -> Span {
    let lo = Swift.min(line.contentStart, line.end)
    var a = Swift.max(lo, Swift.min(from, line.end))
    var b = Swift.max(lo, Swift.min(to, line.end))
    if a < b {
        while a < b && isWs(text[a]) { a += 1 }
        while b > a && isWs(text[b - 1]) { b -= 1 }
        // A selection that takes the markers in is the text inside them.
        while a < b && markChars.contains(text[a]) { a += 1 }
        while b > a && markChars.contains(text[b - 1]) { b -= 1 }
    } else {
        let p = a
        let word = { (i: Int) -> Bool in i >= lo && i < line.end && isLetterOrDigit(text[i]) }
        var left = p
        while left > lo && markChars.contains(text[left - 1]) { left -= 1 }
        var right = p
        while right < line.end && markChars.contains(text[right]) { right += 1 }
        if word(p - 1) && word(p) {
            a = p
            b = p
        } else if left < p && word(left - 1) {
            // The caret just after a formatted word's closing markers, or just before its opening ones.
            a = left
            b = left
        } else if right > p && word(right) {
            a = right
            b = right
        } else {
            return Span(coreStart: p, coreEnd: p, leftStart: left, rightEnd: right)
        }
        while word(a - 1) { a -= 1 }
        while word(b) { b += 1 }
    }
    var l = a
    while l > lo && markChars.contains(text[l - 1]) { l -= 1 }
    var r = b
    while r < line.end && markChars.contains(text[r]) { r += 1 }
    return Span(coreStart: a, coreEnd: b, leftStart: l, rightEnd: r)
}

nonisolated private func count(_ text: U16, _ from: Int, _ to: Int, _ c: UInt16) -> Int {
    (from..<Swift.max(from, to)).count { text[$0] == c }
}

nonisolated private func hasMark(_ text: U16, _ s: Span, _ mark: Mark) -> Bool {
    let c = mark.marker.utf16.first ?? 0
    let n = Swift.min(count(text, s.leftStart, s.coreStart, c), count(text, s.coreEnd, s.rightEnd, c))
    switch mark {
    case .bold, .strike: return n >= 2
    case .italic: return n == 1 || n >= 3
    case .code: return n >= 1
    }
}

/// The spans `sel` covers: one per touched line with text (the selection on one line: that part of it).
nonisolated private func spansOf(_ text: U16, _ sel: TextSel) -> [Span] {
    let lines = touchedLines(text, sel)
    if lines.count == 1 { return [spanOf(text, lines[0], sel.min, sel.max)] }
    return lines.map { spanOf(text, $0, Swift.max(sel.min, $0.start), Swift.min(sel.max, $0.end)) }
        .filter { $0.coreStart < $0.coreEnd }
}

/// Whether every span `sel` covers has `mark`.
nonisolated func hasMark(_ text: U16, _ sel: TextSel, _ mark: Mark) -> Bool {
    let spans = spansOf(text, sel)
    return !spans.isEmpty && spans.allSatisfy { hasMark(text, $0, mark) }
}

/// The mark buttons: wraps the selection (or the word under the caret, or nothing: a pair to type into) in `mark`, or
/// unwraps it when every part of it has the mark already. A selection over several lines is marked line by line.
nonisolated func toggleMark(_ text: U16, _ sel: TextSel, _ mark: Mark) -> TextEdit {
    let spans = spansOf(text, sel)
    if spans.isEmpty { return TextEdit(changes: [], selection: sel) }
    let on = spans.allSatisfy { hasMark(text, $0, mark) }
    let m = mark.marker
    let c = m.utf16.first ?? 0
    var changes: [Change] = []
    for s in spans {
        if on {
            // The marker characters nearest the text go (the outer ones may be another mark's).
            let take = mark == .italic ? 1 : m.utf16.count
            var left: [Int] = []
            var i = s.coreStart - 1
            while i >= s.leftStart && left.count < take {
                if text[i] == c { left.append(i) }
                i -= 1
            }
            var right: [Int] = []
            i = s.coreEnd
            while i < s.rightEnd && right.count < take {
                if text[i] == c { right.append(i) }
                i += 1
            }
            for k in left.reversed() { changes.append(Change(k, k + 1, "")) }
            for k in right { changes.append(Change(k, k + 1, "")) }
        } else if !hasMark(text, s, mark) {
            if s.coreStart == s.coreEnd {
                changes.append(Change(s.coreStart, s.coreStart, m + m))
            } else {
                changes.append(Change(s.coreStart, s.coreStart, m))
                changes.append(Change(s.coreEnd, s.coreEnd, m))
            }
        }
    }
    // A stable sort by start (Kotlin's `sortBy`).
    changes = changes.enumerated().sorted { ($0.element.start, $0.offset) < ($1.element.start, $1.offset) }
        .map(\.element)
    let only = spans.count == 1 ? spans[0] : nil
    if let only, !on, only.coreStart == only.coreEnd {
        // A pair to type into: the caret between its halves.
        return TextEdit(changes: changes, selection: TextSel(only.coreStart + m.utf16.count))
    }
    if sel.collapsed, let only {
        // The caret keeps its place in the word, or before or after its markers.
        return TextEdit(
            changes: changes, selection: TextSel(mapOffset(sel.start, changes, after: sel.start > only.coreStart))
        )
    }
    return editOf(changes, spans[0].coreStart, spans[spans.count - 1].coreEnd)
}

// MARK: - Links

nonisolated private let linkRX = RX("\\[([^\\]\\n]*)]\\(([^)\(jsSInClass)]*)(?:[ \\t]+\"[^\"\\n]*\")?\\)")
nonisolated private let urlRX = RX("^(https?://|mailto:)[^\(jsSInClass)]+$")

/// The URL placeholder of a new link (selected, so a paste replaces it).
nonisolated let linkPlaceholder = "https://"

/// The `[label](url)` `sel` lies in: its range in the text and its label, or nil.
nonisolated private func linkAt(_ text: U16, _ sel: TextSel) -> (start: Int, end: Int, label: String)? {
    let line = lineAt(text, sel.min)
    if sel.max > line.end { return nil }
    let s = text.sub(line.start, line.end)
    for m in linkRX.all(s.string) {
        let a = line.start + m.start
        let b = line.start + m.end
        let image = m.start > 0 && s[m.start - 1] == u("!")
        if !image && a <= sel.min && sel.max <= b && !(sel.collapsed && (sel.min == a || sel.min == b)) {
            return (a, b, m.groupValue(1))
        }
    }
    return nil
}

/// Whether `sel` lies in a link.
nonisolated func inLink(_ text: U16, _ sel: TextSel) -> Bool { linkAt(text, sel) != nil }

/// The link button: in a link it leaves the label as plain text; on a selection (or the word under the caret) it makes
/// `[text](https://)` with the URL placeholder selected (a URL becomes its own label); on nothing it makes
/// `[](https://)` with the caret in the label.
nonisolated func toggleLink(_ text: U16, _ sel: TextSel) -> TextEdit {
    if let hit = linkAt(text, sel) {
        return TextEdit(
            changes: [Change(hit.start, hit.end, hit.label)],
            selection: TextSel(hit.start, hit.start + hit.label.utf16.count)
        )
    }
    let line = lineAt(text, sel.min)
    let s = spanOf(text, line, sel.min, Swift.min(sel.max, line.end))
    let a = s.coreStart
    let b = s.coreEnd
    if a == b { return TextEdit(changes: [Change(a, a, "[](\(linkPlaceholder))")], selection: TextSel(a + 1)) }
    let core = text.string(a, b)
    if urlRX.matches(core) {
        return TextEdit(changes: [Change(a, b, "[\(core)](\(core))")], selection: TextSel(a + 1, a + 1 + core.utf16.count))
    }
    let url = b + 1 + 2
    return TextEdit(
        changes: [Change(a, a, "["), Change(b, b, "](\(linkPlaceholder))")],
        selection: TextSel(url, url + linkPlaceholder.utf16.count)
    )
}

// MARK: - The bar's state

/// What the caret's line and selection are, for the bar's buttons. `heading` is 0 off a heading.
nonisolated struct FormatState: Hashable, Sendable {
    var block: BlockKind = .paragraph
    var heading = 0
    var bold = false
    var italic = false
    var strike = false
    var code = false
    var link = false
    var canIndent = false
    var canOutdent = false
}

/// The bar's state at `sel`: reads the touched lines only.
nonisolated func formatState(_ text: U16, _ sel: TextSel) -> FormatState {
    let line = lineAt(text, sel.min)
    return FormatState(
        block: line.kind,
        heading: line.kind == .heading ? line.level : 0,
        bold: hasMark(text, sel, .bold),
        italic: hasMark(text, sel, .italic),
        strike: hasMark(text, sel, .strike),
        code: hasMark(text, sel, .code),
        link: inLink(text, sel),
        canIndent: canNestItems(text, sel, deeper: true),
        canOutdent: canNestItems(text, sel, deeper: false)
    )
}
