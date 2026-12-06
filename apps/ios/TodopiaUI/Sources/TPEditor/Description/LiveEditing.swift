// How typing behaves in the description's field now that no Markdown syntax is seen (owner 2026-11-28, the iPhone;
// the web's TipTap editor is the model): pure functions from the analysis (`LiveDoc`), which characters have no glyphs
// and the edit the text system proposes, to the edit that makes it behave as the formatted text it shows.
//
// - The caret never rests inside hidden markers: every offset of a run of hidden characters is the same place on
//   screen, so a caret put there (a tap, a selection change) rests at the run's start — inside a mark that ends there
//   (typing continues it, TipTap's inclusive marks) and outside one that starts there — except at a line's content
//   start, where it rests after the run (typing at the start of bold text is bold). A step of the arrow keys moves past
//   the whole run. A caret the typing itself left (after a typed closing `**`) stays where it is: TipTap's mark input
//   rule ends the mark there.
// - Backspace deletes what it shows: the visible character before the caret, never a hidden marker; at a block's start
//   it lifts the block, at a line's start it joins the line above. A mark whose text is gone goes with its markers.
// - A replacement (a selection typed over, cut, a paste, an autocorrection) keeps the markers of the marks it only
//   partly covers, so the text left keeps its look.
// - Input rules: `[ ] ` / `[] ` / `[x] ` at a line's start make a checklist item (TipTap's TaskItem rule); Return on a
//   fence makes the closing fence, Return on an empty last code line leaves the block, Return in a table row goes to
//   the next row (a new one after the last), a `|` typed in a table cell is escaped.
// - Pending marks: a mark button with no selection marks what is typed next (TipTap's stored marks).
//
// Offsets are UTF-16 units, as everywhere in the description (`Utf16.swift`).
import Foundation

/// Which characters of the text have no glyphs, as the field drew them.
typealias HiddenAt = (Int) -> Bool

nonisolated extension LiveDoc {
    /// The characters the analysis hides (tables lined up), for tests and for a field that has not drawn yet.
    func hiddenMask() -> [Bool] {
        var mask = [Bool](repeating: false, count: length)
        for i in 0..<lineCount {
            let s = starts[i]
            for r in lines[i].ranges where r.style.isHidden || r.style == .tablePipe {
                for k in (s + r.start)..<(s + r.end) where k < length { mask[k] = true }
            }
            if cont[i] >= 0 {
                for k in s..<min(s + lines[i].indentEnd, length) { mask[k] = true }
            }
        }
        return mask
    }

    /// The run of hidden characters around `p` within line `i`'s content: `[a, b]`, every character of `[a, b)` hidden;
    /// nil when there is none.
    func hiddenRun(around p: Int, line i: Int, _ hidden: HiddenAt) -> (a: Int, b: Int)? {
        let cs = contentStart(i)
        let end = lineEnd(i)
        guard p >= cs, p <= end else { return nil }
        var a = p
        while a > cs && hidden(a - 1) { a -= 1 }
        var b = p
        while b < end && hidden(b) { b += 1 }
        return a < b ? (a, b) : nil
    }

    /// The inline mark a span is (by its opening marker), or nil for a link or code.
    func mark(of span: LiveSpan) -> Mark? {
        let open = (text as NSString).substring(with: NSRange(location: span.open.lowerBound, length: span.open.count))
        switch open {
        case "**", "__", "==": return .bold
        case "*", "_": return .italic
        case "~~": return .strike
        default: return open.hasPrefix("`") ? .code : nil
        }
    }

    /// The spans of the line that holds `p` whose text holds `p` (its ends included), innermost last.
    func spans(holding p: Int) -> [LiveSpan] {
        let i = lineOf(p)
        return spans(i).filter { $0.content.lowerBound <= p && p <= $0.content.upperBound }
            .sorted { $0.content.count > $1.content.count }
    }
}

/// Whether a mark's markers stop working beside a space (`** a**` is no bold): emphasis and strike, not code or links.
nonisolated private func flanks(_ mark: Mark?) -> Bool { mark != nil && mark != .code }

/// The length of the composed character (a surrogate pair, an emoji sequence) that ends at `p`.
nonisolated private func composedBefore(_ text: NSString, _ p: Int) -> Int {
    guard p > 0 else { return 0 }
    let r = text.rangeOfComposedCharacterSequence(at: p - 1)
    return p - r.location
}

nonisolated private func composedAt(_ text: NSString, _ p: Int) -> Int {
    guard p < text.length else { return 0 }
    return text.rangeOfComposedCharacterSequence(at: p).length
}

/// Where a collapsed caret moved from `old` to `new` rests (see the file's header): out of a prefix, out of hidden
/// markers; `typed` is true when the move is the typing's own (the caret after inserted text).
nonisolated func restingCaret(_ doc: LiveDoc, _ hidden: HiddenAt, old: Int, new: Int, typed: Bool) -> Int {
    let p = doc.clampCaret(old: old, new: new)
    if typed { return p }
    let i = doc.lineOf(p)
    if doc.code[i] || doc.tableOf[i] >= 0 { return p }
    guard let run = doc.hiddenRun(around: p, line: i, hidden) else { return p }
    let cs = doc.contentStart(i)
    let preferred = run.a == cs ? run.b : run.a
    if p == preferred { return p }
    // An arrow key's step from the run's resting place moves past the run.
    if old == preferred && abs(new - old) == 1 {
        let ns = doc.text as NSString
        if new > old {
            let end = doc.lineEnd(i)
            if run.b < end { return run.b + composedAt(ns, run.b) }
            return run.b < doc.length ? doc.clampCaret(old: run.b, new: run.b + 1) : run.b
        }
        if run.a == cs && i > 0 { return doc.clampCaret(old: cs, new: doc.starts[i] - 1) }
        return run.a
    }
    return preferred
}

/// `range` grown by every mark whose text it takes whole (the mark's markers go with it), repeatedly (nested marks).
nonisolated private func withEmptiedMarks(_ range: Range<Int>, _ spans: [LiveSpan]) -> Range<Int> {
    var r = range
    var grew = true
    while grew {
        grew = false
        for s in spans where !s.content.isEmpty && s.content.lowerBound >= r.lowerBound
            && s.content.upperBound <= r.upperBound && !(s.whole.lowerBound >= r.lowerBound && s.whole.upperBound <= r.upperBound) {
            r = min(r.lowerBound, s.whole.lowerBound)..<max(r.upperBound, s.whole.upperBound)
            grew = true
        }
    }
    return r
}

/// What Backspace at a collapsed caret does when it must differ from deleting `range` (`[x, caret)`, the character
/// before the caret): nil to let the text system delete it.
nonisolated func backspace(_ doc: LiveDoc, _ hidden: HiddenAt, range: NSRange, justTyped: Bool = false) -> TextEdit? {
    let ns = doc.text as NSString
    let y = NSMaxRange(range)
    var x = range.location
    let i = doc.lineOf(y)
    let text = U16(doc.text)
    let cs = doc.contentStart(i)

    /// Backspace at line `i`'s content start: lift its block, else join the line above.
    func atContentStart() -> TextEdit? {
        if doc.prefixEnd(i) >= 0 && doc.cont[i] < 0 && doc.tableOf[i] < 0 {
            return liftedBlock(doc, text, i)
        }
        guard i > 0 else { return TextEdit(changes: [], selection: TextSel(y)) }
        return joinAbove(doc, i)
    }

    if doc.code[i] && y == doc.starts[i] && i > 0 && doc.isHiddenFence(i - 1) {
        // At a code block's start: an empty block goes, else nothing (the fence above is not text to join).
        guard let k = doc.fenceBlock(i - 1) else { return nil }
        let b = doc.codeBlocks[k]
        let empty = ((b.lowerBound + 1)..<b.upperBound).allSatisfy { doc.starts[$0] == doc.lineEnd($0) }
        guard empty else { return TextEdit(changes: [], selection: TextSel(y)) }
        let from = b.lowerBound > 0 ? doc.starts[b.lowerBound] - 1 : 0
        let to = b.lowerBound > 0 ? doc.lineEnd(b.upperBound) : min(doc.lineEnd(b.upperBound) + 1, doc.length)
        return TextEdit(changes: [Change(from, to, "")], selection: TextSel(from))
    }
    if y == cs && (doc.prefixEnd(i) == y || x < doc.starts[i]) && !doc.code[i] {
        return atContentStart()
    }
    guard x >= doc.starts[i] else { return nil }
    if !doc.code[i] && (x..<y).allSatisfy(hidden) {
        // Right after typed markers (a closing `**` just typed), Backspace takes the typed character back.
        if justTyped { return nil }
        guard let run = doc.hiddenRun(around: y, line: i, hidden) else { return nil }
        if run.a <= cs { return atContentStart() }
        // The visible character before the hidden markers goes.
        x = run.a - composedBefore(ns, run.a)
        return deleting(doc, hidden, x..<run.a)
    }
    return deleting(doc, hidden, x..<y, native: true)
}

/// Backspace at the start of line `i` (a paragraph's, or a continuation's content): the line joins the one above; a
/// paragraph after a blank line joins the block above it (TipTap's joinBackward), not only the blank line.
nonisolated private func joinAbove(_ doc: LiveDoc, _ i: Int) -> TextEdit {
    let start = doc.starts[i]
    let cs = doc.contentStart(i)
    let empty = cs == doc.lineEnd(i)
    // Under a code block the line's text joins the block's last line; under a table nothing joins (an empty line goes).
    if doc.isHiddenFence(i - 1) || doc.tableOf[i - 1] >= 0 {
        if empty { return TextEdit(changes: [Change(start - 1, start, "")], selection: TextSel(start - 1)) }
        guard doc.isHiddenFence(i - 1), i >= 2, doc.code[i - 2], !doc.isHiddenFence(i - 2) else {
            return TextEdit(changes: [], selection: TextSel(cs))
        }
        let ns = doc.text as NSString
        let moved = ns.substring(with: NSRange(location: cs, length: doc.lineEnd(i) - cs))
        let at = doc.lineEnd(i - 2)
        let changes = [Change(at, at, moved), Change(start - 1, doc.lineEnd(i), "")]
        return TextEdit(changes: changes, selection: TextSel(at))
    }
    var from = start - 1
    if doc.cont[i] < 0, i >= 2, doc.isBlank(i - 1), !doc.isBlank(i - 2), !doc.code[i - 2], doc.tableOf[i - 2] < 0,
       !doc.lines[i - 2].isRule {
        from = doc.starts[i - 1] - 1
    }
    return TextEdit(changes: [Change(from, cs, "")], selection: TextSel(from))
}

/// Backspace at a block's content start: `liftBlock`; a top-level item or a quote line that becomes a paragraph right
/// under another item or quote gets a blank line between (else it would read as the one above's continuation).
nonisolated private func liftedBlock(_ doc: LiveDoc, _ text: U16, _ i: Int) -> TextEdit {
    let line = lineAt(text, doc.contentStart(i))
    let lifted = liftBlock(text, line)
    let after = U16(lifted.apply(to: text.string))
    let start = mapOffset(doc.starts[i], lifted.changes, after: false)
    let becomesParagraph = parseLine(after, start, after.count > start ? lineAt(after, start).end : start).kind == .paragraph
    guard becomesParagraph, i > 0, !doc.isBlank(i - 1), !doc.code[i - 1],
          doc.isItem(i - 1) || doc.cont[i - 1] >= 0 || doc.quoteLevel(i - 1) > 0 else { return lifted }
    let changes = [Change(doc.starts[i], doc.starts[i], "\n")] + lifted.changes
    return TextEdit(changes: changes, selection: TextSel(lifted.selection.start + 1))
}

/// Deleting `range` of the visible text: a mark left without text goes whole; a mark left starting or ending with a
/// space moves the space out (`** a**` is no bold). Nil when `native` and nothing differs from the plain deletion.
nonisolated private func deleting(_ doc: LiveDoc, _ hidden: HiddenAt, _ range: Range<Int>, native: Bool = false) -> TextEdit? {
    let i = doc.lineOf(range.lowerBound)
    let spans = doc.spans(i)
    let grown = withEmptiedMarks(range, spans)
    if grown != range {
        return TextEdit(changes: [Change(grown.lowerBound, grown.upperBound, "")], selection: TextSel(grown.lowerBound))
    }
    let ns = doc.text as NSString
    // The innermost flanking mark whose text ends (or starts) at the deletion and would then end (start) with a space.
    for s in spans.sorted(by: { $0.content.count < $1.content.count }) where flanks(doc.mark(of: s)) {
        if range.upperBound == s.content.upperBound && range.lowerBound > s.content.lowerBound {
            var w = range.lowerBound
            while w > s.content.lowerBound && isWs(ns.character(at: w - 1)) { w -= 1 }
            guard w < range.lowerBound else { continue }
            let spaces = ns.substring(with: NSRange(location: w, length: range.lowerBound - w))
            let changes = [Change(w, range.upperBound, ""), Change(s.close.upperBound, s.close.upperBound, spaces)]
            return TextEdit(changes: changes, selection: TextSel(mapOffset(s.close.upperBound, changes, after: true)))
        }
        if range.lowerBound == s.content.lowerBound && range.upperBound < s.content.upperBound {
            var w = range.upperBound
            while w < s.content.upperBound && isWs(ns.character(at: w)) { w += 1 }
            guard w > range.upperBound else { continue }
            let spaces = ns.substring(with: NSRange(location: range.upperBound, length: w - range.upperBound))
            let changes = [Change(s.open.lowerBound, s.open.lowerBound, spaces), Change(range.lowerBound, w, "")]
            return TextEdit(changes: changes, selection: TextSel(mapOffset(s.open.lowerBound, changes, after: true)))
        }
    }
    if native { return nil }
    return TextEdit(changes: [Change(range.lowerBound, range.upperBound, "")], selection: TextSel(range.lowerBound))
}

/// A replacement of `range` by `text` (a selection typed over, cut, a paste, an autocorrection) that must differ from
/// the text system's own: it keeps the hidden markers of the marks it only partly covers and of the blocks it starts
/// in, drops a mark it empties. Nil to let the text system replace it.
nonisolated func replacing(_ doc: LiveDoc, _ hidden: HiddenAt, range: NSRange, with text: String) -> TextEdit? {
    var lo = range.location
    let hi = NSMaxRange(range)
    guard hi > lo else { return nil }
    // A selection within one line from its very start keeps the line's block (its prefix is not on screen).
    let first = doc.lineOf(lo)
    let pe = doc.prefixEnd(first)
    var clamped = false
    if pe >= 0 && lo < pe && hi > pe && hi <= doc.lineEnd(first) {
        lo = pe
        clamped = true
    }
    let last = doc.lineOf(max(lo, hi - 1))
    let spans = (first...last).flatMap { doc.spans($0) }
    let inside = { (r: Range<Int>) in r.lowerBound >= lo && r.upperBound <= hi }
    var keep: [Range<Int>] = []
    for s in spans where s.whole.overlaps(lo..<hi) && !inside(s.whole) {
        for m in [s.open, s.close] where m.overlaps(lo..<hi) { keep.append(m) }
    }
    // A mark the replacement empties (and does not type into) goes whole.
    var drop: [Range<Int>] = []
    let typedInto = { (s: LiveSpan) in !text.isEmpty && s.content.lowerBound <= lo && lo <= s.content.upperBound }
    for s in spans where !inside(s.whole) && !s.content.isEmpty && s.content.lowerBound >= lo
        && s.content.upperBound <= hi && !typedInto(s) {
        drop.append(s.open)
        drop.append(s.close)
    }
    if keep.isEmpty && drop.isEmpty && !clamped { return nil }
    var deleted = IndexSet(integersIn: lo..<hi)
    for k in keep { deleted.remove(integersIn: k) }
    for d in drop { deleted.insert(integersIn: d) }
    var changes: [Change] = []
    var inserted = text.isEmpty
    for r in deleted.rangeView {
        if !inserted && r.lowerBound >= lo {
            if r.lowerBound > lo { changes.append(Change(lo, lo, text)) }
            changes.append(Change(r.lowerBound, r.upperBound, r.lowerBound == lo ? text : ""))
            inserted = true
        } else {
            changes.append(Change(r.lowerBound, r.upperBound, ""))
        }
    }
    if !inserted { changes.append(Change(lo, lo, text)) }
    changes.sort { $0.start < $1.start }
    let caret = mapOffset(lo, changes, after: true)
    return TextEdit(changes: changes, selection: TextSel(caret))
}

/// A typed `text` at the collapsed caret `p` beside a flanking mark's edge: a space typed at the end of bold text goes
/// after its markers (`**a **` is no bold), and `continues` the marks typing would have stayed in. Nil otherwise.
nonisolated func typedAtMarkEdge(
    _ doc: LiveDoc, replacing range: NSRange, text: String
) -> (edit: TextEdit, continues: [Mark])? {
    let p = NSMaxRange(range)
    guard let lastUnit = text.utf16.last, isWs(lastUnit), !doc.code[doc.lineOf(p)],
          doc.lineOf(range.location) == doc.lineOf(p) else { return nil }
    let closing = doc.spans(holding: p).filter { $0.content.upperBound == p && flanks(doc.mark(of: $0)) }
    guard let outer = closing.min(by: { $0.close.upperBound > $1.close.upperBound }) else { return nil }
    let u = Array(text.utf16)
    var cut = u.count
    while cut > 0 && isWs(u[cut - 1]) { cut -= 1 }
    let word = String(decoding: u[..<cut], as: UTF16.self)
    let spaces = String(decoding: u[cut...], as: UTF16.self)
    let end = closing.map(\.close.upperBound).max() ?? outer.close.upperBound
    guard range.location >= outer.content.lowerBound else { return nil }
    var changes: [Change] = []
    if !word.isEmpty || range.length > 0 { changes.append(Change(range.location, p, word)) }
    changes.append(Change(end, end, spaces))
    let caret = mapOffset(end, changes, after: true)
    return (TextEdit(changes: changes, selection: TextSel(caret)), closing.compactMap { doc.mark(of: $0) })
}

/// What a typed `text` at the collapsed caret `p` writes with the `pending` marks (the bar's marks with no selection:
/// true marks what is typed, false leaves a mark the caret is in).
nonisolated func typedWithPending(_ doc: LiveDoc, at p: Int, text: String, pending: [Mark: Bool]) -> TextEdit? {
    guard !text.isEmpty, !pending.isEmpty else { return nil }
    let on = Mark.allCases.filter { pending[$0] == true }
    let off = Mark.allCases.filter { pending[$0] == false }
    // Leading spaces cannot open a flanking mark: they go first, plain.
    let u = Array(text.utf16)
    var lead = 0
    while lead < u.count && isWs(u[lead]) { lead += 1 }
    var trail = u.count
    while trail > lead && isWs(u[trail - 1]) { trail -= 1 }
    let before = String(decoding: u[..<lead], as: UTF16.self)
    let core = String(decoding: u[lead..<trail], as: UTF16.self)
    let after = String(decoding: u[trail...], as: UTF16.self)
    // Spaces alone leave a mark at its edge whole (the mark is off from here), and wait for text to open one.
    if core.isEmpty {
        guard let m = off.first, on.isEmpty, let s = doc.spans(holding: p).last(where: { doc.mark(of: $0) == m }) else {
            return nil
        }
        let at = p == s.content.upperBound ? s.close.upperBound : p == s.content.lowerBound ? s.open.lowerBound : p
        guard at != p else { return nil }
        return TextEdit(changes: [Change(at, at, text)], selection: TextSel(at + u.count))
    }
    var at = p
    var open = ""
    var close = ""
    if let m = off.first, on.isEmpty,
       let s = doc.spans(holding: p).last(where: { doc.mark(of: $0) == m }) {
        if p == s.content.upperBound {
            at = s.close.upperBound
        } else if p == s.content.lowerBound {
            at = s.open.lowerBound
        } else {
            let marker = (doc.text as NSString).substring(with: NSRange(location: s.open.lowerBound, length: s.open.count))
            open = marker
            close = marker
            let t = before + close + core + open + after
            return TextEdit(changes: [Change(p, p, t)], selection: TextSel(p + (before + close + core).utf16.count))
        }
        let t = before + core + after
        return TextEdit(changes: [Change(at, at, t)], selection: TextSel(at + t.utf16.count))
    }
    for m in on {
        open += m.marker
        close = m.marker + close
    }
    if open.isEmpty { return nil }
    let t = before + open + core + close + after
    // The caret inside the marks (typing continues them), or after the trailing spaces outside them.
    let caret = after.isEmpty ? p + (before + open + core).utf16.count : p + t.utf16.count
    return TextEdit(changes: [Change(p, p, t)], selection: TextSel(caret))
}

/// Whether the caret `p` is in a `mark` (a pending choice aside): in a span of it, its ends included.
nonisolated func caretIsIn(_ doc: LiveDoc, _ p: Int, _ mark: Mark) -> Bool {
    doc.spans(holding: p).contains { doc.mark(of: $0) == mark }
}

nonisolated private let taskRuleRX = RX("^((?: {0,3}>[ \\t]?)*)([ \\t]*)(?:[-*+][ \\t]+)?\\[([ xX]?)\\]$")

/// TipTap's checklist input rule: a space typed after `[ ]`, `[]` or `[x]` (after an optional bullet) at a line's start
/// makes the line a checklist item `- [ ] ` (`- [x] `). Nil when the line before the caret is no such start.
nonisolated func typedSpace(_ doc: LiveDoc, at p: Int) -> TextEdit? {
    let i = doc.lineOf(p)
    guard !doc.code[i], doc.tableOf[i] < 0 else { return nil }
    let ns = doc.text as NSString
    let start = doc.starts[i]
    let before = ns.substring(with: NSRange(location: start, length: p - start))
    guard let m = taskRuleRX.matchEntire(before) else { return nil }
    let from = start + m.groupValue(1).utf16.count + m.groupValue(2).utf16.count
    let lead = m.groupValue(3).lowercased() == "x" ? "- [x] " : "- [ ] "
    if ns.substring(with: NSRange(location: from, length: p - from)) + " " == lead { return nil }
    return TextEdit(changes: [Change(from, p, lead)], selection: TextSel(from + lead.utf16.count))
}

/// A `|` typed in a table row is a cell's text, escaped (`\|`), as the web writes it; nil elsewhere.
nonisolated func typedPipe(_ doc: LiveDoc, at p: Int) -> TextEdit? {
    let i = doc.lineOf(p)
    guard !doc.code[i], doc.tableOf[i] >= 0 else { return nil }
    return TextEdit(changes: [Change(p, p, "\\|")], selection: TextSel(p + 2))
}

/// What Return at the collapsed caret `p` does beyond a newline (lists and quotes are `continueList`'s): the closing
/// fence of a fence just typed, leaving a code block from its empty last line, the next row of a table (a new one after
/// the last), a new item after an item's continuation line, a blank line before a rule typed under a paragraph (else
/// it would read as a heading's underline). Nil for a plain newline.
nonisolated func typedNewline(_ doc: LiveDoc, at p: Int) -> TextEdit? {
    let i = doc.lineOf(p)
    let ns = doc.text as NSString
    let end = doc.lineEnd(i)
    if doc.code[i] {
        for (k, b) in doc.codeBlocks.enumerated() where b.contains(i) {
            if i == b.lowerBound && !doc.closedBlocks[k] && p == end {
                let line = ns.substring(with: NSRange(location: doc.starts[i], length: end - doc.starts[i]))
                guard let fence = fenceRX.first(line)?.groupValue(1) else { return nil }
                return TextEdit(changes: [Change(p, p, "\n\n" + fence)], selection: TextSel(p + 1))
            }
            if doc.closedBlocks[k] && i == b.upperBound - 1 && i > b.lowerBound && p == end
                && doc.starts[i] == end && i - 1 > b.lowerBound {
                // Return on the empty last line: the line goes, the caret goes under the block.
                let fenceEnd = doc.lineEnd(b.upperBound)
                var changes = [Change(doc.starts[i] - 1, end, "")]
                let next = b.upperBound + 1
                if next < doc.lineCount && doc.isBlank(next) {
                    return TextEdit(changes: changes, selection: TextSel(mapOffset(doc.starts[next], changes, after: false)))
                }
                changes.append(Change(fenceEnd, fenceEnd, "\n"))
                return TextEdit(changes: changes, selection: TextSel(mapOffset(fenceEnd, changes, after: true)))
            }
        }
        return nil
    }
    if doc.tableOf[i] >= 0 {
        let table = doc.tables[doc.tableOf[i]]
        var next = i + 1
        if next == table.delimiter { next += 1 }
        if next <= table.last { return TextEdit(changes: [], selection: TextSel(cellStart(doc, next))) }
        let row = "\n|" + Array(repeating: " ", count: table.columns).joined(separator: "|") + "|"
        let at = doc.lineEnd(table.last)
        return TextEdit(changes: [Change(at, at, row)], selection: TextSel(at + 3))
    }
    if doc.cont[i] >= 0 && doc.isItem(doc.cont[i]) && p == end {
        let item = doc.lines[doc.cont[i]]
        let s = doc.starts[doc.cont[i]]
        var lead = ns.substring(with: NSRange(location: s, length: item.indentEnd))
        switch item.kind {
        case .task: lead += "- [ ] "
        case .ordered: lead += "\(doc.ordinal[doc.cont[i]] + 1). "
        default: lead += "- "
        }
        return TextEdit(changes: [Change(p, p, "\n" + lead)], selection: TextSel(p + 1 + lead.utf16.count))
    }
    if doc.lines[i].isRule && p == end && doc.quoteLevel(i) == 0 && i > 0 && !doc.isBlank(i - 1) && !doc.code[i - 1]
        && doc.lines[i - 1].kind == .paragraph && doc.tableOf[i - 1] < 0 && !doc.lines[i - 1].isRule {
        let changes = [Change(doc.starts[i], doc.starts[i], "\n"), Change(p, p, "\n")]
        return TextEdit(changes: changes, selection: TextSel(p + 2))
    }
    return nil
}

/// A newline typed inside marks keeps each mark on its line (`**ab**⏎**cd**`): at a mark's end it goes after its
/// markers, at its start before them, in its middle the mark is closed before it and opened again after it. The edit
/// and where its newline is; nil when the caret is in no mark.
nonisolated func newlineInMarks(_ doc: LiveDoc, at p: Int) -> (edit: TextEdit, newline: Int)? {
    let i = doc.lineOf(p)
    guard !doc.code[i] else { return nil }
    let holding = doc.spans(holding: p).filter { !$0.content.isEmpty }
    guard !holding.isEmpty else { return nil }
    let ns = doc.text as NSString
    func marker(_ r: Range<Int>) -> String { ns.substring(with: NSRange(location: r.lowerBound, length: r.count)) }
    if holding.allSatisfy({ $0.content.upperBound == p }) {
        let at = holding.map(\.close.upperBound).max() ?? p
        return (TextEdit(changes: [Change(at, at, "\n")], selection: TextSel(at + 1)), at)
    }
    if holding.allSatisfy({ $0.content.lowerBound == p }) {
        let at = holding.map(\.open.lowerBound).min() ?? p
        return (TextEdit(changes: [Change(at, at, "\n")], selection: TextSel(at + 1)), at)
    }
    // Innermost first closes; outermost first opens.
    let inside = holding.filter { $0.content.lowerBound < p && p < $0.content.upperBound }
    let closes = inside.sorted { $0.content.count < $1.content.count }.map { marker($0.close) }.joined()
    let opens = inside.sorted { $0.content.count > $1.content.count }.map { marker($0.open) }.joined()
    let text = closes + "\n" + opens
    let newline = p + closes.utf16.count
    return (TextEdit(changes: [Change(p, p, text)], selection: TextSel(p + text.utf16.count)), newline)
}

/// The start of table row `i`'s first cell's text (an empty cell: after its padding).
nonisolated private func cellStart(_ doc: LiveDoc, _ i: Int) -> Int {
    let s = doc.starts[i]
    guard let row = doc.lines[i].tableRow, let c = row.cells.first else { return s }
    if !c.isEmpty { return s + c.lowerBound }
    let seg = row.segments[0]
    return s + min(seg.lowerBound + 1, seg.upperBound)
}

/// The `[label](url)` link `sel` lies in (its ends included): its label's, its target's and its whole range.
nonisolated func linkSpan(_ doc: LiveDoc, _ sel: TextSel) -> (label: Range<Int>, url: Range<Int>, whole: Range<Int>)? {
    let i = doc.lineOf(sel.min)
    guard doc.lineOf(sel.max) == i, !doc.code[i] else { return nil }
    let ns = doc.text as NSString
    for s in doc.spans(i) where s.content.lowerBound <= sel.min && sel.max <= s.content.upperBound {
        guard ns.substring(with: NSRange(location: s.open.lowerBound, length: s.open.count)).hasSuffix("["),
              s.close.count >= 3 else { continue }
        // `](target "title")`: the target is up to the first space.
        let inner = (s.close.lowerBound + 2)..<(s.close.upperBound - 1)
        var end = inner.lowerBound
        while end < inner.upperBound && !isWs(ns.character(at: end)) { end += 1 }
        return (s.content, inner.lowerBound..<end, s.whole)
    }
    return nil
}

/// The link the bar's prompt sets: a link's new target, a selection wrapped in a link, or a new link `[label](url)` at
/// the caret (the label the URL when empty). The caret goes after the link.
nonisolated func setLink(_ doc: LiveDoc, _ sel: TextSel, url: String, label: String) -> TextEdit {
    let target = url.trimmingCharacters(in: .whitespacesAndNewlines).replacingOccurrences(of: " ", with: "%20")
    if let hit = linkSpan(doc, sel) {
        let changes = [Change(hit.url.lowerBound, hit.url.upperBound, target)]
        return TextEdit(changes: changes, selection: TextSel(mapOffset(hit.whole.upperBound, changes, after: true)))
    }
    if !sel.collapsed && doc.lineOf(sel.min) == doc.lineOf(sel.max) {
        let changes = [Change(sel.min, sel.min, "["), Change(sel.max, sel.max, "](\(target))")]
        return TextEdit(changes: changes, selection: TextSel(sel.max + 4 + target.utf16.count))
    }
    let name = label.trimmingCharacters(in: .whitespacesAndNewlines)
    let text = "[" + escapeMarkdownInline(name.isEmpty ? target : name) + "](\(target))"
    return TextEdit(changes: [Change(sel.max, sel.max, text)], selection: TextSel(sel.max + text.utf16.count))
}
