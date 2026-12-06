// How typing behaves in the description now that no Markdown syntax is seen (`LiveEditing.swift`, the web's TipTap the
// model): where a caret rests among hidden markers, what Backspace deletes, what a replacement keeps, the input rules,
// the bar's pending marks and links. Texts are written with `|` for the caret.
import Foundation
import Testing
@testable import TPEditor

@MainActor
struct LiveEditingTests {
    private func doc(_ text: String) -> LiveDoc { LiveMarkdown().analyze(text) }

    private func hiddenOf(_ d: LiveDoc) -> HiddenAt {
        let mask = d.hiddenMask()
        return { $0 >= 0 && $0 < mask.count && mask[$0] }
    }

    /// `marked` without its caret mark (`‸` when it has one, else `|`), and the mark's offset.
    private func split(_ marked: String) -> (String, Int) {
        let ns = marked as NSString
        let mark = marked.contains("‸") ? "‸" : "|"
        let at = ns.range(of: mark).location
        return (ns.replacingCharacters(in: NSRange(location: at, length: (mark as NSString).length), with: ""), at)
    }

    /// `text` after `e`, with `mark` at its caret.
    private func show(_ text: String, _ e: TextEdit?, mark: String = "|") -> String {
        guard let e else { return "native" }
        let out = e.apply(to: text) as NSString
        return out.replacingCharacters(in: NSRange(location: e.selection.start, length: 0), with: mark)
    }

    private func back(_ marked: String, justTyped: Bool = false) -> String {
        let (text, at) = split(marked)
        let d = doc(text)
        let before = at - ((text as NSString).rangeOfComposedCharacterSequence(at: max(at - 1, 0)).length)
        return show(text, backspace(d, hiddenOf(d), range: NSRange(location: before, length: at - before), justTyped: justTyped))
    }

    private func rest(_ text: String, old: Int, new: Int) -> Int {
        let d = doc(text)
        return restingCaret(d, hiddenOf(d), old: old, new: new, typed: false)
    }

    // MARK: The caret

    @Test func aCaretAmongHiddenMarkersRestsWhereTypingKeepsTheLook() {
        let text = "a **fgh** b"
        // After the bold text: inside its closing markers (typing continues bold).
        #expect(rest(text, old: 0, new: 9) == 7)
        #expect(rest(text, old: 0, new: 8) == 7)
        // Before it, mid-line: outside its opening markers.
        #expect(rest(text, old: 0, new: 3) == 2)
        #expect(rest(text, old: 0, new: 4) == 2)
        // At a line's start: inside (typing at the start of bold text is bold).
        #expect(rest("**b** c", old: 6, new: 0) == 2)
        // A block's prefix: its content's start.
        #expect(rest("- [ ] milk", old: 10, new: 2) == 6)
        // The typing's own caret stays (after a typed closing `**`).
        let d = doc(text)
        #expect(restingCaret(d, hiddenOf(d), old: 8, new: 9, typed: true) == 9)
    }

    @Test func anArrowStepMovesPastHiddenMarkers() {
        // From the end of the bold text one step right is after the space.
        #expect(rest("a **fgh** b", old: 7, new: 8) == 10)
        // From the start of bold text at a line's start, one step left is the line above.
        #expect(rest("x\n**b**", old: 4, new: 3) == 1)
    }

    // MARK: Backspace

    @Test func backspaceDeletesWhatIsShown() {
        #expect(back("**fgh|**") == "native")
        // From after the hidden markers: the visible character before them, not an asterisk.
        #expect(back("**fgh**|") == "**fg|**")
        // Right after typing the closing markers: the typed asterisk goes (TipTap's undo of an input rule).
        #expect(back("**fgh**|", justTyped: true) == "native")
        // The last character of a mark takes its markers along.
        #expect(back("a **x|** b") == "a | b")
        #expect(back("***x|***") == "|")
        #expect(back("[x|](https://a.b)") == "|")
        // A mark left ending in a space moves the space out (`**a **` is no bold).
        #expect(back("**a b|**") == "**a** |")
        #expect(back("**b| a**") == " |**a**")
        #expect(back("emoji 👍|") == "native")
    }

    @Test func backspaceAtABlocksStartLiftsItThenJoins() {
        #expect(back("- [ ] |milk") == "|milk")
        #expect(back("# |Plan") == "|Plan")
        #expect(back("> |said") == "|said")
        #expect(back("- a\n  - |b") == "- a\n- |b")
        // A lifted item under another one is a paragraph of its own (a blank line between), as TipTap lifts it.
        #expect(back("- [ ] a\n- [ ] |b") == "- [ ] a\n\n|b")
        // Then it joins the item above (TipTap's joinBackward), not only the blank line.
        #expect(back("- [ ] a\n\n|b") == "- [ ] a|b")
        #expect(back("one\n|two") == "one|two")
        #expect(back("one\n\n|two") == "one|two")
        // A lazy continuation line joins its item's text.
        #expect(back("- [ ] Fun\n|he") == "- [ ] Fun|he")
        // Hidden markers at a line's start: the line joins the one above.
        #expect(back("x\n**|b**") == "x|**b**")
        #expect(back("**|b**") == "**|b**")
    }

    @Test func backspaceAroundACodeBlock() {
        // At a code block's start nothing joins its fence; an empty block goes.
        #expect(back("```\n|code\n```") == "```\n|code\n```")
        #expect(back("a\n```\n|\n```") == "a|")
        // Under a block, a line's text joins its last line.
        #expect(back("```\ncode\n```\n|text") == "```\ncode|text\n```")
        #expect(back("```\ncode\n```\n|") == "```\ncode\n```|")
    }

    // MARK: Replacements

    @Test func aReplacementKeepsTheMarkersOfMarksItCoversInPart() {
        func replace(_ text: String, _ from: Int, _ to: Int, _ with: String) -> String {
            let d = doc(text)
            return show(text, replacing(d, hiddenOf(d), range: NSRange(location: from, length: to - from), with: with))
        }
        let text = "a **fgh** b"
        // "a f" typed over: the rest stays bold.
        #expect(replace(text, 0, 5, "x") == "x|**gh** b")
        // "gh b" deleted: f stays bold.
        #expect(replace(text, 5, 11, "") == "a **f|**")
        // The whole bold text deleted: its markers go too.
        #expect(replace(text, 4, 7, "") == "a | b")
        // Typed over: the text system's own replacement keeps the markers around the new text.
        #expect(replace(text, 4, 7, "x") == "native")
        // A selection from a line's start keeps the item.
        #expect(replace("- [ ] milk", 0, 10, "x") == "- [ ] x|")
    }

    @Test func aSpaceTypedAtTheEndOfBoldTextGoesAfterItsMarkers() throws {
        let d = doc("**a**")
        let edge = try #require(typedAtMarkEdge(d, replacing: NSRange(location: 3, length: 0), text: " "))
        #expect(show("**a**", edge.edit) == "**a** |")
        #expect(edge.continues == [.bold])
        // Code keeps its spaces.
        #expect(typedAtMarkEdge(doc("`a`"), replacing: NSRange(location: 2, length: 0), text: " ") == nil)
    }

    // MARK: Pending marks

    @Test func aMarkWithNoSelectionMarksWhatIsTypedNext() {
        func type(_ marked: String, _ t: String, _ pending: [Mark: Bool]) -> String {
            let (text, at) = split(marked)
            return show(text, typedWithPending(doc(text), at: at, text: t, pending: pending))
        }
        #expect(type("|", "x", [.bold: true]) == "**x|**")
        #expect(type("a |", "x", [.bold: true, .italic: true]) == "a ***x|***")
        // Off at a bold text's end: typed after it; in its middle: the bold is split.
        #expect(type("**ab|**", "x", [.bold: false]) == "**ab**x|")
        #expect(type("**a|b**", "x", [.bold: false]) == "**a**x|**b**")
        // A space cannot open bold: it is typed plain, the mark waits.
        #expect(type("a|", " ", [.bold: true]) == "native")
        // Bold turned off at a bold text's end: a space goes after its markers (the toolbar's B, B, " after").
        #expect(type("Start **strong|**", " ", [.bold: false]) == "Start **strong** |")
        let d = doc("a **b** c")
        #expect(caretIsIn(d, 5, .bold))
        #expect(!caretIsIn(d, 2, .bold))
    }

    @Test func aNewlineInMarksKeepsEachMarkOnItsLine() {
        func newline(_ marked: String) -> String {
            let (text, at) = split(marked)
            return show(text, newlineInMarks(doc(text), at: at)?.edit)
        }
        #expect(newline("**after|**") == "**after**\n|")
        #expect(newline("**|after**") == "\n|**after**")
        #expect(newline("**ab|cd**") == "**ab**\n**|cd**")
        #expect(newline("***ab|cd***") == "***ab***\n***|cd***")
        #expect(newline("plain|") == "native")
    }

    // MARK: Input rules

    @Test func bracketsAtALineStartMakeAChecklistItem() {
        func space(_ marked: String) -> String {
            let (text, at) = split(marked)
            guard let e = typedSpace(doc(text), at: at) else { return "native" }
            return show(text, e)
        }
        #expect(space("[ ]|") == "- [ ] |")
        #expect(space("[]|") == "- [ ] |")
        #expect(space("[x]|") == "- [x] |")
        #expect(space("- []|") == "- [ ] |")
        #expect(space("- [ ]|") == "native")
        #expect(space("  [ ]|") == "  - [ ] |")
        #expect(space("> [ ]|") == "> - [ ] |")
        #expect(space("a [ ]|") == "native")
        #expect(space("```\n[ ]|") == "native")
    }

    @Test func returnClosesAFenceLeavesABlockAndWalksATable() {
        func ret(_ marked: String) -> String {
            let (text, at) = split(marked)
            guard let e = typedNewline(doc(text), at: at) else { return "native" }
            return show(text, e)
        }
        #expect(ret("```ts|") == "```ts\n|\n```")
        #expect(ret("```\ncode|\n```") == "native")
        #expect(ret("```\ncode\n|\n```") == "```\ncode\n```\n|")
        #expect(ret("```\ncode\n|\n```\n\nafter") == "```\ncode\n```\n|\nafter")
        func walk(_ marked: String) -> String {
            let (text, at) = split(marked)
            return show(text, typedNewline(doc(text), at: at), mark: "‸")
        }
        #expect(walk("| a‸ | b |\n| --- | --- |\n| 1 | 2 |") == "| a | b |\n| --- | --- |\n| ‸1 | 2 |")
        #expect(walk("| a | b |\n| --- | --- |\n| 1 | 2‸ |") == "| a | b |\n| --- | --- |\n| 1 | 2 |\n| ‸| |")
        #expect(ret("- [ ] Fun\nhe|") == "- [ ] Fun\nhe\n- [ ] |")
        #expect(ret("text\n---|") == "text\n\n---\n|")
        #expect(ret("plain|") == "native")
    }

    @Test func aPipeTypedInATableIsText() {
        let d = doc("| a | b |\n| --- | --- |\n| 1 | 2 |")
        #expect(show(d.text, typedPipe(d, at: 27), mark: "‸") == "| a | b |\n| --- | --- |\n| 1\\|‸ | 2 |")
        #expect(typedPipe(doc("a"), at: 1) == nil)
    }

    // MARK: Links

    @Test func theLinkPromptSetsEditsAndWrapsLinks() {
        let d = doc("Read [docs](https://a.b) now")
        #expect(show(d.text, setLink(d, TextSel(7), url: "https://c.d", label: "")) == "Read [docs](https://c.d)| now")
        let plain = doc("Read docs now")
        #expect(show(plain.text, setLink(plain, TextSel(5, 9), url: "https://a.b", label: "")) == "Read [docs](https://a.b)| now")
        #expect(show(plain.text, setLink(plain, TextSel(13), url: "https://a.b", label: "the *site*"))
            == "Read docs now[the \\*site\\*](https://a.b)|")
        #expect(linkSpan(d, TextSel(7))?.url == 12..<23)
        #expect(linkSpan(d, TextSel(1)) == nil)
    }
}
