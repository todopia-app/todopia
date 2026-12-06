// GFM pipe tables in the description, as the web's editor reads and writes them (web/src/lib/widgets/editor/
// table-markdown.ts, the corpus web/src/lib/widgets/editor/corpus/table-*.md): a header row, a delimiter row of `---`
// cells (`:---`, `:---:`, `---:` for an alignment) with as many cells as the header, then body rows until a blank line
// or another block. Cells are split at every `|` not escaped as `\|` (inside code too, as GFM does); the leading and
// trailing pipe are optional; a short row is padded with empty cells and a long one's extra cells are dropped. Pure:
// the rendered view (`Markdown.swift`) and the live field (`LiveMarkdown.swift`) read tables through these functions,
// and `insertTable` writes the web's canonical empty table.
import Foundation

nonisolated enum TableAlign: Hashable, Sendable {
    case none, left, center, right
}

/// A row's pipes and its cells, as offsets of the row's text: `cells[k]` is the trimmed content of cell `k` (empty
/// range for an empty cell), `segments[k]` the whole span between its pipes (the spaces included).
nonisolated struct TableRow: Hashable, Sendable {
    let pipes: [Int]
    let segments: [Range<Int>]
    let cells: [Range<Int>]
}

/// The row `s` split at its unescaped pipes; nil when it holds no unescaped pipe.
nonisolated func splitTableRow(_ s: U16) -> TableRow? {
    var pipes: [Int] = []
    var i = 0
    while i < s.count {
        if s[i] == u("\\") {
            i += 2
            continue
        }
        if s[i] == u("|") { pipes.append(i) }
        i += 1
    }
    if pipes.isEmpty { return nil }
    var bounds = [-1] + pipes + [s.count]
    // A leading pipe (only blanks before it) and a trailing one (only blanks after it) open and close the row.
    if (0..<pipes[0]).allSatisfy({ isWs(s[$0]) }) { bounds.removeFirst() }
    if let last = pipes.last, (last + 1..<s.count).allSatisfy({ isWs(s[$0]) }), bounds.count > 1 { bounds.removeLast() }
    var segments: [Range<Int>] = []
    var cells: [Range<Int>] = []
    for k in 0..<(bounds.count - 1) {
        let a = bounds[k] + 1
        let b = bounds[k + 1]
        segments.append(a..<b)
        var lo = a
        var hi = b
        while lo < hi && isWs(s[lo]) { lo += 1 }
        while hi > lo && isWs(s[hi - 1]) { hi -= 1 }
        cells.append(lo..<hi)
    }
    return TableRow(pipes: pipes, segments: segments, cells: cells)
}

nonisolated private let delimiterCellRX = RX("^:?-+:?$")

/// The alignments of a delimiter row, or nil when `s` is none (every cell `:?-+:?`, and at least one pipe).
nonisolated func tableDelimiter(_ s: U16) -> [TableAlign]? {
    guard let row = splitTableRow(s), !row.cells.isEmpty else { return nil }
    var out: [TableAlign] = []
    for c in row.cells {
        let cell = s.string(c.lowerBound, c.upperBound)
        guard delimiterCellRX.matches(cell) else { return nil }
        let left = cell.hasPrefix(":")
        let right = cell.hasSuffix(":")
        out.append(left && right ? .center : left ? .left : right ? .right : .none)
    }
    return out
}

/// Whether line `s` starts a block that ends a table (or cannot be its header): a heading, a quote, a list item, a
/// fence or a rule.
nonisolated private func startsOtherBlock(_ s: U16) -> Bool {
    if fenceRX.contains(s.string) { return true }
    return parseLine(s, 0, s.count).kind != .paragraph || ruleRX.matches(s.string)
}

/// A table found in a run of lines: its header line, its delimiter line (`header + 1`), its last line (inclusive), the
/// columns (the header's cells) and their alignments.
nonisolated struct TableSpan: Hashable, Sendable {
    let header: Int
    let last: Int
    let aligns: [TableAlign]

    var delimiter: Int { header + 1 }
    var columns: Int { aligns.count }
}

/// The table whose header is line `i` of `lines`, or nil.
nonisolated func tableAt(_ lines: [U16], _ i: Int) -> TableSpan? {
    guard i + 1 < lines.count, !lines[i].isBlank, !startsOtherBlock(lines[i]),
          let header = splitTableRow(lines[i]), let aligns = tableDelimiter(lines[i + 1]),
          header.cells.count == aligns.count else { return nil }
    var last = i + 1
    while last + 1 < lines.count && !lines[last + 1].isBlank && !startsOtherBlock(lines[last + 1]) { last += 1 }
    return TableSpan(header: i, last: last, aligns: aligns)
}

/// The cells of row `s` for a table of `columns`: each cell's text with `\|` unescaped and `<br>` a line break, a short
/// row padded with empty cells, a long row's extra cells dropped.
nonisolated func tableCells(_ s: U16, columns: Int) -> [String] {
    let row = splitTableRow(s)
    var out: [String] = []
    for k in 0..<columns {
        guard let row, k < row.cells.count else {
            // A row without a pipe is one cell (GFM's lazy row).
            out.append(k == 0 && row == nil ? s.trimmed().string : "")
            continue
        }
        let c = row.cells[k]
        out.append(
            s.string(c.lowerBound, c.upperBound)
                .replacingOccurrences(of: "\\|", with: "|")
                .replacingOccurrences(of: "<br>", with: "\n")
        )
    }
    return out
}

/// The web's canonical empty table of `columns` × `rows` (the header row included; web `tableMarkdown`: an empty cell
/// is one space).
nonisolated func emptyTableMarkdown(columns: Int, rows: Int) -> String {
    let row = "|" + Array(repeating: " ", count: columns).joined(separator: "|") + "|"
    let rule = "|" + Array(repeating: " --- ", count: columns).joined(separator: "|") + "|"
    return ([row, rule] + Array(repeating: row, count: max(rows - 1, 0))).joined(separator: "\n")
}
