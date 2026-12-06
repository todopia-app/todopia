// Port of apps/android/feature/editor/src/test/kotlin/com/todopia/feature/editor/description/LiveMarkdownTest.kt
// The description field's live look as ranges of the source: which text each style covers (by the text it covers, never
// by a size), the prefixes the caret leaves, Backspace at a block's start, the line cache, a long text's bound; and,
// beyond the Kotlin, what TipTap shows: every marker hidden, nested quotes with their blocks, lazy continuation lines,
// numbers as the web counts them, entities, code fences, GFM tables. (The Kotlin's paragraph runs and clipboard fix are
// Compose workarounds: not ported.)
import Foundation
import Testing
@testable import TPEditor

@MainActor
struct LiveMarkdownTests {
    /// Every styled range of `text` as `style:covered text`, in order.
    private func looks(_ text: String) -> [String] {
        let doc = LiveMarkdown().analyze(text)
        let t = U16(text)
        return (0..<doc.lineCount).flatMap { i in
            doc.lines[i].ranges.map { r in "\(r.style):" + t.string(doc.starts[i] + r.start, doc.starts[i] + r.end) }
        }
    }

    private func covered(_ text: String, _ style: LiveStyle) -> [String] {
        looks(text).filter { $0.hasPrefix("\(style):") }.map { String($0.dropFirst("\(style):".count)) }
    }

    @Test func aTickTickHighlightIsBoldWithItsMarkersHidden() {
        #expect(covered("a ==goal== b", .bold) == ["goal"])
        #expect(covered("a ==goal== b", .marker) == ["==", "=="])
    }

    @Test func anHtmlCommentIsHidden() {
        #expect(covered("## Будни <!-- {\"folded\":true} -->", .hidden) == ["## ", "<!-- {\"folded\":true} -->"])
        #expect(covered("a <!-- b", .hidden).isEmpty)
    }

    @Test func aHeadingHidesItsMarkerAndStylesItsText() {
        #expect(looks("# Plan") == ["hidden:# ", "heading1:Plan"])
        #expect(looks("## Sub") == ["hidden:## ", "heading2:Sub"])
        #expect(looks("#### Deep") == ["hidden:#### ", "heading3:Deep"])
        #expect(looks("#tag").isEmpty)
        #expect(looks("#").isEmpty)
    }

    @Test func blockMarkersAreHiddenPrefixes() {
        #expect(looks("- **milk**") == ["hidden:- ", "marker:**", "bold:milk", "marker:**"])
        #expect(looks("- [ ] eggs") == ["hidden:- [ ] "])
        #expect(looks("- [x] eggs") == ["hidden:- [x] ", "done:eggs"])
        #expect(looks("> said") == ["hidden:> ", "quote:said"])
        #expect(looks("  - [ ] nested") == ["hidden:  - [ ] "])
        #expect(looks("1. first") == ["hidden:1. "])
        #expect(looks("- [X] up") == ["hidden:- [X] ", "done:up"])
        #expect(looks("* star") == ["hidden:* "])
        #expect(looks(">tight") == ["hidden:>", "quote:tight"])
        // Leading spaces of a paragraph are not shown (the web reads them away).
        #expect(looks("  text") == ["hidden:  "])
    }

    @Test func quotesNestAndHoldHeadingsAndLists() {
        let doc = LiveMarkdown().analyze("> > deep\n> ## Quoted heading\n> - item\n> 1. first\n> - [ ] task")
        #expect(doc.lines.map(\.quoteLevel) == [2, 1, 1, 1, 1])
        #expect(doc.lines.map(\.kind) == [.quote, .heading, .bullet, .ordered, .task])
        #expect(covered("> ## Quoted heading", .heading2) == ["Quoted heading"])
        #expect(covered("> ## Quoted heading", .hidden) == ["> ", "## "])
        #expect(doc.tasks.count == 1)
        // A quoted item sits after its quote's bar.
        #expect(doc.firstIndent(2) == quoteGutterEm)
        #expect(doc.hang(2) == quoteGutterEm + bulletGutterEm)
    }

    @Test func aParagraphLineUnderAnItemOrAQuoteContinuesIt() {
        let doc = LiveMarkdown().analyze("- [ ] Fun\nhe\n\nafter\n> quoted\nlazy\n# H\nnot lazy")
        #expect(doc.cont == [-1, 0, -1, -1, -1, 4, -1, -1])
        // Shown under the item's text, not under its box; the quote's lazy line keeps the bar.
        #expect(doc.firstIndent(1) == doc.hang(0))
        #expect(doc.quoteLevel(5) == 1)
        #expect(doc.prefixEnd(1) == -1)
        let indented = LiveMarkdown().analyze("- a\n  more")
        #expect(indented.cont[1] == 0)
        #expect(indented.prefixEnd(1) == indented.starts[1] + 2)
    }

    @Test func numbersAreCountedAsTheWebCountsThem() {
        #expect(LiveMarkdown().analyze("1. a\n1. b\n1. c").ordinal == [1, 2, 3])
        let doc = LiveMarkdown().analyze("3. a\n4. b\n   1. sub\n   1. sub\n5. c\n\nBetween.\n\n1. new")
        #expect(doc.ordinal == [3, 4, 1, 2, 5, 0, 0, 0, 1])
        // A ten has a wider gutter than a nine, the same for every item of its list.
        let ten = LiveMarkdown().analyze((1...10).map { "\($0). x" }.joined(separator: "\n"))
        #expect(Set(ten.gutter).count == 1)
        #expect(ten.gutter[0] > LiveMarkdown().analyze("1. x").gutter[0] - 0.0001)
    }

    @Test func anEntityShowsItsCharacter() {
        #expect(looks("a &amp; b") == ["entity(38):&", "marker:amp;"])
        #expect(looks("&#32;   x").prefix(2) == ["entity(32):&", "marker:#32;"])
        #expect(looks("`&amp;`").contains("code:&amp;"))
    }

    @Test func aClosedFenceIsHiddenAndAnOpenOneShows() {
        let closed = LiveMarkdown().analyze("```ts\nx\n```")
        #expect(closed.isHiddenFence(0) && closed.isHiddenFence(2) && !closed.isHiddenFence(1))
        let open = LiveMarkdown().analyze("```ts\nx")
        #expect(!open.isHiddenFence(0))
        #expect(open.code == [true, true])
        // The caret leaves a hidden fence: into the block from above, out of it from below.
        #expect(closed.clampCaret(old: 0, new: 2) == 6)
        #expect(closed.clampCaret(old: 7, new: 9) == 7)
    }

    @Test func inlineMarksStyleTheirTextAndHideTheirMarkers() {
        let att = "att:0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b"
        let text = "a **bold** *it* ~~gone~~ `code` [site](https://x.io) ![pic](\(att))"
        #expect(covered(text, .bold) == ["bold"])
        #expect(covered(text, .italic) == ["it"])
        #expect(covered(text, .strike) == ["gone"])
        #expect(covered(text, .code) == ["code"])
        #expect(covered(text, .link) == ["site"])
        #expect(covered(text, .chip) == ["pic"])
        #expect(covered(text, .marker) == ["**", "**", "*", "*", "~~", "~~", "`", "`", "[", "](https://x.io)", "![", "](\(att))"])
    }

    @Test func nestedAndUnclosedMarks() {
        #expect(covered("***both***", .italic) == ["both"])
        #expect(covered("***both***", .bold) == ["*both*"])
        #expect(looks("**bol").isEmpty)
        #expect(looks("snake_case_name").isEmpty)
        #expect(looks("\\*not\\*").prefix(1) == ["marker:\\"])
        #expect(covered("see https://x.io/a.", .link) == ["https://x.io/a"])
    }

    @Test func aFencedBlockIsCodeAndItsMarkdownIsNotRead() {
        let text = "```\n# not a heading\n- [ ] not a task\n```\n# Heading"
        let doc = LiveMarkdown().analyze(text)
        #expect(doc.code == [true, true, true, true, false])
        #expect(doc.codeBlocks == [0...3])
        #expect(doc.tasks.isEmpty)
        #expect(doc.prefixEnd(1) == -1)
        #expect(Array(covered(text, .codeBlock).dropFirst().prefix(2)) == ["# not a heading", "- [ ] not a task"])
        #expect(covered(text, .heading1) == ["Heading"])
        #expect(LiveMarkdown().analyze("a\n```\nb").codeBlocks == [1...2])
    }

    @Test func theLookNeverChangesTheText() {
        let text = "# Plan\n\n- [ ] first\n- [x] **second**\n> quote\n1. one\n```\ncode\n```\n| a | b |\n| --- | --- |\n| 1 | 2 |"
        let doc = LiveMarkdown().analyze(text)
        #expect(doc.text == text)
        for i in 0..<doc.lineCount {
            for r in doc.lines[i].ranges {
                #expect(r.start >= 0 && r.end <= doc.lineEnd(i) - doc.starts[i] && r.start < r.end)
            }
        }
    }

    @Test func aRuleIsDrawnNotRead() {
        #expect(looks("---") == ["rule:---"])
        #expect(LiveMarkdown().analyze("a\n\n***").lines[2].isRule)
    }

    @Test func tasksAreFoundWithTheirBoxes() {
        let live = LiveMarkdown()
        let a = live.analyze("- [ ] milk\n- [x] eggs").tasks
        #expect(a.map(\.checked) == [false, true])
        #expect(a.map(\.box) == [3, 14])
        #expect(a.map(\.contentStart) == [6, 17])
        // A task in a code block is code.
        #expect(live.analyze("```\n- [ ] a\n```").tasks.isEmpty)
    }

    @Test func theCaretLeavesAPrefix() {
        let text = "intro\n- [ ] milk"
        let doc = LiveMarkdown().analyze(text)
        let content = 12
        #expect(doc.clampCaret(old: 0, new: content - 3) == content)
        #expect(doc.clampCaret(old: 0, new: 6) == content)
        #expect(doc.clampCaret(old: content, new: content - 1) == 5)
        #expect(doc.clampCaret(old: 0, new: content + 2) == content + 2)
        #expect(doc.clampCaret(old: 0, new: 3) == 3)
        let empty = LiveMarkdown().analyze("# ")
        #expect(empty.clampCaret(old: -1, new: 0) == 2)
    }

    @Test func backspaceAtABlocksStartLiftsIt() {
        func lift(_ marked: String) -> String {
            let m = U16(marked)
            let caret = m.index(of: u("|"), from: 0)
            let t = U16(units: Array(m.units[..<caret]) + Array(m.units[(caret + 1)...]))
            let e = liftBlock(t, lineAt(t, caret))
            let out = U16(e.apply(to: t.string))
            return out.string(0, e.selection.start) + "|" + out.string(e.selection.start, out.count)
        }
        #expect(lift("- [ ] |milk") == "|milk")
        #expect(lift("# |Plan") == "|Plan")
        #expect(lift("> |said") == "|said")
        #expect(lift("- a\n  - |b") == "- a\n- |b")
        #expect(lift("- [ ] a\n- [ ] |") == "- [ ] a\n|")
    }

    @Test func anEditReadsOnlyTheLinesItChanged() {
        let live = LiveMarkdown()
        let text = longText()
        _ = live.analyze(text)
        // Every distinct line but the code block's body and closing fence (read as code, not as Markdown).
        #expect(live.parsed > 100)
        let at = (text as NSString).range(of: "item 501").location + 4
        let edited = (text as NSString).replacingCharacters(in: NSRange(location: at, length: 0), with: "x")
        _ = live.analyze(edited)
        #expect(live.parsed == 1)
        _ = live.analyze(edited)
        #expect(live.parsed == 1)
    }

    @Test func aKeystrokeInALongDescriptionStaysWellUnderAFrame() {
        let live = LiveMarkdown()
        let text = longText()
        #expect(text.utf16.count >= 30000)
        _ = live.analyze(text)
        var times: [Double] = []
        for n in 0..<40 {
            let at = (text as NSString).range(of: "item \(n * 10 + 1)").location + 4
            let edited = (text as NSString).replacingCharacters(in: NSRange(location: at, length: 0), with: "x")
            let t0 = DispatchTime.now().uptimeNanoseconds
            _ = live.analyze(edited)
            times.append(Double(DispatchTime.now().uptimeNanoseconds - t0) / 1e6)
        }
        let median = times.dropFirst(10).sorted()[15]
        // A debug build on the simulator (often in parallel with other suites): an order-of-magnitude bound.
        #expect(median < 50, "a keystroke's analysis took \(median) ms")
    }

    // MARK: Tables

    @Test func aTablesPipesHeaderAndDelimiterAreStyled() {
        let text = "| Name | **Qty** |\n| --- | ---: |\n| a \\| b | `x` |"
        let doc = LiveMarkdown().analyze(text)
        #expect(doc.tables == [TableSpan(header: 0, last: 2, aligns: [.none, .right])])
        #expect(doc.tableOf == [0, 0, 0])
        #expect(doc.lines.map(\.tableRole) == [.header, .delimiter, .body])
        #expect(covered(text, .tableHeader) == ["Name", "**Qty**"])
        #expect(covered(text, .bold) == ["Qty"])
        #expect(covered(text, .tableRule) == ["| --- | ---: |"])
        // The escaped pipe is no column; it is an escape.
        #expect(covered(text, .tablePipe).count == 6)
        #expect(covered(text, .code) == ["x"])
        #expect(covered(text, .marker).contains("\\"))
    }

    @Test func aTableNeedsItsDelimiterRowAndEndsAtABlankLineOrABlock() {
        #expect(LiveMarkdown().analyze("| a | b |\n| 1 | 2 |").tables.isEmpty)
        // The header's cells and the delimiter's must agree.
        #expect(LiveMarkdown().analyze("| a | b |\n| --- |").tables.isEmpty)
        let doc = LiveMarkdown().analyze("| a |\n| --- |\n| 1 |\n\n| 2 |\n# H")
        #expect(doc.tables == [TableSpan(header: 0, last: 2, aligns: [.none])])
        let block = LiveMarkdown().analyze("| a |\n| --- |\n- item")
        #expect(block.tables == [TableSpan(header: 0, last: 1, aligns: [.none])])
        #expect(block.lines[2].kind == .bullet)
        // In a code block a table is code.
        #expect(LiveMarkdown().analyze("```\n| a |\n| --- |\n```").tables.isEmpty)
    }

    @Test func theCaretLeavesADelimiterRow() {
        let text = "| a |\n| --- |\n| 1 |"
        let doc = LiveMarkdown().analyze(text)
        // From above: the next row's start; from below: the header's end.
        #expect(doc.clampCaret(old: 2, new: 8) == 14)
        #expect(doc.clampCaret(old: 16, new: 10) == 5)
    }

    /// About 40 000 characters of what descriptions hold: headings, checklists, emphasis, links, a code block.
    private func longText() -> String {
        var out = ""
        for i in 0..<1200 {
            switch i % 10 {
            case 0: out += "## Section \(i)\n"
            case 1: out += "Some **bold** and *italic* text with a [link](https://example.com/\(i)) in item \(i)\n"
            case 2, 3, 4: out += "- [ ] item \(i) to do with `code`\n"
            case 5: out += "- [x] item \(i) done\n"
            case 6: out += "  - nested item \(i)\n"
            case 7: out += "> a quote in item \(i)\n"
            default: out += "1. item \(i) numbered\n"
            }
        }
        return out + "```\nval x = 1\n```"
    }
}
