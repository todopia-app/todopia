// Port of apps/android/feature/editor/src/main/kotlin/com/todopia/feature/editor/description/Markdown.kt
// The description's rendered view: a small own Markdown reader for what the web's editor writes (TipTap markdown:
// headings, paragraphs, bullet / ordered / task lists, quotes, code, rules, GFM tables, emphasis, links and `att:`
// attachment references). Not a general parser: unknown syntax stays text. Pure (no SwiftUI): `MarkdownView.swift` lays
// the blocks out; TPModel's `parseRefTarget` names the references.
import Foundation
import TPModel

/// A run of inline text and its marks.
nonisolated struct MdText: Hashable, Sendable {
    var text: String
    var bold = false
    var italic = false
    var strike = false
    var code = false

    /// The style with another (entity-decoded) text.
    func with(_ text: String) -> MdText {
        var c = self
        c.text = decodeEntities(text)
        return c
    }
}

/// A run of inline content.
nonisolated enum MdSpan: Hashable, Sendable {
    case text(MdText)
    case link(url: String, children: [MdSpan])
    /// An `att:<id>` reference (a link or an image): a chip named `name`.
    case attachment(id: String, name: String, image: Bool)
}

/// A block; `line` is the index of its first line in the text (a task item's line is what a toggle rewrites).
nonisolated enum MdBlock: Hashable, Sendable {
    case heading(level: Int, spans: [MdSpan], line: Int)
    case paragraph(spans: [MdSpan], line: Int)
    /// `marker` is the bullet ("•") or the ordinal as written; `checked` is nil for a plain item.
    case item(depth: Int, marker: String, checked: Bool?, spans: [MdSpan], line: Int)
    case quote(spans: [MdSpan], line: Int)
    case code(text: String, line: Int)
    case rule(line: Int)
    /// A GFM table (`MarkdownTables.swift`): the header's cells, the columns' alignments and the body rows' cells, every
    /// row as wide as the header.
    case table(header: [[MdSpan]], aligns: [TableAlign], rows: [[[MdSpan]]], line: Int)

    var line: Int {
        switch self {
        case let .heading(_, _, l), let .paragraph(_, l), let .item(_, _, _, _, l), let .quote(_, l), let .code(_, l),
             let .rule(l), let .table(_, _, _, l):
            l
        }
    }
}

/// The JDK's `\s` (ASCII whitespace), outside and inside a character class.
nonisolated let jsS = "[ \\t\\n\\x0B\\f\\r]"
nonisolated let jsSInClass = " \\t\\n\\x0B\\f\\r"

nonisolated let fenceRX = RX("^\(jsS)*(```|~~~)")
nonisolated private let headingRX = RX("^\(jsS){0,3}(#{1,6})\(jsS)+(.*?)\(jsS)*#*\(jsS)*$")
nonisolated let ruleRX = RX("^\(jsS){0,3}([-*_])(\(jsS)*\\1){2,}\(jsS)*$")
nonisolated private let itemRX = RX("^([ \\t]*)([-*+]|[0-9]+[.)])[ \\t]+(.*)$")
nonisolated private let taskRX = RX("^\\[([ xX])\\][ \\t]+(.*)$")
nonisolated private let quoteRX = RX("^\(jsS){0,3}>\(jsS)?(.*)$")
nonisolated private let taskLineRX = RX("^((?: {0,3}>[ \\t]?)*[ \\t]*(?:[-*+]|[0-9]+[.)])[ \\t]+)\\[([ xX])\\]")
nonisolated private let tabWidth = 4
nonisolated private let maxItemDepth = 6

nonisolated private func indentOf(_ s: String) -> Int {
    var width = 0
    for ch in s.utf16 { width += ch == u("\t") ? tabWidth : 1 }
    return width
}

/// The blocks of `md`.
nonisolated func parseMarkdown(_ md: String) -> [MdBlock] {
    let units = U16(md).lines().map { $0.trimEnd("\r") }
    let lines = units.map(\.string)
    var out: [MdBlock] = []
    var i = 0
    var paragraph: String?
    var paragraphLine = 0
    // The indents of the open list items (a nested item sits at its parent's content column: 2 under `- `, 3 under `1. `).
    var open: [Int] = []

    func flush() {
        if let p = paragraph { out.append(.paragraph(spans: parseInline(p), line: paragraphLine)) }
        paragraph = nil
    }
    while i < lines.count {
        let l = lines[i]
        let blank = U16(l).isBlank
        // Any block but a list item (or a blank line between items) closes the list.
        if !blank && !itemRX.matches(l) { open.removeAll() }
        if blank {
            flush()
            i += 1
        } else if let f = fenceRX.first(l) {
            flush()
            let fence = f.groupValue(1)
            let start = i
            var body: [String] = []
            i += 1
            while i < lines.count && !U16(lines[i]).trimStart().string.hasPrefix(fence) {
                body.append(lines[i])
                i += 1
            }
            i += 1 // the closing fence
            out.append(.code(text: body.joined(separator: "\n"), line: start))
        } else if let m = headingRX.matchEntire(l) {
            flush()
            out.append(.heading(level: m.groupValue(1).utf16.count, spans: parseInline(m.groupValue(2)), line: i))
            i += 1
        } else if ruleRX.matches(l) {
            flush()
            out.append(.rule(line: i))
            i += 1
        } else if let table = tableAt(units, i) {
            flush()
            func cells(_ k: Int) -> [[MdSpan]] {
                tableCells(units[k], columns: table.columns).map(parseInline)
            }
            out.append(.table(
                header: cells(i), aligns: table.aligns, rows: stride(from: table.delimiter + 1, through: table.last, by: 1).map(cells),
                line: i
            ))
            i = table.last + 1
        } else if let m = quoteRX.matchEntire(l) {
            flush()
            out.append(.quote(spans: parseInline(m.groupValue(1)), line: i))
            i += 1
        } else if let m = itemRX.matchEntire(l) {
            flush()
            let task = taskRX.matchEntire(m.groupValue(3))
            let rawMarker = m.groupValue(2)
            let marker = rawMarker.utf16.first.map(isDigit) == true ? rawMarker : "•"
            let indent = indentOf(m.groupValue(1))
            while let last = open.last, last >= indent { open.removeLast() }
            let depth = min(open.count, maxItemDepth)
            open.append(indent)
            let text = task?.groupValue(2) ?? m.groupValue(3)
            out.append(.item(
                depth: depth, marker: marker, checked: task.map { $0.groupValue(1) != " " }, spans: parseInline(text),
                line: i
            ))
            i += 1
        } else {
            let trimmed = U16(l).trimmed().string
            if let p = paragraph {
                // A hard break (two spaces or a backslash) keeps its line; a soft one is a space.
                let before = U16(lines[i - 1])
                let hard = before.ends(with: "  ") || before.ends(with: "\\")
                paragraph = p + (hard ? "\n" : " ") + trimmed
            } else {
                paragraph = trimmed
                paragraphLine = i
            }
            i += 1
        }
    }
    flush()
    return out
}

/// `md` with the task item on `line` checked or unchecked; nil when that line is no task item.
nonisolated func toggleTask(_ md: String, line: Int) -> String? {
    var lines = U16(md).lines().map(\.string)
    guard line >= 0, line < lines.count else { return nil }
    let l = lines[line]
    guard let m = taskLineRX.first(l) else { return nil }
    let checked = m.groupValue(2) != " "
    let rest = U16(l).sub(from: m.length).string
    lines[line] = m.groupValue(1) + (checked ? "[ ]" : "[x]") + rest
    return lines.joined(separator: "\n")
}

nonisolated private let entityRX = RX("&(?:#([0-9]+)|#[xX]([0-9a-fA-F]+)|(amp|lt|gt|quot|apos|nbsp));")
nonisolated private let named = ["amp": "&", "lt": "<", "gt": ">", "quot": "\"", "apos": "'", "nbsp": " "]

/// The editor stores `&`, `<` and `>` as named entities and a leading space or tab as a numeric one: shown decoded.
nonisolated func decodeEntities(_ s: String) -> String {
    guard s.utf16.contains(u("&")) else { return s }
    return entityRX.replace(s) { m in
        let code = m.group(1).flatMap { Int($0) } ?? m.group(2).flatMap { Int($0, radix: 16) }
        if let code, code != 0, code <= 0x10FFFF, let scalar = Unicode.Scalar(UInt32(code)) {
            return String(Character(scalar))
        }
        if let name = m.group(3), let v = named[name] { return v }
        return m.value
    }
}

nonisolated private let bareUrlRX = RX("^https?://[^\(jsSInClass)<>)\\]]+")
nonisolated let escapable = Set("\\`*_{}[]()#+-.!|>~<".utf16)

/// An HTML comment's delimiters: a comment within a line is not shown.
nonisolated let commentOpen = "<!--"
nonisolated let commentClose = "-->"

nonisolated func parseInline(_ s: String) -> [MdSpan] {
    var out: [MdSpan] = []
    inline(U16(s), MdText(text: ""), &out)
    return out
}

nonisolated private func isWord(_ c: UInt16?) -> Bool {
    guard let c else { return false }
    return isLetterOrDigit(c) || c == u("_")
}

/// Index of the `]` that closes the `[` at `open`, or -1.
nonisolated private func closingBracket(_ s: U16, _ open: Int) -> Int {
    var depth = 0
    var i = open
    while i < s.count {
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

/// Index of the delimiter `marker` that closes an emphasis opened before `from`, or -1.
nonisolated private func closingMarker(_ s: U16, _ marker: String, _ from: Int) -> Int {
    let m = Array(marker.utf16)
    var j = from
    while true {
        j = s.index(of: marker, from: j)
        if j < 0 { return -1 }
        let before = s.at(j - 1)
        let after = s.at(j + m.count)
        let clean = j > from && before.map { !isWs($0) } == true
        // Another marker of the same character straight after is a longer run, not this close.
        let longer = after == m[0] && m.count == 1 && s.at(j - 1) != m[0]
        let intraword = m[0] == u("_") && isWord(after)
        // `***` closes the inner emphasis with its first star and the outer one with the last two.
        if clean && !longer && !intraword { return m.count == 2 && after == m[0] ? j + 1 : j }
        j += m.count
    }
}

nonisolated private func inline(_ s: U16, _ style: MdText, _ out: inout [MdSpan]) {
    var plain: [UInt16] = []

    func emit() {
        if !plain.isEmpty { out.append(.text(style.with(String(decoding: plain, as: UTF16.self)))) }
        plain.removeAll(keepingCapacity: true)
    }
    var i = 0
    while i < s.count {
        let c = s[i]
        if c == u("\\"), let next = s.at(i + 1), escapable.contains(next) {
            plain.append(next)
            i += 2
            continue
        }
        if c == u("`") {
            var n = 1
            while s.at(i + n) == u("`") { n += 1 }
            let fence = String(repeating: "`", count: n)
            let end = s.index(of: fence, from: i + n)
            if end > 0 {
                emit()
                out.append(.text(MdText(text: s.sub(i + n, end).trimmed().string, code: true)))
                i = end + n
                continue
            }
        }
        if c == u("[") || (c == u("!") && s.at(i + 1) == u("[")) {
            let image = c == u("!")
            let open = image ? i + 1 : i
            let close = closingBracket(s, open)
            if close > 0 && s.at(close + 1) == u("(") {
                let end = s.index(of: u(")"), from: close + 2)
                if end > 0 {
                    emit()
                    let label = s.string(open + 1, close)
                    let target = s.sub(close + 2, end).trimmed()
                    let space = target.index(of: u(" "), from: 0)
                    let url = (space >= 0 ? target.sub(0, space) : target).string
                    if let ref = parseRefTarget(url) {
                        out.append(.attachment(id: ref.id, name: decodeEntities(label), image: image))
                    } else if image {
                        out.append(.text(style.with(label.isEmpty ? url : label)))
                    } else {
                        var kids: [MdSpan] = []
                        inline(U16(label), style, &kids)
                        out.append(.link(url: url, children: kids))
                    }
                    i = end + 1
                    continue
                }
            }
        }
        if c == u("<") && s.starts(commentOpen, at: i) {
            // An HTML comment (TickTick's folded heading `<!-- {"folded":true} -->`): not shown, as the web's editor
            // drops it.
            let end = s.index(of: commentClose, from: i + commentOpen.utf16.count)
            if end > 0 {
                emit()
                i = end + commentClose.utf16.count
                continue
            }
        }
        if c == u("<") {
            let end = s.index(of: u(">"), from: i)
            let inner = end > 0 ? s.string(i + 1, end) : ""
            if bareUrlRX.matches(inner) {
                emit()
                out.append(.link(url: inner, children: [.text(style.with(inner))]))
                i = end + 1
                continue
            }
        }
        if c == u("h") && (i == 0 || !isWord(s[i - 1])) {
            if let m = bareUrlRX.first(s.sub(from: i).string) {
                let url = U16(m.value).trimEnd(".,;:!?").string
                emit()
                out.append(.link(url: url, children: [.text(style.with(url))]))
                i += url.utf16.count
                continue
            }
        }
        let marker: String? =
            if s.starts("**", at: i) { "**" }
            else if s.starts("__", at: i) { "__" }
            else if s.starts("~~", at: i) { "~~" }
            // TickTick's highlight (an import before it became bold): shown bold, the description has no highlight.
            else if s.starts("==", at: i) { "==" }
            else if c == u("*") || c == u("_") { String(UnicodeScalar(UInt8(c))) }
            else { nil }
        if let marker {
            let len = marker.utf16.count
            let first = u(marker.first ?? " ")
            let opens = !(first == u("_") && isWord(s.at(i - 1))) && s.at(i + len).map { !isWs($0) } == true
            if opens {
                let end = closingMarker(s, marker, i + len)
                if end > 0 {
                    emit()
                    var inner = style
                    switch marker {
                    case "**", "__", "==": inner.bold = true
                    case "~~": inner.strike = true
                    default: inner.italic = true
                    }
                    inline(s.sub(i + len, end), inner, &out)
                    i = end + len
                    continue
                }
            }
        }
        plain.append(c)
        i += 1
    }
    emit()
}

/// Whether a link target may be opened: an absolute `http`, `https` or `mailto` URL.
nonisolated func isOpenableLink(_ url: String) -> Bool {
    let s = U16(url)
    let colon = s.index(of: u(":"), from: 0)
    if colon <= 0 { return false }
    let scheme = s.string(0, colon).lowercased()
    guard scheme == "http" || scheme == "https" || scheme == "mailto" else { return false }
    return s.count > colon + 1 && !s.units.contains(where: isWs)
}
