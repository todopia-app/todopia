// Port of apps/android/feature/editor/src/main/kotlin/com/todopia/feature/editor/description/LiveMarkdown.kt, grown into
// the look of the web's TipTap editor (owner 2026-11-28 on the iPhone: "Markdown editing is still broken"; the web's
// `widgets/editor/MarkdownEditor.svelte` is the target): what each line of the Markdown source looks like, as ranges of
// styles. Pure (no UIKit): `LiveMarkdownField.swift` turns the ranges into text attributes and glyphs, which never
// change the text, so an offset of the source is an offset of what is shown and the stored text is the source, byte
// for byte.
//
// Nothing of the Markdown syntax is seen, as in TipTap: a line's block marker and indent (`## `, `> `, `- `, `- [ ] `,
// `1. `) are its prefix and inline markers (`**`, `*`, `~~`, `` ` ``, a link's brackets and target, a backslash, an
// HTML comment) are `marker`s; both have no glyphs. A list item's or a quote's room is a paragraph indent the field
// draws a bullet, the item's number (counted as the web counts it, not as written), a checkbox or the quote's bars in.
// The caret never rests in a prefix or inside a hidden marker (`LiveEditing.swift`). The reading rules are
// `Markdown.swift`'s and the bar's (`MarkdownEdits.swift` `parseLine`), extended to what TipTap reads: nested quotes
// holding headings and lists, lazy continuation lines of an item or a quote, entities shown decoded.
//
// Beyond the Kotlin: GFM tables (`MarkdownTables.swift`, as the web's editor has them). A table's rows keep their
// pipes as `tablePipe` ranges and its header cells are `tableHeader`; the delimiter row is `tableRule` (no ink, the
// field draws the grid). The field lines the columns up (`LiveMarkdownField.swift`).
//
// Lines are cached by their text: an edit reads again only the lines it changed; an analysis of an unchanged text (a
// caret move, a restyle) is the last one.
import Foundation
import TPModel

/// What a range looks like; `LiveMarkdownField.swift` maps each to attributes.
nonisolated enum LiveStyle: Hashable, Sendable {
    /// A block prefix (a heading's `## `, an item's indent and marker, a quote's `> `) or an HTML comment: no glyphs.
    case hidden
    /// An inline marker: `**`, `*`, `~~`, `` ` ``, a link's `[` and `](target)`, an escape's backslash. No glyphs.
    case marker
    /// An HTML entity (`&amp;`, `&#32;`): its first character shows the decoded scalar, the rest have no glyphs.
    case entity(UInt32)
    case bold, italic, strike, code, link
    /// An attachment reference's name.
    case chip
    /// A quote's text (muted).
    case quote
    /// A checked task item's text.
    case done
    /// A line in a fenced code block.
    case codeBlock
    /// A closed code block's fence line: no glyphs, a short line (the block's padding).
    case fence
    case heading1, heading2, heading3
    /// A thematic break (`---`): no glyphs, the field draws a line.
    case rule
    /// A table's pipe: no glyphs while the table is lined up, the field draws the column lines.
    case tablePipe
    /// A table's header cell.
    case tableHeader
    /// A table's delimiter row (`| --- | --- |`): no ink and no height, the field draws the header's line.
    case tableRule

    /// Whether the style's characters have no glyphs (`entity` keeps one).
    var isHidden: Bool {
        switch self {
        case .hidden, .marker, .fence, .rule, .tableRule: true
        default: false
        }
    }
}

/// `style` over `[start, end)` of a line.
nonisolated struct LiveRange: Hashable, Sendable {
    let start: Int
    let end: Int
    let style: LiveStyle
}

/// An inline mark's markers in its line (`open` before the text, `close` after it): what an edit keeps or drops whole.
nonisolated struct LiveSpan: Hashable, Sendable {
    let open: Range<Int>
    let close: Range<Int>

    var content: Range<Int> { open.upperBound..<close.lowerBound }
    var whole: Range<Int> { open.lowerBound..<close.upperBound }
}

/// Widths in ems of the field's text (the web's `ul, ol { padding-left: 1.25rem }`, a task's 18 px box and 8 px gap,
/// a quote's 2 px bar and 12 px padding, on its 15 px text). A nesting step:
nonisolated let indentEm: CGFloat = 1.25
nonisolated let taskGutterEm: CGFloat = 1.65
nonisolated let bulletGutterEm: CGFloat = 1.25
nonisolated let quoteGutterEm: CGFloat = 0.95
/// A digit of an ordered item's number, and the `.` with the gap after it.
nonisolated let digitEm: CGFloat = 0.6
nonisolated let orderedTailEm: CGFloat = 0.75
/// The most nesting steps an indent shows (the rendered view's).
nonisolated let maxLiveDepth = 6

/// A table row's role.
nonisolated enum LiveTableRole: Hashable, Sendable {
    case header, delimiter, body
}

/// One line's look, its offsets relative to its start: its block `kind` (inside its quotes; `quote` for a quoted
/// paragraph, `paragraph` for code, rules and tables), the prefix `[0, contentStart)` (empty: 0) with the list marker
/// from `indentEnd` (`indent` columns before it), a task's `box` (the character between `[` and `]`, -1 otherwise),
/// the `ranges` to style and the inline `spans`.
nonisolated struct LiveLine: Hashable, Sendable {
    let kind: BlockKind
    let level: Int
    let indentEnd: Int
    let contentStart: Int
    let box: Int
    let checked: Bool
    let ranges: [LiveRange]
    var spans: [LiveSpan] = []
    var indent = 0
    /// How many quotes the line is in (`> > text`: 2).
    var quoteLevel = 0
    /// The number an ordered item is written with.
    var number = 0
    /// The fence this line opens (```` ``` ```` or `~~~`) when it is read outside a code block, else nil.
    var opensFence: String?
    /// A thematic break.
    var isRule = false
    /// Whitespace only; holds an unescaped-or-not `|` (a table row's candidate).
    var isBlankLine = false
    var hasPipe = false
    /// A table row's role and its cells (set by the document: a row is a table's only with its neighbours).
    var tableRole: LiveTableRole?
    var tableRow: TableRow?

    var isItem: Bool { kind == .bullet || kind == .task || kind == .ordered }
}

/// A checklist line of a `LiveDoc`; offsets are the text's.
nonisolated struct LiveTask: Hashable, Sendable {
    let checked: Bool
    let line: Int
    /// The box's character (between `[` and `]`).
    let box: Int
    let markerStart: Int
    let contentStart: Int
}

/// The look of a whole text: its lines (`starts` their offsets), which of them are code, and its tables.
nonisolated final class LiveDoc: Sendable {
    let text: String
    let length: Int
    let starts: [Int]
    let lines: [LiveLine]
    /// Whether a line is in a fenced code block (its fences included).
    let code: [Bool]
    /// The code blocks as their first and last line, and whether each is closed.
    let codeBlocks: [ClosedRange<Int>]
    let closedBlocks: [Bool]
    /// A list item's nesting depth (0 elsewhere), counted as the rendered view counts it.
    let depth: [Int]
    /// The tables, in order; `tableOf` a line's table index (-1: none).
    let tables: [TableSpan]
    let tableOf: [Int]
    /// The line whose item or quote a line lazily continues (a paragraph line straight under it), else -1.
    let cont: [Int]
    /// An ordered item's number as shown (the list's first number counted on), 0 elsewhere.
    let ordinal: [Int]
    /// An item's gutter in ems (the room of its bullet, box or number), 0 elsewhere.
    let gutter: [CGFloat]
    /// Whether a line is whitespace only.
    let blank: [Bool]
    /// Each line's text (without its newline).
    let lineTexts: [String]
    /// The headings that fold (`LiveFolds.swift`), with their keys.
    let foldHeads: [FoldHeading]
    /// The code block a line is a fence of (its first line, or its last when closed), -1 otherwise.
    private let fences: [Int]
    /// The checklist lines, in order.
    let tasks: [LiveTask]

    init(
        text: String, length: Int, starts: [Int], lines: [LiveLine], code: [Bool], codeBlocks: [ClosedRange<Int>],
        closedBlocks: [Bool], depth: [Int], tables: [TableSpan], tableOf: [Int], cont: [Int], ordinal: [Int],
        gutter: [CGFloat], blank: [Bool], lineTexts: [String], headingNames: (String) -> String = { $0 }
    ) {
        self.text = text
        self.length = length
        self.starts = starts
        self.lines = lines
        self.code = code
        self.codeBlocks = codeBlocks
        self.closedBlocks = closedBlocks
        self.depth = depth
        self.tables = tables
        self.tableOf = tableOf
        self.cont = cont
        self.ordinal = ordinal
        self.gutter = gutter
        self.blank = blank
        self.lineTexts = lineTexts
        var fences = [Int](repeating: -1, count: starts.count)
        for (k, b) in codeBlocks.enumerated() {
            fences[b.lowerBound] = k
            if closedBlocks[k] { fences[b.upperBound] = k }
        }
        self.fences = fences
        // Headings of level 1–3 outside quotes, code and tables fold; a key is the level and the shown name.
        var heads: [(line: Int, level: Int, text: String)] = []
        for i in lines.indices where !code[i] && tableOf[i] < 0 && lines[i].kind == .heading && lines[i].quoteLevel == 0
            && (1...3).contains(lines[i].level) {
            let content = U16(lineTexts[i]).sub(from: lines[i].contentStart).trimmed().string
            heads.append((i, lines[i].level, headingNames(content)))
        }
        let keys = foldKeys(heads.map { ($0.level, $0.text) })
        foldHeads = heads.enumerated().map { FoldHeading(line: $1.line, level: $1.level, key: keys[$0]) }
        var tasks: [LiveTask] = []
        for i in lines.indices where !code[i] && lines[i].kind == .task && lines[i].box >= 0 {
            let l = lines[i]
            let s = starts[i]
            tasks.append(LiveTask(
                checked: l.checked, line: i, box: s + l.box, markerStart: s + l.indentEnd, contentStart: s + l.contentStart
            ))
        }
        self.tasks = tasks
    }

    var lineCount: Int { starts.count }

    func lineEnd(_ i: Int) -> Int { i + 1 < starts.count ? starts[i + 1] - 1 : length }

    /// The line that holds `offset`.
    func lineOf(_ offset: Int) -> Int {
        var lo = 0
        var hi = starts.count - 1
        while lo < hi {
            let mid = (lo + hi + 1) / 2
            if starts[mid] <= offset { lo = mid } else { hi = mid - 1 }
        }
        return lo
    }

    /// Whether line `i` is a list item.
    func isItem(_ i: Int) -> Bool { !code[i] && lines[i].isItem }

    /// Whether line `i` is blank (whitespace only) outside code.
    func isBlank(_ i: Int) -> Bool { !code[i] && blank[i] }

    /// The code block line `i` is a fence of (its first line, or its last when the block is closed), or nil.
    func fenceBlock(_ i: Int) -> Int? { fences[i] >= 0 ? fences[i] : nil }

    /// Whether line `i` is a closed code block's fence (drawn as the block's padding, never typed in).
    func isHiddenFence(_ i: Int) -> Bool {
        guard let k = fenceBlock(i) else { return false }
        return closedBlocks[k]
    }

    /// How many quotes line `i` shows (a lazy continuation shows its quote's).
    func quoteLevel(_ i: Int) -> Int {
        if code[i] { return 0 }
        if cont[i] >= 0 { return lines[cont[i]].quoteLevel }
        return lines[i].quoteLevel
    }

    /// The room of line `i`'s quotes, in ems.
    func lead(_ i: Int) -> CGFloat { CGFloat(quoteLevel(i)) * quoteGutterEm }

    /// Where line `i`'s first line starts, in ems: after its quotes and its nesting.
    func firstIndent(_ i: Int) -> CGFloat {
        if code[i] { return 0 }
        if cont[i] >= 0 { return hang(cont[i]) }
        return lead(i) + (lines[i].isItem ? CGFloat(depth[i]) * indentEm : 0)
    }

    /// Where line `i`'s content and wrapped lines start, in ems: under its content.
    func hang(_ i: Int) -> CGFloat {
        if code[i] { return 0 }
        if cont[i] >= 0 { return hang(cont[i]) }
        return firstIndent(i) + gutter[i]
    }

    /// The end of the prefix of line `i` (its content's start), or -1 when it has none.
    func prefixEnd(_ i: Int) -> Int {
        if code[i] { return -1 }
        if cont[i] >= 0 { return lines[i].indentEnd > 0 ? starts[i] + lines[i].indentEnd : -1 }
        return lines[i].contentStart == 0 ? -1 : starts[i] + lines[i].contentStart
    }

    /// Where line `i`'s content starts (after its prefix).
    func contentStart(_ i: Int) -> Int { max(prefixEnd(i), starts[i]) }

    /// The inline spans of line `i`, as offsets of the text.
    func spans(_ i: Int) -> [LiveSpan] {
        let s = starts[i]
        return lines[i].spans.map {
            LiveSpan(open: (s + $0.open.lowerBound)..<(s + $0.open.upperBound),
                     close: (s + $0.close.lowerBound)..<(s + $0.close.upperBound))
        }
    }

    /// Where a collapsed caret moved from `old` to `new` rests: out of a line's prefix, at its content's start, or (a
    /// step left from that start) at the end of the line above. Out of a table's delimiter row and a closed code block's
    /// fences (they have no text to type in): the next line when it came from above, else the end of the one above.
    func clampCaret(old: Int, new: Int) -> Int {
        let i = lineOf(new)
        if (lines[i].tableRole == .delimiter && !code[i]) || isHiddenFence(i) {
            let fromAbove = old < starts[i]
            let opening = isHiddenFence(i) && fenceBlock(i).map { codeBlocks[$0].lowerBound == i } == true
            // Into a block from above, or tapped on its opening fence: its first line; else out of it.
            if (fromAbove || (opening && old <= lineEnd(i))) && i + 1 < lineCount {
                return clampCaret(old: starts[i + 1] - 1, new: starts[i + 1])
            }
            return starts[i] > 0 ? starts[i] - 1 : (i + 1 < lineCount ? starts[i + 1] : 0)
        }
        let end = prefixEnd(i)
        if end < 0 || new >= end { return new }
        return old == end && new == end - 1 && starts[i] > 0 ? starts[i] - 1 : end
    }
}

/// What Backspace at the content's start of `line` does: a nested item moves out a level, any other block (a heading, a
/// quote, a top-level item) becomes a paragraph. The bar's own edits (`MarkdownEdits.swift`).
nonisolated func liftBlock(_ text: U16, _ line: MdLine) -> TextEdit {
    let at = TextSel(line.contentStart)
    if line.isItem && canNestItems(text, at, deeper: false), let out = nest(text, at, deeper: false) { return out }
    return setBlock(text, at, .paragraph)
}

/// The analyses of a field's text, with the line cache. Main thread only (the field's styling).
final class LiveMarkdown {
    private var cache: [String: LiveLine] = [:]
    private var tableCache: [String: LiveLine] = [:]
    private var codeLines: [Int: LiveLine] = [:]
    private var fenceLines: [Int: LiveLine] = [:]
    private var last: LiveDoc?
    private var lastUnits: [UInt16] = []
    private var lastRaw: [LiveLine] = []

    private var headingNameCache: [String: String] = [:]

    /// A heading's name as the web's `textContent` reads it (cached by its text).
    private func headingName(_ content: String) -> String {
        if let n = headingNameCache[content] { return n }
        if headingNameCache.count > 2000 { headingNameCache.removeAll() }
        let n = spanText(parseInline(content))
        headingNameCache[content] = n
        return n
    }

    /// How many lines the last new analysis read (not found in the cache).
    private(set) var parsed = 0

    // swiftlint:disable:next function_body_length cyclomatic_complexity
    func analyze(_ text: String) -> LiveDoc {
        if let last, last.text == text { return last }
        return analyze(units: Array(text.utf16), text: text)
    }

    /// The analysis of the text of `units` (`text` when the caller has it as a string).
    func analyze(units: [UInt16], text known: String? = nil) -> LiveDoc {
        if let last, last.length == units.count, lastUnits == units { return last }
        let all = U16(units: units)
        let text = known ?? all.string
        var reads = 0
        // Each line's text and its look read outside code: an edit reads again only the lines it changed (the text
        // before and after it is the last analysis', its lines shifted), a new text every line not in the cache.
        var starts: [Int]
        var keys: [String]
        var raw: [LiveLine]
        if let last, !lastRaw.isEmpty, lastUnits.count > 0 {
            let old = lastUnits
            let new = all.units
            var p = 0
            let most = min(old.count, new.count)
            while p < most && old[p] == new[p] { p += 1 }
            var q = 0
            while q < old.count - p && q < new.count - p && old[old.count - 1 - q] == new[new.count - 1 - q] { q += 1 }
            let delta = new.count - old.count
            let a = last.lineOf(p)
            let b = last.lineOf(old.count - q)
            let from = last.starts[a]
            let to = b + 1 < last.lineCount ? last.starts[b + 1] + delta : new.count + 1
            starts = Array(last.starts[0...a])
            var k = from
            while k < min(to, new.count) {
                if new[k] == nl && k + 1 < to { starts.append(k + 1) }
                k += 1
            }
            let changed = starts.count - a
            if b + 1 < last.lineCount { starts += last.starts[(b + 1)...].map { $0 + delta } }
            keys = Array(last.lineTexts[0..<a])
            raw = Array(lastRaw[0..<a])
            for i in a..<(a + changed) {
                let end = i + 1 < starts.count ? starts[i + 1] - 1 : new.count
                let key = all.string(starts[i], end)
                keys.append(key)
                if let l = cache[key] {
                    raw.append(l)
                } else {
                    let l = analyzeLine(key)
                    cache[key] = l
                    raw.append(l)
                    reads += 1
                }
            }
            if b + 1 < last.lineCount {
                keys += last.lineTexts[(b + 1)...]
                raw += lastRaw[(b + 1)...]
            }
        } else {
            starts = [0]
            for (i, c) in all.units.enumerated() where c == nl { starts.append(i + 1) }
            keys = []
            raw = []
            var next: [String: LiveLine] = [:]
            for i in 0..<starts.count {
                let end = i + 1 < starts.count ? starts[i + 1] - 1 : all.count
                let key = all.string(starts[i], end)
                keys.append(key)
                let l: LiveLine
                if let c = next[key] ?? cache[key] {
                    l = c
                } else {
                    l = analyzeLine(key)
                    reads += 1
                }
                next[key] = l
                raw.append(l)
            }
            cache = next
        }
        // The cache keeps what the text holds (with the lines an edit replaced, until the next whole read).
        if cache.count > 4 * max(keys.count, 64) { cache = Dictionary(zip(keys, raw), uniquingKeysWith: { a, _ in a }) }
        lastUnits = all.units
        lastRaw = raw
        let n = starts.count
        var lines: [LiveLine] = []
        lines.reserveCapacity(n)
        var code = [Bool](repeating: false, count: n)
        var blocks: [ClosedRange<Int>] = []
        var closed: [Bool] = []
        var fence: String?
        var blockStart = 0
        for i in 0..<n {
            let start = starts[i]
            let end = i + 1 < n ? starts[i + 1] - 1 : all.count
            if let f = fence {
                code[i] = true
                if closesFence(all, start, end, f) {
                    lines.append(fenceLine(end - start))
                    blocks.append(blockStart...i)
                    closed.append(true)
                    fence = nil
                } else {
                    lines.append(codeLine(end - start))
                }
                continue
            }
            let line = raw[i]
            if let f = line.opensFence {
                code[i] = true
                lines.append(fenceLine(end - start))
                fence = f
                blockStart = i
                continue
            }
            lines.append(line)
        }
        // An unclosed fence runs to the end, as the rendered view reads it; its opening line stays visible (it is being
        // typed: the closing fence comes with Return).
        if fence != nil {
            blocks.append(blockStart...(n - 1))
            closed.append(false)
            lines[blockStart] = codeLine(lines[blockStart].ranges.first?.end ?? 0)
        }

        // Tables: a header row, a delimiter row, then rows until a blank line or another block.
        var tables: [TableSpan] = []
        var tableOf = [Int](repeating: -1, count: n)
        var nextTables: [String: LiveLine] = [:]
        func endsTable(_ i: Int) -> Bool {
            code[i] || lines[i].isBlankLine || lines[i].kind != .paragraph || lines[i].isRule
        }
        var i = 0
        while i + 1 < n {
            guard !endsTable(i), !code[i + 1], lines[i].hasPipe, lines[i + 1].hasPipe,
                  let header = splitTableRow(U16(keys[i])), let aligns = tableDelimiter(U16(keys[i + 1])),
                  header.cells.count == aligns.count else {
                i += 1
                continue
            }
            var last = i + 1
            while last + 1 < n && !endsTable(last + 1) { last += 1 }
            let index = tables.count
            tables.append(TableSpan(header: i, last: last, aligns: aligns))
            for k in i...last {
                let role: LiveTableRole = k == i ? .header : k == i + 1 ? .delimiter : .body
                let tag = role == .header ? "h" : role == .delimiter ? "d" : "b"
                let key = tag + keys[k]
                let line: LiveLine
                if let l = nextTables[key] ?? tableCache[key] {
                    line = l
                } else {
                    line = analyzeTableRow(keys[k], role)
                    reads += 1
                }
                nextTables[key] = line
                lines[k] = line
                tableOf[k] = index
            }
            i = last + 1
        }

        // Nesting, lazy continuations and numbers, as the web reads the lines.
        let blanks = (0..<n).map { !code[$0] && lines[$0].isBlankLine }
        var depth = [Int](repeating: 0, count: n)
        var cont = [Int](repeating: -1, count: n)
        var ordinal = [Int](repeating: 0, count: n)
        var gutter = [CGFloat](repeating: 0, count: n)
        var runOf = [Int](repeating: -1, count: n)
        var runMax: [Int: Int] = [:]
        // The indents of the open list items (the rendered view's `parseMarkdown`), and per depth the last number given
        // and the line its run of numbers started on.
        var open: [Int] = []
        var lastNumber: [Int: (value: Int, run: Int)] = [:]
        var previous = -1
        for i in 0..<n {
            defer { previous = i }
            if code[i] || tableOf[i] >= 0 {
                open.removeAll()
                lastNumber.removeAll()
                continue
            }
            let line = lines[i]
            if blanks[i] { continue }
            if line.isItem {
                while let l = open.last, l >= line.indent { open.removeLast() }
                let d = min(open.count, maxLiveDepth)
                depth[i] = d
                open.append(line.indent)
                lastNumber = lastNumber.filter { $0.key <= d }
                switch line.kind {
                case .bullet: gutter[i] = bulletGutterEm
                case .task: gutter[i] = taskGutterEm
                default: break
                }
                if line.kind == .ordered {
                    let prev = lastNumber[d]
                    let value = prev.map { $0.value + 1 } ?? line.number
                    let run = prev?.run ?? i
                    ordinal[i] = value
                    runOf[i] = run
                    runMax[run] = max(runMax[run] ?? 0, value)
                    lastNumber[d] = (value, run)
                } else {
                    lastNumber[d] = nil
                }
                continue
            }
            // A paragraph line straight under an item or a quote (no blank line between) continues it.
            if line.kind == .paragraph, line.quoteLevel == 0, !line.isRule, previous >= 0, previous == i - 1,
               !code[previous], tableOf[previous] < 0, !blanks[previous],
               lines[previous].isItem || cont[previous] >= 0
               || (lines[previous].quoteLevel > 0 && lines[previous].kind != .heading) {
                cont[i] = cont[previous] >= 0 ? cont[previous] : previous
                continue
            }
            open.removeAll()
            lastNumber.removeAll()
        }
        for i in 0..<n where runOf[i] >= 0 {
            let digits = String(runMax[runOf[i]] ?? ordinal[i]).utf16.count
            gutter[i] = max(bulletGutterEm, CGFloat(digits) * digitEm + orderedTailEm)
        }

        tableCache = nextTables
        parsed = reads
        let doc = LiveDoc(
            text: text, length: all.count, starts: starts, lines: lines, code: code, codeBlocks: blocks,
            closedBlocks: closed, depth: depth, tables: tables, tableOf: tableOf, cont: cont, ordinal: ordinal,
            gutter: gutter, blank: blanks, lineTexts: keys, headingNames: { [self] in headingName($0) }
        )
        last = doc
        return doc
    }

    private func codeLine(_ length: Int) -> LiveLine {
        if let l = codeLines[length] { return l }
        let l = LiveLine(
            kind: .paragraph, level: 0, indentEnd: 0, contentStart: 0, box: -1, checked: false,
            ranges: length > 0 ? [LiveRange(start: 0, end: length, style: .codeBlock)] : []
        )
        codeLines[length] = l
        return l
    }

    private func fenceLine(_ length: Int) -> LiveLine {
        if let l = fenceLines[length] { return l }
        let l = LiveLine(
            kind: .paragraph, level: 0, indentEnd: 0, contentStart: 0, box: -1, checked: false,
            ranges: length > 0
                ? [LiveRange(start: 0, end: length, style: .codeBlock), LiveRange(start: 0, end: length, style: .fence)]
                : []
        )
        fenceLines[length] = l
        return l
    }
}

nonisolated private func closesFence(_ s: U16, _ start: Int, _ end: Int, _ fence: String) -> Bool {
    var i = start
    while i < end && isWs(s[i]) { i += 1 }
    guard s.starts(fence, at: i) else { return false }
    // A closing fence is the fence character only (at least as many), then blanks.
    let c = fence.utf16.first ?? 0
    var k = i
    while k < end && s[k] == c { k += 1 }
    return (k..<end).allSatisfy { isWs(s[$0]) }
}

/// The look of a table row read on its own.
nonisolated func analyzeTableRow(_ s: String, _ role: LiveTableRole) -> LiveLine {
    let t = U16(s)
    var out: [LiveRange] = []
    var spans: [LiveSpan] = []
    let row = splitTableRow(t)
    if role == .delimiter {
        if !t.isEmpty { out.append(LiveRange(start: 0, end: t.count, style: .tableRule)) }
    } else {
        for p in row?.pipes ?? [] {
            // An escaped pipe (`\|`) is no column: `splitTableRow` never lists it.
            out.append(LiveRange(start: p, end: p + 1, style: .tablePipe))
        }
        let cells = row?.cells ?? [0..<t.count]
        for c in cells where !c.isEmpty {
            if role == .header { out.append(LiveRange(start: c.lowerBound, end: c.upperBound, style: .tableHeader)) }
            inline(t, c.lowerBound, c.upperBound, &out, &spans)
        }
    }
    var line = LiveLine(kind: .paragraph, level: 0, indentEnd: 0, contentStart: 0, box: -1, checked: false, ranges: out)
    line.spans = spans
    line.tableRole = role
    line.tableRow = row
    return line
}

/// The look of one line read outside a code block.
nonisolated func analyzeLine(_ str: String) -> LiveLine {
    let s = U16(str)
    var first = 0
    while first < s.count && isWs(s[first]) { first += 1 }
    if first < s.count && (s[first] == u("`") || s[first] == u("~")), let m = fenceRX.first(str) {
        var l = LiveLine(kind: .paragraph, level: 0, indentEnd: 0, contentStart: 0, box: -1, checked: false, ranges: [])
        l.opensFence = m.groupValue(1)
        return l
    }
    // The quotes the line is in: `>` markers, each after at most three spaces and before an optional space.
    var quotes = 0
    var base = 0
    while true {
        var j = base
        var spaces = 0
        while j < s.count && s[j] == u(" ") && spaces < 3 {
            j += 1
            spaces += 1
        }
        guard j < s.count, s[j] == u(">") else { break }
        quotes += 1
        j += 1
        if j < s.count && (s[j] == u(" ") || s[j] == u("\t")) { j += 1 }
        base = j
    }
    let line = parseLine(s, base, s.count)
    var out: [LiveRange] = []
    var spans: [LiveSpan] = []
    func add(_ start: Int, _ end: Int, _ style: LiveStyle) {
        if end > start { out.append(LiveRange(start: start, end: end, style: style)) }
    }
    let cs = line.contentStart
    var box = -1
    var checked = false
    var kind = line.kind
    let isRule = line.kind == .paragraph && ruleRX.matches(s.string(base, s.count))
    add(0, base, .hidden)
    switch line.kind {
    case .heading:
        add(base, cs, .hidden)
        add(cs, s.count, line.level == 1 ? .heading1 : line.level == 2 ? .heading2 : .heading3)
    case .quote:
        // A quote marker after more than three spaces: one more quote.
        quotes += 1
        add(base, cs, .hidden)
    case .bullet, .ordered:
        add(base, cs, .hidden)
    case .task:
        add(base, cs, .hidden)
        box = s.index(of: u("["), from: line.markerEnd) + 1
        checked = s.at(box) != u(" ")
    case .paragraph:
        if isRule { add(base, s.count, .rule) } else { add(base, cs, .hidden) }
    }
    if quotes > 0 && (kind == .paragraph || kind == .quote) && !isRule { kind = .quote }
    if quotes > 0 && !isRule { add(cs, s.count, .quote) }
    if checked { add(cs, s.count, .done) }
    if !isRule { inline(s, cs, s.count, &out, &spans) }
    var l = LiveLine(
        kind: kind, level: line.level, indentEnd: line.indentEnd, contentStart: cs == 0 ? 0 : cs, box: box,
        checked: checked, ranges: out
    )
    l.spans = spans
    l.indent = line.indent
    l.quoteLevel = quotes
    l.number = line.number
    l.isRule = isRule
    l.isBlankLine = s.isBlank
    l.hasPipe = s.units.contains(u("|"))
    return l
}

nonisolated private let urlAtRX = RX("^https?://[^\(jsSInClass)<>)\\]]+")
nonisolated private let liveEntityRX = RX("^&(?:#([0-9]{1,7})|#[xX]([0-9a-fA-F]{1,6})|(amp|lt|gt|quot|apos|nbsp));")
nonisolated private let entityNames: [String: UInt32] = [
    "amp": 0x26, "lt": 0x3C, "gt": 0x3E, "quot": 0x22, "apos": 0x27, "nbsp": 0xA0,
]

nonisolated private func isWordUnit(_ c: UInt16?) -> Bool {
    guard let c else { return false }
    return isLetterOrDigit(c) || c == u("_")
}

/// Index of the `]` before `to` that closes the `[` at `open`, or -1.
nonisolated private func closingBracket(_ s: U16, _ open: Int, _ to: Int) -> Int {
    var depth = 0
    var i = open
    while i < to {
        switch s[i] {
        case u("\\"): i += 1
        case u("["): depth += 1
        case u("]"):
            depth -= 1
            if depth == 0 { return i }
        default: break
        }
        i += 1
    }
    return -1
}

/// `Markdown.swift`'s `closingMarker` over `[from, to)` of `s`.
nonisolated private func closingMarker(_ s: U16, _ marker: String, _ from: Int, _ to: Int) -> Int {
    let m = Array(marker.utf16)
    var j = from
    while true {
        j = s.index(of: marker, from: j)
        if j < 0 || j + m.count > to { return -1 }
        let before = s[j - 1]
        let after: UInt16? = j + m.count < to ? s[j + m.count] : nil
        let clean = j > from && !isWs(before)
        let longer = after == m[0] && m.count == 1 && before != m[0]
        let intraword = m[0] == u("_") && isWordUnit(after)
        if clean && !longer && !intraword { return m.count == 2 && after == m[0] ? j + 1 : j }
        j += m.count
    }
}

/// The inline ranges and spans of `[from, to)` of `s`: `Markdown.swift`'s `inline` with offsets.
// swiftlint:disable:next function_body_length cyclomatic_complexity
nonisolated private func inline(_ s: U16, _ from: Int, _ to: Int, _ out: inout [LiveRange], _ spans: inout [LiveSpan]) {
    func add(_ start: Int, _ end: Int, _ style: LiveStyle) {
        if end > start { out.append(LiveRange(start: start, end: end, style: style)) }
    }
    var i = from
    while i < to {
        let c = s[i]
        if c == u("\\"), i + 1 < to, escapable.contains(s[i + 1]) {
            add(i, i + 1, .marker)
            i += 2
            continue
        }
        // A hard break's backslash at the line's end.
        if c == u("\\"), i + 1 == to {
            add(i, i + 1, .marker)
            i += 1
            continue
        }
        if c == u("&"), let m = liveEntityRX.first(s.string(i, min(to, i + 12))) {
            let code = m.group(1).flatMap { UInt32($0) } ?? m.group(2).flatMap { UInt32($0, radix: 16) }
            let scalar = code ?? m.group(3).flatMap { entityNames[$0] }
            if let scalar, scalar != 0, scalar <= 0x10FFFF, Unicode.Scalar(scalar) != nil {
                add(i, i + 1, .entity(scalar))
                add(i + 1, i + m.length, .marker)
                i += m.length
                continue
            }
        }
        if c == u("`") {
            var n = 1
            while i + n < to && s[i + n] == u("`") { n += 1 }
            let end = s.index(of: String(repeating: "`", count: n), from: i + n)
            if end > 0 && end + n <= to {
                add(i, i + n, .marker)
                add(i + n, end, .code)
                add(end, end + n, .marker)
                spans.append(LiveSpan(open: i..<(i + n), close: end..<(end + n)))
                i = end + n
                continue
            }
        }
        if c == u("[") || (c == u("!") && i + 1 < to && s[i + 1] == u("[")) {
            let image = c == u("!")
            let open = image ? i + 1 : i
            let close = closingBracket(s, open, to)
            if close > 0 && close + 1 < to && s[close + 1] == u("(") {
                let end = s.index(of: u(")"), from: close + 2)
                if end >= 0 && end < to {
                    let target = s.sub(close + 2, end).trimmed()
                    let space = target.index(of: u(" "), from: 0)
                    let url = (space >= 0 ? target.sub(0, space) : target).string
                    add(i, open + 1, .marker)
                    if parseRefTarget(url) != nil {
                        add(open + 1, close, .chip)
                    } else if !image {
                        add(open + 1, close, .link)
                        inline(s, open + 1, close, &out, &spans)
                    }
                    add(close, end + 1, .marker)
                    spans.append(LiveSpan(open: i..<(open + 1), close: close..<(end + 1)))
                    i = end + 1
                    continue
                }
            }
        }
        if c == u("<") && s.starts(commentOpen, at: i) {
            let end = s.index(of: commentClose, from: i + commentOpen.utf16.count)
            if end > 0 && end + commentClose.utf16.count <= to {
                add(i, end + commentClose.utf16.count, .hidden)
                i = end + commentClose.utf16.count
                continue
            }
        }
        if c == u("<") {
            let end = s.index(of: u(">"), from: i)
            if end >= 0 && end < to && urlAtRX.matches(s.string(i + 1, end)) {
                add(i, i + 1, .marker)
                add(i + 1, end, .link)
                add(end, end + 1, .marker)
                spans.append(LiveSpan(open: i..<(i + 1), close: end..<(end + 1)))
                i = end + 1
                continue
            }
        }
        if c == u("h") && (i == from || !isWordUnit(s[i - 1])) && s.starts("http", at: i) {
            if let m = urlAtRX.first(s.string(i, to)) {
                let url = U16(m.value).trimEnd(".,;:!?")
                add(i, i + url.count, .link)
                i += max(url.count, 1)
                continue
            }
        }
        let marker: String? =
            if s.starts("**", at: i) && i + 2 <= to { "**" }
            else if s.starts("__", at: i) && i + 2 <= to { "__" }
            else if s.starts("~~", at: i) && i + 2 <= to { "~~" }
            else if s.starts("==", at: i) && i + 2 <= to { "==" }
            else if c == u("*") || c == u("_") { String(UnicodeScalar(UInt8(c))) }
            else { nil }
        if let marker {
            let len = marker.utf16.count
            let opens = !(marker.utf16.first == u("_") && i > from && isWordUnit(s[i - 1]))
                && i + len < to && !isWs(s[i + len])
            if opens {
                let end = closingMarker(s, marker, i + len, to)
                if end > 0 {
                    let inner = i + len
                    add(i, inner, .marker)
                    let style: LiveStyle =
                        switch marker {
                        case "**", "__", "==": .bold
                        case "~~": .strike
                        default: .italic
                        }
                    add(inner, end, style)
                    inline(s, inner, end, &out, &spans)
                    add(end, end + len, .marker)
                    spans.append(LiveSpan(open: i..<inner, close: end..<(end + len)))
                    i = end + len
                    continue
                }
            }
        }
        i += 1
    }
}
