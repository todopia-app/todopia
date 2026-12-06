// Port of apps/android/feature/editor/src/main/kotlin/com/todopia/feature/editor/description/LiveMarkdownField.kt, made
// what you see is what you get (owner 2026-11-28, the iPhone: "Markdown editing is still broken"; the target is the
// web's TipTap editor): a TextKit 1 text view whose storage holds the Markdown source unchanged and gets attributes from
// `LiveMarkdown.swift`'s ranges, so every offset is the source's and the binding receives the source as typed.
//
// - No Markdown syntax is drawn. A character of a block prefix or an inline marker has no glyph (`LiveGlyphs`, the
//   layout manager's delegate, makes it a null glyph); a code span's backticks are blanks of the chip's padding. A
//   list item's or a quote's room is a paragraph indent the layout manager draws in: a bullet (disc, circle, square by
//   depth), the item's number as the web counts it, the app's checkbox (`CheckboxArt`), the quote's bars. Wrapped
//   lines hang under the content.
// - Bold, italic, strike, links, code chips, code blocks (a ground, monospaced, fences hidden), rules, headings and
//   entities (shown decoded) look as on the web. A blank line between blocks is the web's block gap, not a whole line,
//   unless the caret is on it.
// - A table's columns line up: its pipes and the spaces around its cells have no glyphs, the last character of each cell
//   is kerned to its column's width, and the layout manager draws the grid and the header's ground. A table wider than
//   the field keeps its pipes, dimmed, unaligned.
// - An edit restyles only the lines whose look changed (a line's text or its place: depth, number, quote, a table's
//   columns), so a keystroke in a long description costs its line, not the text.
// - Nothing is restyled while an input method composes (marked text: Japanese / Chinese, dictation): attributes written
//   under a composition commit or cancel it. The typing attributes are the caret line's, so composed text takes its
//   look, never a hidden marker's.
// - Read-only (not editing), the same view shows the same layout: a link opens, a box toggles, a heading's chevron folds
//   its section (`Folds.swift`), a tap elsewhere starts editing there.
import SwiftUI
import TPDesign
import UIKit
import UniformTypeIdentifiers

/// The theme values the field's look reads: the theme and the body font at the current Dynamic Type size.
nonisolated struct LiveLook: Equatable, Sendable {
    let dope: Dope
    let font: UIFont

    /// The theme's body family at `size` and CSS `weight` (a theme's family is a variable font: its weight is an axis,
    /// not a face that symbolic traits find).
    func font(size: CGFloat, weight: Int) -> UIFont {
        let body = dope.type.body
        return DopeTextStyle(
            size: body.size, lineHeight: body.lineHeight, weight: weight, family: body.family, design: body.design
        ).uiFont(pointSize: size)
    }

    /// The line height of body text at the field's size.
    var lineHeight: CGFloat { dope.type.body.scaledLineHeight(pointSize: font.pointSize) }
}

/// The bold weight of marked text, and a heading's.
private let boldWeight = 700
private let headingWeight = 650

extension NSAttributedString.Key {
    /// Marks a run made bold or italic by the styler (a font of a variable family carries no trait to read back).
    nonisolated static let liveBold = NSAttributedString.Key("tp.live.bold")
    nonisolated static let liveItalic = NSAttributedString.Key("tp.live.italic")
}

extension NSAttributedString.Key {
    /// How a character is drawn when not as itself: `LiveGlyph.hidden` (no glyph) or `.space` (a blank `liveSpace`
    /// points wide).
    nonisolated static let liveGlyph = NSAttributedString.Key("tp.live.glyph")
    nonisolated static let liveSpace = NSAttributedString.Key("tp.live.space")
    /// The scalar an entity's first character shows (`UInt32`).
    nonisolated static let liveScalar = NSAttributedString.Key("tp.live.scalar")
}

nonisolated enum LiveGlyph {
    static let hidden = 1
    static let space = 2
}

/// A table cell's inner padding and a column's least width, in ems.
private let cellPadEm: CGFloat = 0.5
private let minColumnEm: CGFloat = 1.5
/// A code chip's side padding, in ems (the web's `padding: 0 0.25rem` on 15 px).
nonisolated let chipPadEm: CGFloat = 0.27
/// A code block's inner padding, in ems.
nonisolated let codePadEm: CGFloat = 0.6
/// A blank line between blocks and a code block's fence line, in ems of height.
nonisolated let gapEm: CGFloat = 0.55
/// A fold chevron's side, in ems.
nonisolated let chevronEm: CGFloat = 1.3
/// A checklist box's side, in ems (the web's 18 px box on 15 px text).
nonisolated let boxEm: CGFloat = 1.15

/// What decides a line's attributes besides its text: two lines of the same text and context are styled the same.
private struct LineContext: Equatable {
    let code: Bool
    let fence: Bool
    let table: Int
    let first: CGFloat
    let hang: CGFloat
    let quote: Int
    let ordinal: Int
    let gap: Bool
    let folded: Bool
    let top: Bool
    let chevron: Bool
}

/// Turns a `LiveDoc` into the attributes of a text storage, and keeps what the layout manager reads.
@MainActor
final class LiveStyler {
    let live = LiveMarkdown()
    private(set) var doc: LiveDoc?
    private(set) var look: LiveLook?
    private(set) var width: CGFloat = 0
    private(set) var folds = LiveFolds()
    private(set) var caretLine = -1
    /// Each table's column lines (x from its rows' start, the first 0), or nil when it is shown unaligned.
    private(set) var tableColumns: [[CGFloat]?] = []
    /// How many times the storage was restyled, and how many lines the last restyle styled (tests).
    private(set) var restyles = 0
    private(set) var styledLines = 0
    /// The text's revision (the view counts its character edits) and the revision and length last styled: no string
    /// is compared on a keystroke.
    private(set) var revision = 0
    private var styledRevision = -1
    private var styledLength = -1
    private var contexts: [LineContext] = []
    private var folded: Set<String>?
    private var columnsBySignature: [String: [CGFloat]?] = [:]

    /// The attributes of plain body text.
    func baseAttributes(_ look: LiveLook) -> [NSAttributedString.Key: Any] {
        [
            .font: look.font,
            .foregroundColor: look.dope.colors.foreground.uiColor,
            .paragraphStyle: NSParagraphStyle.default,
        ]
    }

    /// Whether `doc` is the analysis of `storage`'s current text.
    func isCurrent(_ storage: NSTextStorage) -> Bool {
        styledRevision == revision && styledLength == storage.length
    }

    /// The storage's characters changed (its delegate's report).
    func textChanged(_ edited: NSRange) {
        revision += 1
        // The characters an edit wrote took the typing attributes: their lines are restyled whatever their text.
        if let d = dirty {
            let lo = min(d.location, edited.location)
            dirty = NSRange(location: lo, length: max(NSMaxRange(d), NSMaxRange(edited)) - lo)
        } else {
            dirty = edited
        }
    }

    /// The characters edited since the last restyle (their union, generously).
    private var dirty: NSRange?

    /// Styles `storage` for `look` in a field `width` wide with `folded` headings (read-only) and the caret on
    /// `caretLine`; does nothing when nothing changed since the last time.
    @discardableResult
    func restyle(
        _ storage: NSTextStorage, look: LiveLook, width: CGFloat, folded: Set<String>? = nil, caretLine: Int = -1
    ) -> Bool {
        let full = look != self.look || width != self.width || doc == nil
        if !full && isCurrent(storage) && folded == self.folded && caretLine == self.caretLine { return false }
        let doc: LiveDoc
        if isCurrent(storage), let same = self.doc {
            doc = same
        } else {
            // The characters in one copy (a bridged string's UTF-16 view is read a unit at a time).
            var units = [UInt16](repeating: 0, count: storage.length)
            storage.mutableString.getCharacters(&units, range: NSRange(location: 0, length: storage.length))
            doc = live.analyze(units: units)
        }
        let folds = folded.map { LiveFolds.of(doc, folded: $0) } ?? LiveFolds()
        let newContexts = (0..<doc.lineCount).map { context(doc, $0, folds, caretLine) }
        var changed = IndexSet()
        if full || self.doc == nil {
            changed.insert(integersIn: 0..<doc.lineCount)
        } else if let oldDoc = self.doc {
            let old = oldDoc.lineTexts
            let new = doc.lineTexts
            var top = 0
            while top < old.count && top < new.count && old[top] == new[top] { top += 1 }
            var bottom = 0
            while bottom < old.count - top && bottom < new.count - top
                && old[old.count - 1 - bottom] == new[new.count - 1 - bottom] { bottom += 1 }
            changed.insert(integersIn: top..<(new.count - bottom))
            if let d = dirty {
                let a = doc.lineOf(min(d.location, doc.length))
                let b = doc.lineOf(min(NSMaxRange(d), doc.length))
                changed.insert(integersIn: a..<(b + 1))
            }
            for i in 0..<top where contexts[i] != newContexts[i] { changed.insert(i) }
            let shift = new.count - old.count
            for i in (new.count - bottom)..<new.count where contexts[i - shift] != newContexts[i] { changed.insert(i) }
        }
        // A table is laid out whole: a changed row restyles its table; a table not seen before is laid out.
        let signatures = doc.tables.map { signature(doc, $0) }
        for (t, table) in doc.tables.enumerated()
            where columnsBySignature[signatures[t]] == nil || changed.intersects(integersIn: table.header..<(table.last + 1)) {
            changed.insert(integersIn: table.header..<(table.last + 1))
        }
        self.doc = doc
        self.look = look
        self.width = width
        self.folds = folds
        self.folded = folded
        self.caretLine = caretLine
        styledRevision = revision
        styledLength = storage.length
        dirty = nil
        contexts = newContexts
        restyles += 1
        styledLines = changed.count
        storage.beginEditing()
        for r in changed.rangeView {
            let first = r.lowerBound
            let last = r.upperBound - 1
            let from = doc.starts[first]
            let to = min(doc.lineEnd(last) + 1, storage.length)
            if to > from { storage.setAttributes(baseAttributes(look), range: NSRange(location: from, length: to - from)) }
            for i in r where doc.tableOf[i] < 0 { style(i, doc, storage, look, folds) }
        }
        var columns: [String: [CGFloat]?] = [:]
        tableColumns = doc.tables.enumerated().map { t, table in
            let sig = signatures[t]
            let laid: [CGFloat]?
            if changed.contains(table.header) {
                laid = layOut(table, doc, storage, look: look, width: width)
            } else {
                laid = columnsBySignature[sig] ?? nil
            }
            columns[sig] = laid
            return laid
        }
        // Folded lines inside a table hide too.
        for t in doc.tables {
            for i in t.header...t.last where folds.hidden.contains(i) && changed.contains(i) { collapse(i, doc, storage) }
        }
        columnsBySignature = columns
        storage.endEditing()
        return true
    }

    private func signature(_ doc: LiveDoc, _ t: TableSpan) -> String {
        "\(t.header)|" + (t.header...t.last).map { keysText(doc, $0) }.joined(separator: "\n")
    }

    private func keysText(_ doc: LiveDoc, _ i: Int) -> String { doc.lineTexts[i] }

    private func context(_ doc: LiveDoc, _ i: Int, _ folds: LiveFolds, _ caretLine: Int) -> LineContext {
        let role = doc.lines[i].tableRole
        return LineContext(
            code: doc.code[i], fence: doc.isHiddenFence(i), table: role == nil ? -1 : role == .header ? 0 : role == .delimiter ? 1 : 2,
            first: doc.firstIndent(i), hang: doc.hang(i), quote: doc.quoteLevel(i), ordinal: doc.ordinal[i],
            gap: isGap(doc, i, caretLine), folded: folds.hidden.contains(i), top: i == 0,
            chevron: folds.headings[i] != nil
        )
    }

    /// Whether line `i` is a blank line drawn as the web's gap between blocks: blank, not the caret's, not the last.
    private func isGap(_ doc: LiveDoc, _ i: Int, _ caretLine: Int) -> Bool {
        doc.isBlank(i) && i != caretLine && i + 1 < doc.lineCount && doc.quoteLevel(i) == 0
    }

    /// The range of line `i` with its newline.
    private func paragraphRange(_ doc: LiveDoc, _ i: Int, _ length: Int) -> NSRange {
        let s = doc.starts[i]
        return NSRange(location: s, length: min(doc.lineEnd(i) + 1, length) - s)
    }

    private func hide(_ storage: NSTextStorage, _ r: NSRange) {
        guard r.length > 0 else { return }
        storage.addAttribute(.liveGlyph, value: LiveGlyph.hidden, range: r)
    }

    /// A blank of `width` points in place of the character at `at`.
    private func blank(_ storage: NSTextStorage, _ at: Int, _ width: CGFloat) {
        storage.addAttributes([.liveGlyph: LiveGlyph.space, .liveSpace: width], range: NSRange(location: at, length: 1))
    }

    /// Line `i` hidden by a fold: no glyphs, no height.
    private func collapse(_ i: Int, _ doc: LiveDoc, _ storage: NSTextStorage) {
        let p = paragraphRange(doc, i, storage.length)
        guard p.length > 0 else { return }
        let style = NSMutableParagraphStyle()
        style.minimumLineHeight = 0.01
        style.maximumLineHeight = 0.01
        storage.addAttributes([.paragraphStyle: style, .font: UIFont.systemFont(ofSize: 0.01)], range: p)
        // The newline stays a glyph: a hidden one would join the line to the next.
        hide(storage, NSRange(location: p.location, length: doc.lineEnd(i) - p.location))
    }

    // swiftlint:disable:next function_body_length cyclomatic_complexity
    private func style(_ i: Int, _ doc: LiveDoc, _ storage: NSTextStorage, _ look: LiveLook, _ folds: LiveFolds) {
        let length = storage.length
        let p = paragraphRange(doc, i, length)
        guard p.length > 0 || i == doc.lineCount - 1 else { return }
        if folds.hidden.contains(i) {
            collapse(i, doc, storage)
            return
        }
        let em = look.font.pointSize
        let colors = look.dope.colors
        let muted = colors.mutedForeground.uiColor
        let line = doc.lines[i]
        let s = doc.starts[i]
        func range(_ r: LiveRange) -> NSRange { NSRange(location: s + r.start, length: r.end - r.start) }
        func addTraits(_ traits: UIFontDescriptor.SymbolicTraits, _ r: NSRange) {
            embolden(storage, r, look, bold: traits.contains(.traitBold), italic: traits.contains(.traitItalic))
        }
        guard p.length > 0 else { return }

        // The paragraph: indents, a heading's space above, a code line's padding, a gap's height.
        let para = NSMutableParagraphStyle()
        var styled = false
        if doc.code[i] {
            para.firstLineHeadIndent = codePadEm * em
            para.headIndent = codePadEm * em
            para.tailIndent = -codePadEm * em
            styled = true
            if doc.isHiddenFence(i) {
                para.minimumLineHeight = gapEm * em
                para.maximumLineHeight = gapEm * em
            }
        } else if isGap(doc, i, caretLine) {
            para.minimumLineHeight = gapEm * em
            para.maximumLineHeight = gapEm * em
            styled = true
        } else {
            let first = doc.firstIndent(i) * em
            let hang = doc.hang(i) * em
            // The theme's body line height (the web's `line-height`): the room between lines and between items.
            para.lineSpacing = max(0, look.lineHeight - look.font.lineHeight)
            styled = true
            if first > 0 || hang > 0 {
                // The prefix has no glyphs: the first line starts under the content too.
                para.firstLineHeadIndent = hang
                para.headIndent = hang
                styled = true
            }
            // A foldable heading's text stops before its chevron.
            if folds.headings[i] != nil {
                para.tailIndent = -(chevronEm * em + em * 0.3)
                styled = true
            }
            if line.kind == .heading && i > 0 {
                para.paragraphSpacingBefore = em * 0.35
                styled = true
            }
            if line.isRule {
                para.minimumLineHeight = look.font.lineHeight
                styled = true
            }
        }
        if styled { storage.addAttribute(.paragraphStyle, value: para, range: p) }
        // A continuation line's own indent takes no room (the paragraph's indent is its item's).
        if doc.cont[i] >= 0 && line.indentEnd > 0 { hide(storage, NSRange(location: s, length: line.indentEnd)) }

        // Fonts that replace the body's, then traits over them, then ink, then what has no glyph.
        for r in line.ranges {
            switch r.style {
            case .heading1: storage.addAttribute(.font, value: look.font(size: em * 22 / 15, weight: headingWeight), range: range(r))
            case .heading2: storage.addAttribute(.font, value: look.font(size: em * 19 / 15, weight: headingWeight), range: range(r))
            case .heading3: storage.addAttribute(.font, value: look.font(size: em * 16 / 15, weight: headingWeight), range: range(r))
            case .codeBlock: storage.addAttribute(.font, value: UIFont.monospacedSystemFont(ofSize: em * 0.9, weight: .regular), range: range(r))
            default: break
            }
        }
        // A heading's prefix takes the heading's font (the line's height is the heading's).
        if line.kind == .heading, let h = line.ranges.first(where: { [.heading1, .heading2, .heading3].contains($0.style) }),
           let font = storage.attribute(.font, at: s + h.start, effectiveRange: nil) {
            storage.addAttribute(.font, value: font, range: NSRange(location: s, length: h.start))
        }
        for r in line.ranges {
            let nr = range(r)
            switch r.style {
            case .bold, .tableHeader: addTraits(.traitBold, nr)
            case .italic: addTraits(.traitItalic, nr)
            case .code:
                storage.enumerateAttribute(.font, in: nr) { value, sub, _ in
                    let size = (value as? UIFont)?.pointSize ?? em
                    storage.addAttribute(.font, value: UIFont.monospacedSystemFont(ofSize: size * 0.9, weight: .regular), range: sub)
                }
            default: break
            }
        }
        for r in line.ranges {
            let nr = range(r)
            switch r.style {
            case .quote, .done: storage.addAttribute(.foregroundColor, value: muted, range: nr)
            case .strike: storage.addAttribute(.strikethroughStyle, value: NSUnderlineStyle.single.rawValue, range: nr)
            case .link:
                storage.addAttributes([
                    .foregroundColor: colors.ring.uiColor, .underlineStyle: NSUnderlineStyle.single.rawValue,
                ], range: nr)
            case .chip: storage.addAttribute(.foregroundColor, value: muted, range: nr)
            case let .entity(scalar): storage.addAttribute(.liveScalar, value: scalar, range: nr)
            default: break
            }
        }
        // A link's target, for a tap in the read-only view.
        for span in line.spans {
            let open = (doc.text as NSString).substring(with: NSRange(location: s + span.open.lowerBound, length: span.open.count))
            guard open == "[" || open == "<" else { continue }
            let target: String
            if open == "[" {
                let t = span.close.count > 3 ? (doc.text as NSString).substring(with: NSRange(
                    location: s + span.close.lowerBound + 2, length: span.close.count - 3
                )) : ""
                target = String(t.split(separator: " ").first ?? "")
            } else {
                target = (doc.text as NSString).substring(with: NSRange(location: s + span.content.lowerBound, length: span.content.count))
            }
            if isOpenableLink(target), let url = URL(string: target) {
                storage.addAttribute(.link, value: url, range: NSRange(location: s + span.content.lowerBound, length: span.content.count))
            }
        }
        for r in line.ranges where r.style == .link {
            let nr = range(r)
            if storage.attribute(.link, at: nr.location, effectiveRange: nil) == nil {
                let t = (doc.text as NSString).substring(with: nr)
                if isOpenableLink(t), let url = URL(string: t) { storage.addAttribute(.link, value: url, range: nr) }
            }
        }
        for r in line.ranges where r.style.isHidden { hide(storage, range(r)) }
        // A line with every character hidden (an empty item, a closing fence) keeps a glyph of no width: null glyphs
        // after a newline belong to the fragment before it, so the line would have no glyph to place its box, caret
        // and height by (the last line none at all).
        let end = doc.lineEnd(i)
        if end > s,
           (s..<end).allSatisfy({ storage.attribute(.liveGlyph, at: $0, effectiveRange: nil) as? Int == LiveGlyph.hidden }) {
            blank(storage, end - 1, 0)
        }
        // A code span's and an attachment chip's markers: their first character is the chip's padding.
        for span in line.spans {
            let ns = doc.text as NSString
            let open = ns.substring(with: NSRange(location: s + span.open.lowerBound, length: span.open.count))
            let isCode = open.hasPrefix("`")
            let isChip = line.ranges.contains { $0.style == .chip && $0.start == span.content.lowerBound }
            guard isCode || isChip else { continue }
            blank(storage, s + span.open.lowerBound, chipPadEm * em)
            blank(storage, s + span.close.lowerBound, chipPadEm * em)
        }
    }

    /// Makes `r` bold and / or italic over the fonts it has (a heading's size kept, a bold run's italic kept).
    private func embolden(_ storage: NSTextStorage, _ r: NSRange, _ look: LiveLook, bold: Bool, italic: Bool) {
        storage.enumerateAttributes(in: r) { attrs, sub, _ in
            guard let f = attrs[.font] as? UIFont, f.pointSize > 1 else { return }
            let isBold = bold || attrs[.liveBold] != nil
            let isItalic = italic || attrs[.liveItalic] != nil
            let heading = f.pointSize > look.font.pointSize + 0.5
            var font = isBold && !heading ? look.font(size: f.pointSize, weight: boldWeight) : f
            if isItalic { font = font.slanted() }
            var add: [NSAttributedString.Key: Any] = [.font: font]
            if isBold { add[.liveBold] = true }
            if isItalic { add[.liveItalic] = true }
            storage.addAttributes(add, range: sub)
        }
    }

    /// Lines up `table`'s columns when it fits in `width`: the column lines it was laid out on, else nil (its pipes and
    /// delimiter row stay, dimmed).
    // swiftlint:disable:next function_body_length
    private func layOut(
        _ table: TableSpan, _ doc: LiveDoc, _ storage: NSTextStorage, look: LiveLook, width: CGFloat
    ) -> [CGFloat]? {
        let em = look.font.pointSize
        let muted = look.dope.colors.mutedForeground.uiColor
        for i in table.header...table.last {
            let p = paragraphRange(doc, i, storage.length)
            if p.length > 0 { storage.setAttributes(baseAttributes(look), range: p) }
            styleCells(i, doc, storage, look)
        }
        let rows = (table.header...table.last).filter { $0 != table.delimiter }
        func cells(_ i: Int) -> (segments: [Range<Int>], cells: [Range<Int>]) {
            if let row = doc.lines[i].tableRow { return (row.segments, row.cells) }
            // A row without a pipe: one cell.
            let s = U16((storage.string as NSString).substring(with: NSRange(
                location: doc.starts[i], length: doc.lineEnd(i) - doc.starts[i]
            )))
            var lo = 0
            var hi = s.count
            while lo < hi && isWs(s[lo]) { lo += 1 }
            while hi > lo && isWs(s[hi - 1]) { hi -= 1 }
            return ([0..<s.count], [lo..<hi])
        }
        func measure(_ i: Int, _ c: Range<Int>) -> CGFloat {
            guard !c.isEmpty else { return 0 }
            let sub = NSMutableAttributedString(attributedString: storage.attributedSubstring(
                from: NSRange(location: doc.starts[i] + c.lowerBound, length: c.count)
            ))
            // What has no glyph has no width; a chip's padding is a space's.
            sub.enumerateAttribute(.liveGlyph, in: NSRange(location: 0, length: sub.length), options: .reverse) { v, r, _ in
                if v as? Int == LiveGlyph.hidden {
                    sub.deleteCharacters(in: r)
                } else if v as? Int == LiveGlyph.space {
                    sub.replaceCharacters(in: r, with: " ")
                }
            }
            sub.removeAttribute(.paragraphStyle, range: NSRange(location: 0, length: sub.length))
            return ceil(sub.size().width)
        }
        var widths = [CGFloat](repeating: minColumnEm * em, count: table.columns)
        var measured: [Int: [CGFloat]] = [:]
        for i in rows {
            let row = cells(i)
            var ws: [CGFloat] = []
            for (k, c) in row.cells.enumerated() {
                let w = measure(i, c)
                ws.append(w)
                if k < table.columns { widths[k] = max(widths[k], w) }
            }
            measured[i] = ws
        }
        let pad = cellPadEm * em
        let columns = widths.map { $0 + 2 * pad }
        var lines: [CGFloat] = [0]
        for w in columns { lines.append((lines.last ?? 0) + w) }
        guard width > 0, (lines.last ?? 0) <= width - 1 else {
            // Too wide to line up: a row per line, its inner pipes thin muted separators, its outer pipes and the
            // delimiter row not drawn.
            for i in table.header...table.last where i != table.delimiter {
                let pipes = doc.lines[i].tableRow?.pipes ?? []
                let row = doc.lines[i].tableRow
                for p in pipes {
                    let nr = NSRange(location: doc.starts[i] + p, length: 1)
                    let outer = row.map { r in !r.segments.contains { $0.lowerBound > p } || !r.segments.contains { $0.upperBound <= p } } ?? false
                    if outer {
                        hide(storage, nr)
                    } else {
                        storage.addAttribute(.foregroundColor, value: muted, range: nr)
                    }
                }
            }
            for i in table.header...table.last where i != table.delimiter {
                guard let row = doc.lines[i].tableRow, let first = row.segments.first, let last = row.segments.last,
                      let c0 = row.cells.first, let cn = row.cells.last else { continue }
                let s = doc.starts[i]
                hide(storage, NSRange(location: s + first.lowerBound, length: c0.lowerBound - first.lowerBound))
                hide(storage, NSRange(location: s + cn.upperBound, length: last.upperBound - cn.upperBound))
            }
            let flat = NSMutableParagraphStyle()
            flat.minimumLineHeight = 0.01
            flat.maximumLineHeight = 0.01
            let d = paragraphRange(doc, table.delimiter, storage.length)
            storage.addAttributes([.paragraphStyle: flat, .font: UIFont.systemFont(ofSize: 0.01)], range: d)
            hide(storage, NSRange(location: d.location, length: doc.lineEnd(table.delimiter) - d.location))
            return nil
        }
        // The delimiter row: no glyphs, no height.
        let delimiter = paragraphRange(doc, table.delimiter, storage.length)
        let flat = NSMutableParagraphStyle()
        flat.minimumLineHeight = 0.01
        flat.maximumLineHeight = 0.01
        storage.addAttributes([.paragraphStyle: flat, .font: UIFont.systemFont(ofSize: 0.01)], range: delimiter)
        hide(storage, NSRange(location: delimiter.location, length: doc.lineEnd(table.delimiter) - delimiter.location))
        let style = NSMutableParagraphStyle()
        style.firstLineHeadIndent = pad
        style.headIndent = pad
        style.paragraphSpacingBefore = em * 0.3
        style.paragraphSpacing = em * 0.3
        for i in rows {
            let s = doc.starts[i]
            let end = doc.lineEnd(i)
            storage.addAttribute(
                .paragraphStyle, value: style, range: NSRange(location: s, length: min(end + 1, storage.length) - s)
            )
            for p in doc.lines[i].tableRow?.pipes ?? [] { hide(storage, NSRange(location: s + p, length: 1)) }
            let row = cells(i)
            for (k, seg) in row.segments.enumerated() {
                let c = row.cells[k]
                // The spaces around the cell's content take no room: the padding is the column's.
                hide(storage, NSRange(location: s + seg.lowerBound, length: c.lowerBound - seg.lowerBound))
                hide(storage, NSRange(location: s + c.upperBound, length: seg.upperBound - c.upperBound))
                guard k < table.columns else { continue }
                // The rest of the column's width: a blank in place of the cell's closing pipe, else kerning on its last
                // character.
                let w = columns[k] - (measured[i]?[k] ?? 0)
                if s + seg.upperBound < end {
                    blank(storage, s + seg.upperBound, w)
                } else if !c.isEmpty {
                    storage.addAttribute(.kern, value: w, range: NSRange(location: s + c.upperBound - 1, length: 1))
                }
            }
        }
        return lines
    }

    /// A table row's fonts, traits and ink (its pipes are the layout's).
    private func styleCells(_ i: Int, _ doc: LiveDoc, _ storage: NSTextStorage, _ look: LiveLook) {
        let s = doc.starts[i]
        let line = doc.lines[i]
        for r in line.ranges {
            let nr = NSRange(location: s + r.start, length: r.end - r.start)
            switch r.style {
            case .bold, .tableHeader:
                storage.enumerateAttribute(.font, in: nr) { v, sub, _ in
                    if v is UIFont { self.embolden(storage, sub, look, bold: true, italic: false) }
                }
            case .italic:
                storage.enumerateAttribute(.font, in: nr) { v, sub, _ in
                    if v is UIFont { self.embolden(storage, sub, look, bold: false, italic: true) }
                }
            case .code:
                storage.addAttribute(.font, value: UIFont.monospacedSystemFont(ofSize: look.font.pointSize * 0.9, weight: .regular), range: nr)
            case .strike: storage.addAttribute(.strikethroughStyle, value: NSUnderlineStyle.single.rawValue, range: nr)
            case .link:
                storage.addAttributes([
                    .foregroundColor: look.dope.colors.ring.uiColor, .underlineStyle: NSUnderlineStyle.single.rawValue,
                ], range: nr)
            case .marker, .hidden: hide(storage, nr)
            case let .entity(scalar): storage.addAttribute(.liveScalar, value: scalar, range: nr)
            default: break
            }
        }
    }
}

extension UIFont {
    /// The font with `traits` added (unchanged when the family has no such face).
    func adding(_ traits: UIFontDescriptor.SymbolicTraits) -> UIFont {
        guard let d = fontDescriptor.withSymbolicTraits(fontDescriptor.symbolicTraits.union(traits)) else { return self }
        return UIFont(descriptor: d, size: pointSize)
    }

    func sized(_ size: CGFloat) -> UIFont { withSize(size) }

    /// The italic face, or the font slanted as a browser synthesizes it when the family has none.
    func slanted() -> UIFont {
        let italic = adding(.traitItalic)
        if italic.fontDescriptor.symbolicTraits.contains(.traitItalic) && italic.fontName != fontName { return italic }
        var skew = CGAffineTransform(a: 1, b: 0, c: 0.2, d: 1, tx: 0, ty: 0)
        return CTFontCreateCopyWithAttributes(self as CTFont, pointSize, &skew, nil) as UIFont
    }
}

/// The layout manager's delegate: a character marked `liveGlyph` gets no glyph or a blank of its width, an entity's
/// first character the glyph of its scalar. TextKit 1 lays out on the main thread.
nonisolated final class LiveGlyphs: NSObject, NSLayoutManagerDelegate {
    func layoutManager(
        _ layoutManager: NSLayoutManager, shouldGenerateGlyphs glyphs: UnsafePointer<CGGlyph>,
        properties props: UnsafePointer<NSLayoutManager.GlyphProperty>, characterIndexes charIndexes: UnsafePointer<Int>,
        font aFont: UIFont, forGlyphRange glyphRange: NSRange
    ) -> Int {
        guard let storage = layoutManager.textStorage else { return 0 }
        let count = glyphRange.length
        var newProps: [NSLayoutManager.GlyphProperty]?
        var newGlyphs: [CGGlyph]?
        var runStart = 0
        var runEnd = -1
        var kind: Int?
        var scalar: UInt32?
        for k in 0..<count {
            let ci = charIndexes[k]
            if ci < runStart || ci >= runEnd {
                guard ci < storage.length else { continue }
                var eff = NSRange()
                let attrs = storage.attributes(at: ci, effectiveRange: &eff)
                kind = attrs[.liveGlyph] as? Int
                scalar = attrs[.liveScalar] as? UInt32
                runStart = eff.location
                runEnd = NSMaxRange(eff)
            }
            if kind == LiveGlyph.hidden {
                if newProps == nil { newProps = Array(UnsafeBufferPointer(start: props, count: count)) }
                newProps?[k] = .null
            } else if kind == LiveGlyph.space {
                if newProps == nil { newProps = Array(UnsafeBufferPointer(start: props, count: count)) }
                newProps?[k] = .controlCharacter
            } else if let scalar, scalar <= 0xFFFF, ci == 0 || storage.attribute(.liveScalar, at: ci - 1, effectiveRange: nil) == nil {
                var unit = UniChar(scalar)
                var g: CGGlyph = 0
                if CTFontGetGlyphsForCharacters(aFont as CTFont, &unit, &g, 1), g != 0 {
                    if newGlyphs == nil { newGlyphs = Array(UnsafeBufferPointer(start: glyphs, count: count)) }
                    newGlyphs?[k] = g
                }
            }
        }
        guard newProps != nil || newGlyphs != nil else { return 0 }
        let p = newProps ?? Array(UnsafeBufferPointer(start: props, count: count))
        let g = newGlyphs ?? Array(UnsafeBufferPointer(start: glyphs, count: count))
        layoutManager.setGlyphs(g, properties: p, characterIndexes: charIndexes, font: aFont, forGlyphRange: glyphRange)
        return count
    }

    func layoutManager(
        _ layoutManager: NSLayoutManager, shouldUse action: NSLayoutManager.ControlCharacterAction,
        forControlCharacterAt charIndex: Int
    ) -> NSLayoutManager.ControlCharacterAction {
        guard let storage = layoutManager.textStorage, charIndex < storage.length,
              storage.attribute(.liveGlyph, at: charIndex, effectiveRange: nil) as? Int == LiveGlyph.space else { return action }
        return .whitespace
    }

    func layoutManager(
        _ layoutManager: NSLayoutManager, boundingBoxForControlGlyphAt glyphIndex: Int, for textContainer: NSTextContainer,
        proposedLineFragment proposedRect: CGRect, glyphPosition: CGPoint, characterIndex charIndex: Int
    ) -> CGRect {
        let width = layoutManager.textStorage.flatMap {
            charIndex < $0.length ? $0.attribute(.liveSpace, at: charIndex, effectiveRange: nil) as? CGFloat : nil
        } ?? 0
        return CGRect(x: glyphPosition.x, y: 0, width: width, height: 0)
    }
}

/// A restyle's result, for drawing.
nonisolated struct LiveDecor: Sendable {
    let doc: LiveDoc
    let look: LiveLook
    let tableColumns: [[CGFloat]?]
    let folds: LiveFolds
}

/// Draws what the field's attributes leave room for: code grounds and chips, quote bars, bullets, numbers, checkboxes,
/// rules, table grids and fold chevrons.
nonisolated final class LiveLayoutManager: NSLayoutManager {
    /// What the last restyle laid out (the field sets it on the main thread, where TextKit 1 draws).
    nonisolated(unsafe) var decor: LiveDecor?

    override func drawBackground(forGlyphRange glyphsToShow: NSRange, at origin: CGPoint) {
        super.drawBackground(forGlyphRange: glyphsToShow, at: origin)
        drawDecorations(glyphsToShow, origin)
    }

    // swiftlint:disable:next function_body_length cyclomatic_complexity
    private func drawDecorations(_ glyphsToShow: NSRange, _ origin: CGPoint) {
        guard let decor, let storage = textStorage, decor.doc.length == storage.length, storage.length > 0,
              let container = textContainers.first, let ctx = UIGraphicsGetCurrentContext() else { return }
        let doc = decor.doc
        let look = decor.look
        let colors = look.dope.colors
        let em = look.font.pointSize
        let chars = characterRange(forGlyphRange: glyphsToShow, actualGlyphRange: nil)
        let first = doc.lineOf(chars.location)
        let last = doc.lineOf(max(chars.location, NSMaxRange(chars) - 1))
        let fullWidth = container.size.width
        let hair = 1 / max(abs(ctx.userSpaceToDeviceSpaceTransform.a), 1)

        for block in doc.codeBlocks where block.upperBound >= first && block.lowerBound <= last {
            let r = rect(doc, block.lowerBound, block.upperBound)
            let ground = CGRect(x: origin.x, y: origin.y + r.minY, width: fullWidth, height: r.height)
            ctx.setFillColor(colors.muted.cgColor)
            let corner = min(look.dope.shapes.radiusLg, 10, ground.height / 2)
            ctx.addPath(CGPath(roundedRect: ground, cornerWidth: corner, cornerHeight: corner, transform: nil))
            ctx.fillPath()
        }
        for i in first...last where !doc.code[i] && !decor.folds.hidden.contains(i) {
            let line = doc.lines[i]
            // Inline code chips.
            for span in doc.spans(i) where doc.mark(of: span) == .code || line.ranges.contains(where: {
                $0.style == .chip && doc.starts[i] + $0.start == span.content.lowerBound
            }) {
                let pad = chipPadEm * em
                for r in glyphRects(span.content) {
                    let chip = CGRect(
                        x: origin.x + r.minX - pad, y: origin.y + r.minY + 1, width: r.width + 2 * pad, height: r.height - 2
                    )
                    ctx.setFillColor(colors.muted.cgColor)
                    let corner = min(look.dope.shapes.radiusSm, 5, chip.height / 2)
                    ctx.addPath(CGPath(roundedRect: chip, cornerWidth: corner, cornerHeight: corner, transform: nil))
                    ctx.fillPath()
                }
            }
            let quotes = doc.quoteLevel(i)
            if quotes > 0 {
                let r = rect(doc, i, i)
                ctx.setFillColor(colors.border.cgColor)
                for k in 0..<quotes {
                    let x = origin.x + CGFloat(k) * quoteGutterEm * em + 1
                    ctx.fill(CGRect(x: x, y: origin.y + r.minY, width: 3, height: r.height))
                }
            }
            if line.isRule && doc.tableOf[i] < 0 {
                let r = rect(doc, i, i)
                ctx.setFillColor(colors.border.cgColor)
                ctx.fill(CGRect(x: origin.x + doc.lead(i) * em, y: origin.y + r.midY, width: fullWidth - doc.lead(i) * em, height: hair * 2))
            }
            guard line.isItem, let base = baseline(doc, i) else { continue }
            let x0 = origin.x + base.fragment.minX + doc.firstIndent(i) * em
            let lineFont = storage.attribute(.font, at: max(doc.contentStart(i) - 1, doc.starts[i]), effectiveRange: nil) as? UIFont
                ?? look.font
            switch line.kind {
            case .bullet:
                let cx = x0 + doc.gutter[i] * em * 0.42
                let cy = origin.y + base.y - lineFont.xHeight / 2
                let radius = em * 0.15
                let dot = CGRect(x: cx - radius, y: cy - radius, width: 2 * radius, height: 2 * radius)
                ctx.setFillColor(colors.mutedForeground.cgColor)
                ctx.setStrokeColor(colors.mutedForeground.cgColor)
                switch doc.depth[i] % 3 {
                case 0: ctx.fillEllipse(in: dot)
                case 1:
                    ctx.setLineWidth(max(em * 0.08, 1))
                    ctx.strokeEllipse(in: dot.insetBy(dx: em * 0.04, dy: em * 0.04))
                default: ctx.fill(dot.insetBy(dx: em * 0.02, dy: em * 0.02))
                }
            case .ordered:
                let label = "\(doc.ordinal[i])." as NSString
                let attrs: [NSAttributedString.Key: Any] = [.font: lineFont, .foregroundColor: colors.mutedForeground.uiColor]
                let size = label.size(withAttributes: attrs)
                let right = x0 + doc.gutter[i] * em - em * 0.35
                label.draw(at: CGPoint(x: right - size.width, y: origin.y + base.y - lineFont.ascender), withAttributes: attrs)
            case .task:
                let box = boxRect(doc, i, look, base: base)
                CheckboxArt.draw(
                    in: ctx, rect: box.offsetBy(dx: origin.x, dy: origin.y), checked: line.checked, colors: colors,
                    radius: look.dope.shapes.radiusCheck
                )
            default: break
            }
        }
        for (t, table) in doc.tables.enumerated() where table.last >= first && table.header <= last {
            guard t < decor.tableColumns.count, let columns = decor.tableColumns[t] else { continue }
            let rows = (table.header...table.last).filter { $0 != table.delimiter && !decor.folds.hidden.contains($0) }
            let rects = rows.map { rect(doc, $0, $0) }
            guard let top = rects.first, let bottom = rects.last else { continue }
            let x0 = origin.x + top.minX
            let right = x0 + (columns.last ?? 0)
            ctx.setFillColor(colors.muted.cgColor)
            ctx.fill(CGRect(x: x0, y: origin.y + top.minY, width: right - x0, height: top.height))
            ctx.setFillColor(colors.border.cgColor)
            for r in rects {
                ctx.fill(CGRect(x: x0, y: origin.y + r.minY, width: right - x0, height: hair))
            }
            ctx.fill(CGRect(x: x0, y: origin.y + bottom.maxY - hair, width: right - x0, height: hair))
            for c in columns {
                let x = min(x0 + c, right - hair)
                ctx.fill(CGRect(x: x, y: origin.y + top.minY, width: hair, height: bottom.maxY - top.minY))
            }
        }
        for (i, heading) in decor.folds.headings where i >= first && i <= last {
            let r = chevronRect(doc, i, look)
            drawChevron(ctx, r.offsetBy(dx: origin.x, dy: origin.y), folded: heading.folded, color: colors.mutedForeground)
            // A folded heading ends in an ellipsis (the web's `.is-folded::after`).
            guard heading.folded, doc.lineEnd(i) > doc.contentStart(i),
                  let font = storage.attribute(.font, at: doc.lineEnd(i) - 1, effectiveRange: nil) as? UIFont,
                  let end = glyphRects((doc.lineEnd(i) - 1)..<doc.lineEnd(i)).last else { continue }
            let attrs: [NSAttributedString.Key: Any] = [.font: font, .foregroundColor: colors.mutedForeground.uiColor]
            (" …" as NSString).draw(at: CGPoint(x: origin.x + end.maxX, y: origin.y + end.minY), withAttributes: attrs)
        }
    }

    private func drawChevron(_ ctx: CGContext, _ r: CGRect, folded: Bool, color: RGBA) {
        let s = min(r.width, r.height) * 0.28
        let c = CGPoint(x: r.midX, y: r.midY)
        ctx.saveGState()
        ctx.setStrokeColor(color.cgColor)
        ctx.setLineWidth(max(s * 0.45, 1.5))
        ctx.setLineCap(.round)
        ctx.setLineJoin(.round)
        if folded {
            ctx.move(to: CGPoint(x: c.x - s / 2, y: c.y - s))
            ctx.addLine(to: CGPoint(x: c.x + s / 2, y: c.y))
            ctx.addLine(to: CGPoint(x: c.x - s / 2, y: c.y + s))
        } else {
            ctx.move(to: CGPoint(x: c.x - s, y: c.y - s / 2))
            ctx.addLine(to: CGPoint(x: c.x, y: c.y + s / 2))
            ctx.addLine(to: CGPoint(x: c.x + s, y: c.y - s / 2))
        }
        ctx.strokePath()
        ctx.restoreGState()
    }

    /// The union of the line fragments of lines `a...b` (an empty line's own fragment; the extra one after a final
    /// newline).
    func rect(_ doc: LiveDoc, _ a: Int, _ b: Int) -> CGRect {
        let end = doc.lineEnd(b)
        let length = textStorage?.length ?? 0
        if doc.starts[a] >= length { return extraLineFragmentRect }
        // From the line's first drawn glyph: null glyphs after a newline belong to the fragment before it.
        var start = doc.starts[a]
        let last = min(doc.lineEnd(a), length - 1)
        while start < last && propertyForGlyph(at: glyphIndexForCharacter(at: start)) == .null { start += 1 }
        let glyphs = glyphRange(forCharacterRange: NSRange(location: start, length: max(end - start, 1)), actualCharacterRange: nil)
        var out = CGRect.null
        enumerateLineFragments(forGlyphRange: glyphs) { r, _, _, _, _ in out = out.union(r) }
        return out.isNull ? .zero : out
    }

    /// The rects of the glyphs of the characters `chars` (one per line fragment), in the container's coordinates.
    func glyphRects(_ chars: Range<Int>) -> [CGRect] {
        guard let container = textContainers.first else { return [] }
        let glyphs = glyphRange(forCharacterRange: NSRange(location: chars.lowerBound, length: chars.count), actualCharacterRange: nil)
        var out: [CGRect] = []
        enumerateEnclosingRects(
            forGlyphRange: glyphs, withinSelectedGlyphRange: NSRange(location: NSNotFound, length: 0), in: container
        ) { r, _ in out.append(r) }
        return out
    }

    /// The first line fragment of line `i` and its baseline's y (the content's first character, else the line's end).
    func baseline(_ doc: LiveDoc, _ i: Int) -> (fragment: CGRect, y: CGFloat)? {
        let length = textStorage?.length ?? 0
        let content = doc.contentStart(i)
        var at = min(content, max(doc.lineEnd(i), doc.starts[i]))
        // Its content empty: its last (no-width) glyph, not the newline (a newline's place has no baseline).
        if at >= doc.lineEnd(i) && doc.lineEnd(i) > doc.starts[i] { at = doc.lineEnd(i) - 1 }
        if at >= length {
            // The last line, empty: the extra fragment, or the fragment of the line's own (hidden) characters.
            if doc.starts[i] < length {
                let glyph = glyphIndexForCharacter(at: doc.starts[i])
                let fragment = lineFragmentRect(forGlyphAt: glyph, effectiveRange: nil)
                return (fragment, fragment.minY + location(forGlyphAt: glyph).y)
            }
            let fragment = extraLineFragmentRect
            guard fragment.height > 0 else { return nil }
            let font = (textStorage?.length ?? 0) > 0
                ? textStorage?.attribute(.font, at: length - 1, effectiveRange: nil) as? UIFont : nil
            return (fragment, fragment.minY + (font?.ascender ?? fragment.height * 0.8))
        }
        let glyph = glyphIndexForCharacter(at: at)
        let fragment = lineFragmentRect(forGlyphAt: glyph, effectiveRange: nil)
        return (fragment, fragment.minY + location(forGlyphAt: glyph).y)
    }

    /// Task line `i`'s box, in the container's coordinates: in the gutter's start, centred on the first line's text.
    func boxRect(_ doc: LiveDoc, _ i: Int, _ look: LiveLook, base: (fragment: CGRect, y: CGFloat)? = nil) -> CGRect {
        guard let base = base ?? baseline(doc, i) else { return .null }
        let em = look.font.pointSize
        let side = round(boxEm * em)
        let x = base.fragment.minX + doc.firstIndent(i) * em
        let centre = base.y - look.font.capHeight / 2
        return CGRect(x: x, y: round(centre - side / 2), width: side, height: side)
    }

    /// Heading line `i`'s fold chevron, in the container's coordinates: at the line's end.
    func chevronRect(_ doc: LiveDoc, _ i: Int, _ look: LiveLook) -> CGRect {
        guard let base = baseline(doc, i), let container = textContainers.first else { return .null }
        let side = look.font.pointSize * chevronEm
        let font = textStorage.flatMap { doc.contentStart(i) < $0.length
            ? $0.attribute(.font, at: doc.contentStart(i), effectiveRange: nil) as? UIFont : nil } ?? look.font
        let centre = base.y - font.capHeight / 2
        return CGRect(x: container.size.width - side, y: centre - side / 2, width: side, height: side)
    }
}

/// The field's text container: never shorter than its text. A text view that does not scroll sets its container to its
/// own height on every resize; the text below would go unlaid, and each new line (the view grows) would lay the whole text
/// out again (a dropped keystroke at 600 lines).
nonisolated final class LiveTextContainer: NSTextContainer {
    override var size: CGSize {
        get { super.size }
        set { super.size = CGSize(width: newValue.width, height: .greatestFiniteMagnitude) }
    }
}

/// The pasteboard type the field copies its Markdown source as (other apps get the text as shown).
nonisolated let markdownPasteboardType = "app.todopia.markdown"

/// The description's field: a TextKit 1 text view over a `LiveLayoutManager`, drawing its own checklist boxes.
final class LiveTextView: UITextView, UIGestureRecognizerDelegate, NSTextStorageDelegate {
    let styler = LiveStyler()
    private let glyphs = LiveGlyphs()
    /// The theme and font; a change restyles on the next `restyle()`.
    var look: LiveLook?
    /// The folded headings (fold keys), and the store's as last seen.
    var folded: Set<String> = []
    var storeFolds: Set<String>?
    /// Whether headings fold (read-only, on a task: a draft has no folds).
    var showsFolds = false
    /// A box was tapped: the task it belongs to.
    var onToggleTask: ((LiveTask) -> Void)?
    /// A heading's chevron was tapped: its fold key.
    var onToggleFold: ((String) -> Void)?
    /// The folds changed by the text or the caret (a folded heading renamed or gone, a section the caret entered): the
    /// new keys, in the text's order, for the device's store.
    var onSetFolds: (([String]) -> Void)?
    /// A tap on the read-only text: start editing with the caret at the offset.
    var onEditAt: ((Int) -> Void)?
    /// Replaces `range` by text the field wrote itself (a paste, a cut): the coordinator's edit rules.
    var onReplace: ((NSRange, String) -> Void)?
    /// The text last handed to the binding or taken from it: an update with the same string compares nothing.
    var boundText: String?
    /// The last height the field measured, for the width, restyle and look it measured at.
    struct Fit: Equatable {
        let width: CGFloat
        let revision: Int
        let look: LiveLook?
    }

    var lastFit: (key: Fit, height: CGFloat)?

    /// UIKit asks a text view that does not scroll for its size after every edit, and its own answer lays the text out
    /// again: the answer is the kept layout's (at the view's width).
    override var intrinsicContentSize: CGSize {
        guard !isScrollEnabled, bounds.width > 0 else { return super.intrinsicContentSize }
        return CGSize(width: UIView.noIntrinsicMetric, height: fittingHeight(width: bounds.width))
    }

    override func sizeThatFits(_ size: CGSize) -> CGSize {
        guard !isScrollEnabled, abs(size.width - bounds.width) < 0.5, bounds.width > 0 else { return super.sizeThatFits(size) }
        return CGSize(width: size.width, height: fittingHeight(width: bounds.width))
    }

    /// The height the text needs at `width`, from the layout the view keeps (`UITextView.sizeThatFits` lays the text
    /// out again each time: 45 ms for 600 lines in a debug build, on every keystroke).
    func fittingHeight(width: CGFloat) -> CGFloat {
        if width > 0, width < 100_000, abs(bounds.width - width) > 0.5 {
            frame.size.width = width
            restyle()
        }
        layoutManager.ensureLayout(for: textContainer)
        let used = layoutManager.usedRect(for: textContainer)
        return ceil(used.maxY + textContainerInset.top + textContainerInset.bottom)
    }

    /// Where copy and paste go (the general pasteboard; tests use a named one).
    var pasteboard: UIPasteboard = .general
    private lazy var tap = UITapGestureRecognizer(target: self, action: #selector(tapped(_:)))

    init() {
        let storage = NSTextStorage()
        let layout = LiveLayoutManager()
        storage.addLayoutManager(layout)
        let container = LiveTextContainer(size: CGSize(width: 0, height: CGFloat.greatestFiniteMagnitude))
        container.widthTracksTextView = true
        layout.addTextContainer(container)
        super.init(frame: .zero, textContainer: container)
        layout.delegate = glyphs
        storage.delegate = self
        // Markdown is typed as written: `---` stays three hyphens (a rule, a table's delimiter), quotes stay straight,
        // a paste is not padded with spaces.
        smartDashesType = .no
        smartQuotesType = .no
        smartInsertDeleteType = .no
        dataDetectorTypes = []
        // Links look as the styler draws them.
        linkTextAttributes = [:]
        tap.delegate = self
        addGestureRecognizer(tap)
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { nil }

    func textStorage(
        _ textStorage: NSTextStorage, didProcessEditing editedMask: NSTextStorage.EditActions, range editedRange: NSRange,
        changeInLength delta: Int
    ) {
        if editedMask.contains(.editedCharacters) { styler.textChanged(editedRange) }
    }

    /// The line the caret is on (a blank line there is a whole line, not a gap), -1 without one.
    private var caretLine: Int {
        guard isFirstResponder, selectedRange.length == 0, let doc = styler.doc, styler.isCurrent(textStorage) else { return -1 }
        return doc.lineOf(selectedRange.location)
    }

    /// Brings the storage's look up to date with its text, the look, the width, the folds and the caret's line (never
    /// under a composition).
    func restyle() {
        guard let look, markedTextRange == nil else { return }
        let width = textContainer.size.width
        // The caret's line is read from the analysis of the current text: analyse first when the text is new.
        let old = styler.doc
        let textChanged = !styler.isCurrent(textStorage)
        if textChanged {
            styler.restyle(textStorage, look: look, width: width, folded: showsFolds ? folded : nil, caretLine: styler.caretLine)
        }
        if showsFolds, !folded.isEmpty, let doc = styler.doc {
            followFolds(old: textChanged ? old : nil, doc)
        }
        styler.restyle(textStorage, look: look, width: width, folded: showsFolds ? folded : nil, caretLine: caretLine)
        guard let doc = styler.doc else { return }
        (layoutManager as? LiveLayoutManager)?.decor = LiveDecor(
            doc: doc, look: look, tableColumns: styler.tableColumns, folds: styler.folds
        )
        typingAttributes = typingLook(doc, look)
    }

    /// The folds follow the text and the caret (web `folds.ts`): carried over an edit (a renamed folded heading stays
    /// folded under its new key, one gone drops its fold), and opened where the caret or a selection lands, so nothing
    /// is edited out of sight. A change goes to the device's store.
    private func followFolds(old: LiveDoc?, _ doc: LiveDoc) {
        let heads = foldHeadings(doc)
        var keys = folded
        if let old { keys = carriedFolds(from: old, to: doc, keys) }
        if isFirstResponder || selectedRange.length > 0, doc.length >= NSMaxRange(selectedRange) {
            let a = doc.lineOf(selectedRange.location)
            let b = doc.lineOf(NSMaxRange(selectedRange))
            keys = unfolded(doc, keys, lines: a...max(a, b), heads: heads)
        }
        guard keys != folded else { return }
        folded = keys
        let ordered = heads.map(\.key).filter { keys.contains($0) }
        // Not inside SwiftUI's update of the view (the store is observed state).
        DispatchQueue.main.async { [weak self] in self?.onSetFolds?(ordered) }
    }

    /// The attributes typed text takes at the caret: the line's paragraph and font (never a hidden marker's look).
    private func typingLook(_ doc: LiveDoc, _ look: LiveLook) -> [NSAttributedString.Key: Any] {
        var attrs = styler.baseAttributes(look)
        let p = selectedRange.location
        guard textStorage.length > 0 else { return attrs }
        let i = doc.lineOf(min(p, doc.length))
        let at = min(max(doc.starts[i], min(p, textStorage.length) - 1), textStorage.length - 1)
        guard at >= 0 else { return attrs }
        let here = textStorage.attributes(at: at, effectiveRange: nil)
        if let para = here[.paragraphStyle] { attrs[.paragraphStyle] = para }
        if let font = here[.font] as? UIFont, here[.liveGlyph] == nil, font.pointSize > 1 { attrs[.font] = font }
        if let ink = here[.foregroundColor], here[.liveGlyph] == nil { attrs[.foregroundColor] = ink }
        return attrs
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        // Tables line up to the width.
        if textContainer.size.width != styler.width { restyle() }
    }

    // MARK: Boxes, chevrons and taps

    private var layout: LiveLayoutManager? { layoutManager as? LiveLayoutManager }

    /// The checklist boxes' rects in the view (tests, taps).
    var boxRects: [CGRect] {
        guard let look, let doc = styler.doc, styler.isCurrent(textStorage), let layout else { return [] }
        layout.ensureLayout(for: textContainer)
        return doc.tasks.filter { !styler.folds.hidden.contains($0.line) }.map {
            layout.boxRect(doc, $0.line, look).offsetBy(dx: textContainerInset.left, dy: textContainerInset.top)
        }
    }

    /// The task whose box (with a finger's margin) is under `point`.
    private func task(at point: CGPoint) -> Int? {
        guard let look, let doc = styler.doc, styler.isCurrent(textStorage), let layout else { return nil }
        let em = look.font.pointSize
        for (k, t) in doc.tasks.enumerated() where !styler.folds.hidden.contains(t.line) {
            let box = layout.boxRect(doc, t.line, look).offsetBy(dx: textContainerInset.left, dy: textContainerInset.top)
            let grow = max(0, (DopeMetrics.touchTarget - box.height) / 2)
            let target = CGRect(x: box.minX - 10, y: box.minY - grow, width: box.width + 10 + em * 0.4, height: box.height + 2 * grow)
            if target.contains(point) { return k }
        }
        return nil
    }

    private func fold(at point: CGPoint) -> String? {
        guard showsFolds, let look, let doc = styler.doc, let layout else { return nil }
        for (i, h) in styler.folds.headings {
            let r = layout.chevronRect(doc, i, look).offsetBy(dx: textContainerInset.left, dy: textContainerInset.top)
            if r.insetBy(dx: -12, dy: -8).contains(point) { return h.key }
        }
        return nil
    }

    private func isLink(at point: CGPoint) -> Bool {
        guard textStorage.length > 0 else { return false }
        let p = CGPoint(x: point.x - textContainerInset.left, y: point.y - textContainerInset.top)
        var fraction: CGFloat = 0
        let i = layoutManager.characterIndex(for: p, in: textContainer, fractionOfDistanceBetweenInsertionPoints: &fraction)
        guard i < textStorage.length, textStorage.attribute(.link, at: i, effectiveRange: nil) != nil else { return false }
        let glyph = layoutManager.glyphIndexForCharacter(at: i)
        return layoutManager.boundingRect(forGlyphRange: NSRange(location: glyph, length: 1), in: textContainer)
            .insetBy(dx: -4, dy: -4).contains(p)
    }

    /// A touch on a box or a chevron is theirs: the text's own gestures (caret, selection, loupe) stay out.
    override func gestureRecognizerShouldBegin(_ gestureRecognizer: UIGestureRecognizer) -> Bool {
        let at = gestureRecognizer.location(in: self)
        let mine = task(at: at) != nil || fold(at: at) != nil
        if gestureRecognizer === tap { return mine || (!isEditable && !isLink(at: at)) }
        if mine { return false }
        return super.gestureRecognizerShouldBegin(gestureRecognizer)
    }

    func gestureRecognizer(
        _ gestureRecognizer: UIGestureRecognizer, shouldRecognizeSimultaneouslyWith other: UIGestureRecognizer
    ) -> Bool { !isEditable }

    @objc private func tapped(_ g: UITapGestureRecognizer) {
        let at = g.location(in: self)
        if let k = task(at: at) {
            toggleTask(at: k)
        } else if let key = fold(at: at) {
            toggleFold(key)
        } else if !isEditable {
            let p = CGPoint(x: at.x - textContainerInset.left, y: at.y - textContainerInset.top)
            var fraction: CGFloat = 0
            var i = layoutManager.characterIndex(for: p, in: textContainer, fractionOfDistanceBetweenInsertionPoints: &fraction)
            if fraction > 0.5 && i < textStorage.length { i += 1 }
            // Below the text: its end.
            if p.y > layoutManager.usedRect(for: textContainer).maxY { i = textStorage.length }
            onEditAt?(min(i, textStorage.length))
        }
    }

    /// Folds or unfolds heading `key` (a chevron's tap): at once in the view, then in the device's store. Folding the
    /// section the caret is in moves the caret to the heading's end.
    func toggleFold(_ key: String) {
        guard let doc = styler.doc, styler.isCurrent(textStorage) else { return }
        let heads = foldHeadings(doc)
        if !folded.contains(key), isFirstResponder, let h = heads.first(where: { $0.key == key }) {
            let section = LiveFolds.section(doc, of: h.line, heads: heads)
            let a = doc.lineOf(selectedRange.location)
            let b = doc.lineOf(NSMaxRange(selectedRange))
            if section.contains(a) || section.contains(b) { selectedRange = NSRange(location: doc.lineEnd(h.line), length: 0) }
        }
        if folded.contains(key) { folded.remove(key) } else { folded.insert(key) }
        restyle()
        onToggleFold?(key)
    }

    /// Toggles task `index` of the current analysis (a box's tap).
    func toggleTask(at index: Int) {
        guard let doc = styler.doc, styler.isCurrent(textStorage), index < doc.tasks.count else { return }
        onToggleTask?(doc.tasks[index])
    }

    // MARK: What is shown, copied and pasted

    /// The text as shown in `range`: no hidden character, entities decoded, a blank for a chip's padding dropped.
    func visibleText(in range: NSRange? = nil) -> String {
        let r = range ?? NSRange(location: 0, length: textStorage.length)
        guard r.length > 0 else { return "" }
        var units = [UInt16](repeating: 0, count: r.length)
        textStorage.mutableString.getCharacters(&units, range: r)
        var out: [UInt16] = []
        out.reserveCapacity(r.length)
        textStorage.enumerateAttributes(in: r) { attrs, sub, _ in
            let lo = sub.location - r.location
            let hi = lo + sub.length
            if attrs[.liveGlyph] != nil {
                // A hidden newline (a folded or delimiter row) still ends its line.
                for k in lo..<hi where units[k] == nl { out.append(nl) }
            } else if let scalar = attrs[.liveScalar] as? UInt32, let u = Unicode.Scalar(scalar) {
                out.append(contentsOf: String(Character(u)).utf16)
                if hi > lo + 1 { out.append(contentsOf: units[(lo + 1)..<hi]) }
            } else {
                out.append(contentsOf: units[lo..<hi])
            }
        }
        return String(decoding: out, as: UTF16.self)
    }

    /// VoiceOver's actions, built when asked (an item's action per checklist line: never on a keystroke).
    var customActions: (() -> [UIAccessibilityCustomAction])?

    override var accessibilityCustomActions: [UIAccessibilityCustomAction]? {
        get { customActions?() ?? super.accessibilityCustomActions }
        set { super.accessibilityCustomActions = newValue }
    }

    private var shownCache: (restyles: Int, length: Int, text: String)?

    override var accessibilityValue: String? {
        get {
            // Asked often (VoiceOver, the UI tests' snapshots): built once per restyle.
            if let c = shownCache, c.restyles == styler.restyles, c.length == textStorage.length { return c.text }
            let text = visibleText()
            shownCache = (styler.restyles, textStorage.length, text)
            return text
        }
        set { super.accessibilityValue = newValue }
    }

    override func copy(_ sender: Any?) {
        guard selectedRange.length > 0 else { return super.copy(sender) }
        let md = (textStorage.string as NSString).substring(with: selectedRange)
        pasteboard.items = [[
            UTType.utf8PlainText.identifier: visibleText(in: selectedRange),
            markdownPasteboardType: md,
        ]]
    }

    override func cut(_ sender: Any?) {
        guard selectedRange.length > 0, isEditable else { return }
        copy(sender)
        onReplace?(selectedRange, "")
    }

    override func paste(_ sender: Any?) {
        guard isEditable else { return }
        guard let md = pastedMarkdown(pasteboard) else { return super.paste(sender) }
        onReplace?(selectedRange, md)
    }

    override func canPerformAction(_ action: Selector, withSender sender: Any?) -> Bool {
        if action == #selector(paste(_:)) && isEditable {
            let pb = pasteboard
            return pb.hasStrings || pb.contains(pasteboardTypes: [markdownPasteboardType] + richPasteTypes)
        }
        return super.canPerformAction(action, withSender: sender)
    }
}
