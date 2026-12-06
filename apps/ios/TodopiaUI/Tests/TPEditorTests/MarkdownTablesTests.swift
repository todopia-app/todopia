// GFM tables as the web's editor reads and writes them: its table corpus (web/src/lib/widgets/editor/corpus/table-*.md,
// read from the repository) through the rendered view's reader, the row splitter, and the table button's edit.
import Foundation
import Testing
@testable import TPEditor

private func text(_ spans: [MdSpan]) -> String {
    spans.map { s in
        switch s {
        case let .text(t): t.text
        case let .link(_, children): text(children)
        case let .attachment(_, name, _): "[" + name + "]"
        }
    }.joined()
}

/// The first table of `md`: its header, alignments and rows as plain text.
private func table(_ md: String) -> (header: [String], aligns: [TableAlign], rows: [[String]])? {
    for b in parseMarkdown(md) {
        if case let .table(header, aligns, rows, _) = b {
            return (header.map(text), aligns, rows.map { $0.map(text) })
        }
    }
    return nil
}

private func corpus(_ name: String) throws -> String {
    try RepoRoot.read("web/src/lib/widgets/editor/corpus/\(name).md")
}

struct MarkdownTablesTests {
    @Test func theWebsTablesRead() throws {
        let t = try #require(table(try corpus("tables")))
        #expect(t.header == ["Name", "Qty"])
        #expect(t.rows == [["Apples", "3"], ["Pears", "10"]])
    }

    @Test func alignmentsRead() throws {
        let t = try #require(table(try corpus("table-align")))
        #expect(t.aligns == [.left, .center, .right, .none])
        #expect(t.rows == [["a", "b", "c", "d"]])
    }

    @Test func emptyCellsRead() throws {
        let t = try #require(table(try corpus("table-empty-cells")))
        #expect(t.header == ["a", ""])
        #expect(t.rows == [["", "b"], ["", ""]])
    }

    @Test func aRaggedTableIsPaddedAndCut() throws {
        // No outer pipes, a short row without any pipe, a long row: GFM's reading.
        let t = try #require(table(try corpus("table-ragged")))
        #expect(t.header == ["Name", "Qty"])
        #expect(t.aligns == [.none, .center])
        #expect(t.rows == [["Apples", ""], ["Pears", "10"]])
    }

    @Test func inlineMarkdownInCellsReads() throws {
        let blocks = parseMarkdown(try corpus("table-inline"))
        guard case let .table(_, _, rows, _) = try #require(blocks.first) else {
            Issue.record("not a table")
            return
        }
        #expect(rows.map { $0.map(text) } == [
            ["a | b", "x | y"], ["bold italic strike", "link"], ["a\\b", "one\ntwo"],
        ])
        let bold = rows[1][0].contains {
            if case let .text(t) = $0 { t.bold && t.text == "bold" } else { false }
        }
        #expect(bold)
        #expect(rows[0][1].contains { if case let .text(t) = $0 { t.code } else { false } })
    }

    @Test func aTableAmongOtherBlocks() throws {
        let blocks = parseMarkdown(try corpus("table-context"))
        let tables = blocks.filter { if case .table = $0 { true } else { false } }
        // The quoted table is a quote (as the rendered view reads a `>` line).
        #expect(tables.count == 1)
        #expect(blocks.first.map { if case .paragraph = $0 { true } else { false } } == true)
    }

    @Test func rowsSplitAtUnescapedPipes() throws {
        let row = try #require(splitTableRow(U16("| a \\| b | c |")))
        #expect(row.pipes == [0, 9, 13])
        #expect(row.cells == [2..<8, 11..<12])
        #expect(splitTableRow(U16("no pipes")) == nil)
        #expect(tableDelimiter(U16("|:--|--:|")) == [.left, .right])
        #expect(tableDelimiter(U16("---")) == nil)
        #expect(tableDelimiter(U16("| a |")) == nil)
    }

    @Test func theTableButtonInsertsTheWebsEmptyTable() {
        let table = "| | | |\n| --- | --- | --- |\n| | | |\n| | | |"
        #expect(emptyTableMarkdown(columns: 3, rows: 3) == table)
        // An empty description: the table alone, the caret in the first header cell.
        let empty = insertTable(U16(""), TextSel(0))
        #expect(empty.apply(to: "") == table)
        #expect(empty.selection == TextSel(2))
        // After a line of text: a blank line between.
        let after = insertTable(U16("Plan\nmore"), TextSel(2))
        #expect(after.apply(to: "Plan\nmore") == "Plan\n\n" + table + "\n\nmore")
        #expect(after.selection == TextSel(8))
        // On a blank line under text: a blank line above, none added below the end.
        let blank = insertTable(U16("Plan\n"), TextSel(5))
        #expect(blank.apply(to: "Plan\n") == "Plan\n\n" + table)
        #expect(blank.selection == TextSel(8))
        // What the button writes reads back as a 3 × 3 table.
        let read = parseMarkdown(empty.apply(to: ""))
        guard case let .table(header, aligns, rows, _) = read.first else {
            Issue.record("not a table")
            return
        }
        #expect(header.count == 3 && aligns.count == 3 && rows.count == 2)
    }
}
