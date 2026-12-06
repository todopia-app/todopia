// Port of apps/android/feature/editor/src/test/kotlin/com/todopia/feature/editor/description/MarkdownEditsTest.kt
// The formatting edits as text in, text out: `|` marks a caret and `«…»` a selection, before and after the edit.
import Foundation
import Testing
@testable import TPEditor

private func parse(_ marked: String) -> (U16, TextSel) {
    let m = U16(marked)
    let bar = u("|"), open = u("«"), close = u("»")
    if let caret = m.units.firstIndex(of: bar) {
        return (U16(units: Array(m.units[..<caret]) + Array(m.units[(caret + 1)...])), TextSel(caret))
    }
    let a = m.units.firstIndex(of: open) ?? 0
    let b = (m.units.firstIndex(of: close) ?? 1) - 1
    return (U16(units: m.units.filter { $0 != open && $0 != close }), TextSel(a, b))
}

private func show(_ text: String, _ sel: TextSel) -> String {
    let t = U16(text)
    if sel.collapsed { return t.string(0, sel.start) + "|" + t.string(sel.start, t.count) }
    return t.string(0, sel.min) + "«" + t.string(sel.min, sel.max) + "»" + t.string(sel.max, t.count)
}

private func edit(_ marked: String, _ f: (U16, TextSel) -> TextEdit?) -> String? {
    let (text, sel) = parse(marked)
    guard let e = f(text, sel) else { return nil }
    return show(e.apply(to: text.string), e.selection)
}

private func state(_ marked: String) -> FormatState {
    let (t, s) = parse(marked)
    return formatState(t, s)
}

/// A typed newline at the caret, then the list helper (or the plain newline when it has nothing to do).
private func enter(_ marked: String) -> String {
    let (text, sel) = parse(marked)
    let typed = text.string(0, sel.start) + "\n" + text.string(sel.start, text.count)
    guard let e = continueList(U16(typed), sel.start) else { return show(typed, TextSel(sel.start + 1)) }
    return show(e.apply(to: typed), e.selection)
}

struct MarkdownEditsTests {
    // MARK: - Marks

    @Test func aSelectionIsWrappedAndUnwrapped() {
        #expect(edit("a «bold» word") { toggleMark($0, $1, .bold) } == "a **«bold»** word")
        #expect(edit("a **«bold»** word") { toggleMark($0, $1, .bold) } == "a «bold» word")
        // The markers selected with the text, and spaces at the ends, are not the text.
        #expect(edit("a «**bold**» word") { toggleMark($0, $1, .bold) } == "a «bold» word")
        #expect(edit("a « gone »") { toggleMark($0, $1, .strike) } == "a  ~~«gone»~~ ")
        #expect(edit("«x»") { toggleMark($0, $1, .code) } == "`«x»`")
    }

    @Test func theCaretInAWordMarksTheWord() {
        #expect(edit("say hel|lo now") { toggleMark($0, $1, .italic) } == "say *hel|lo* now")
        #expect(edit("say *hel|lo* now") { toggleMark($0, $1, .italic) } == "say hel|lo now")
        // Just after a formatted word's closing markers it is that word.
        #expect(edit("say **hello**| now") { toggleMark($0, $1, .bold) } == "say hello| now")
    }

    @Test func theCaretOutsideAWordGetsAPairToTypeInto() {
        #expect(edit("say |") { toggleMark($0, $1, .bold) } == "say **|**")
        #expect(edit("say **|**") { toggleMark($0, $1, .bold) } == "say |")
    }

    @Test func boldAndItalicShareTheStar() {
        #expect(edit("**«x»**") { toggleMark($0, $1, .italic) } == "***«x»***")
        #expect(edit("***«x»***") { toggleMark($0, $1, .bold) } == "*«x»*")
        #expect(edit("***«x»***") { toggleMark($0, $1, .italic) } == "**«x»**")
        #expect(state("**«x»**").bold)
        #expect(!state("**«x»**").italic)
        #expect(state("*«x»*").italic)
        #expect(!state("*«x»*").bold)
    }

    @Test func aSelectionOverLinesIsMarkedLineByLine() {
        #expect(edit("- «a\n- b»") { toggleMark($0, $1, .bold) } == "- **«a**\n- **b»**")
        #expect(edit("- **«a**\n- **b»**") { toggleMark($0, $1, .bold) } == "- «a\n- b»")
    }

    @Test func marksCountUtf16UnitsAroundEmoji() {
        #expect(edit("a «👍🏽» b") { toggleMark($0, $1, .bold) } == "a **«👍🏽»** b")
    }

    // MARK: - Blocks

    @Test func theHeadingButtonCycles() {
        #expect(edit("Plan|") { cycleHeading($0, $1) } == "# Plan|")
        #expect(edit("# Plan|") { cycleHeading($0, $1) } == "## Plan|")
        #expect(edit("## Plan|") { cycleHeading($0, $1) } == "### Plan|")
        #expect(edit("### Plan|") { cycleHeading($0, $1) } == "Plan|")
        // An empty line becomes a heading to type into.
        #expect(edit("a\n|") { cycleHeading($0, $1) } == "a\n# |")
        #expect(state("## P|lan").heading == 2)
    }

    @Test func listButtonsToggleTheLinePrefix() {
        #expect(edit("milk|") { toggleBlock($0, $1, .task) } == "- [ ] milk|")
        #expect(edit("- [ ] milk|") { toggleBlock($0, $1, .task) } == "milk|")
        #expect(edit("- [x] milk|") { toggleBlock($0, $1, .task) } == "milk|")
        #expect(edit("mi|lk") { toggleBlock($0, $1, .bullet) } == "- mi|lk")
        #expect(edit("- mi|lk") { toggleBlock($0, $1, .quote) } == "> mi|lk")
        // Another list kind replaces the marker and keeps the nesting.
        #expect(edit("- a\n  - b|") { toggleBlock($0, $1, .task) } == "- a\n  - [ ] b|")
        #expect(state("- [ ] a|").block == .task)
    }

    @Test func numbersCountOnFromTheItemAbove() {
        #expect(edit("1. a\nb|") { toggleBlock($0, $1, .ordered) } == "1. a\n2. b|")
        #expect(edit("«a\n\nb»") { toggleBlock($0, $1, .ordered) } == "1. «a\n\n2. b»")
        #expect(edit("«1. a\n\n2. b»") { toggleBlock($0, $1, .ordered) } == "«a\n\nb»")
    }

    @Test func aSelectionEndingAtALineStartLeavesThatLine() {
        #expect(edit("«a\n»b") { toggleBlock($0, $1, .bullet) } == "- «a\n»b")
    }

    // MARK: - Nesting

    @Test func indentGoesUnderThePreviousSiblingsContent() {
        #expect(edit("- a\n- b|") { nest($0, $1, deeper: true) } == "- a\n  - b|")
        #expect(edit("1. a\n2. b|") { nest($0, $1, deeper: true) } == "1. a\n   1. b|")
        #expect(edit("- [ ] a\n- [ ] b|") { nest($0, $1, deeper: true) } == "- [ ] a\n  - [ ] b|")
        // The first item of a list, and a paragraph, cannot.
        #expect(edit("- a|") { nest($0, $1, deeper: true) } == nil)
        #expect(edit("text|") { nest($0, $1, deeper: true) } == nil)
        #expect(!state("- a|").canIndent)
        #expect(state("- a\n- b|").canIndent)
    }

    @Test func outdentGoesToTheParentsIndent() {
        #expect(edit("- a\n  - b|") { nest($0, $1, deeper: false) } == "- a\n- b|")
        #expect(edit("1. a\n   1. b|") { nest($0, $1, deeper: false) } == "1. a\n2. b|")
        #expect(edit("- a|") { nest($0, $1, deeper: false) } == nil)
        #expect(state("- a\n  - b|").canOutdent)
    }

    // MARK: - Return

    @Test func enterContinuesTheList() {
        #expect(enter("- a|") == "- a\n- |")
        #expect(enter("* a|") == "* a\n* |")
        #expect(enter("- [x] a|") == "- [x] a\n- [ ] |")
        #expect(enter("  - a|") == "  - a\n  - |")
        #expect(enter("> a|") == "> a\n> |")
        // Splitting an item moves the rest into the new one.
        #expect(enter("- ab|cd") == "- ab\n- |cd")
    }

    @Test func enterNumbersTheNewItemAndTheOnesBelow() {
        #expect(enter("1. a|\n2. b") == "1. a\n2. |\n3. b")
        #expect(enter("1. a|\n   1. x\n2. b") == "1. a\n2. |\n   1. x\n3. b")
    }

    @Test func enterOnAnEmptyItemEndsTheList() {
        // After an item a blank line stays between, so what follows is not read as part of the list.
        #expect(enter("- a\n- |") == "- a\n\n|")
        #expect(enter("- a\n- [ ] |") == "- a\n\n|")
        #expect(enter("> a\n> |") == "> a\n\n|")
        // A nested empty item moves out a level instead.
        #expect(enter("- a\n  - |") == "- a\n- |")
        // Alone, it just drops its marker.
        #expect(enter("- |") == "|")
    }

    @Test func enterElsewhereIsAPlainNewline() {
        #expect(enter("# T|") == "# T\n|")
        #expect(enter("text|") == "text\n|")
        #expect(enter("```\n- a|\n```") == "```\n- a\n|\n```")
    }

    // MARK: - Links

    @Test func theLinkButtonWrapsAndUnwraps() {
        #expect(edit("see «docs»") { toggleLink($0, $1) } == "see [docs](«https://»)")
        #expect(edit("see [do|cs](https://x.y)") { toggleLink($0, $1) } == "see «docs»")
        #expect(edit("see |") { toggleLink($0, $1) } == "see [|](https://)")
        #expect(edit("«https://x.y»") { toggleLink($0, $1) } == "[«https://x.y»](https://x.y)")
        #expect(state("see [do|cs](https://x.y)").link)
        #expect(!state("see |docs").link)
    }

    // MARK: - What the bar writes reads back

    @Test func whatTheBarWritesIsWhatTheViewReads() {
        let md = "# T\n\n**b** *i* ~~s~~ `c` [l](https://x.y)\n\n- [ ] t\n  - [x] u\n1. one\n   1. sub\n\n> q"
        let blocks = parseMarkdown(md)
        if case let .heading(level, _, _) = blocks[0] { #expect(level == 1) } else { Issue.record("no heading") }
        guard case let .paragraph(spans, _) = blocks[1] else {
            Issue.record("no paragraph")
            return
        }
        let marks: [MdText] = spans.compactMap { if case let .text(t) = $0 { t } else { nil } }
        #expect(marks.contains { $0.bold && $0.text == "b" })
        #expect(marks.contains { $0.italic && $0.text == "i" })
        #expect(marks.contains { $0.strike && $0.text == "s" })
        #expect(marks.contains { $0.code && $0.text == "c" })
        #expect(spans.contains { if case .link("https://x.y", _) = $0 { true } else { false } })
        let items: [(Int, Bool?)] = blocks.compactMap { if case let .item(d, _, c, _, _) = $0 { (d, c) } else { nil } }
        #expect(items.map(\.0) == [0, 1, 0, 1])
        #expect(items.map(\.1) == [false, true, nil, nil])
        if case .quote = blocks.last {} else { Issue.record("no quote") }
    }

    @Test func anOffsetFollowsTheChanges() {
        let changes = [Change(0, 0, "ab"), Change(2, 4, "x")]
        #expect(mapOffset(0, changes, after: true) == 2)
        #expect(mapOffset(0, changes, after: false) == 0)
        #expect(mapOffset(3, changes, after: false) == 4)
        #expect(mapOffset(6, changes, after: false) == 7)
    }
}
