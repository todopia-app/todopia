// The live description field (owner 2026-11-28, the iPhone: "Markdown editing is still broken"; the web's TipTap editor
// is the model): the Markdown is shown formatted with no syntax on screen while the text stays the source, byte for byte,
// for the web's whole corpus (the round trip is the identity); markers have no glyphs, marks their characters' look; a
// checklist box is drawn in its item's gutter, aligned with its first line, and toggles one character; a table's
// columns line up; a keystroke restyles its line only. Asserted through attributes, glyphs and layout relations, never
// pixel values.
import Foundation
import Testing
import TPDesign
@testable import TPEditor
import UIKit

@MainActor
struct LiveFieldTests {
    let look = LiveLook(dope: Dope(.light), font: UIFont.systemFont(ofSize: 15))

    private func field(_ text: String, width: CGFloat = 390, editable: Bool = true) -> LiveTextView {
        let v = LiveTextView()
        v.frame = CGRect(x: 0, y: 0, width: width, height: 600)
        v.textContainer.lineFragmentPadding = 0
        v.textContainerInset = .zero
        v.isEditable = editable
        MarkdownTextView.sync(v, text: text, look: look, tint: .systemBlue)
        v.layoutIfNeeded()
        return v
    }

    private func font(_ v: LiveTextView, _ at: Int) -> UIFont? {
        v.textStorage.attribute(.font, at: at, effectiveRange: nil) as? UIFont
    }

    private func offset(_ v: LiveTextView, _ needle: String, after: String = "") -> Int {
        let ns = v.textStorage.string as NSString
        let from = after.isEmpty ? 0 : ns.range(of: after).location
        return ns.range(of: needle, range: NSRange(location: from, length: ns.length - from)).location
    }

    /// Whether the character at `at` is drawn with no glyph.
    private func hidden(_ v: LiveTextView, _ at: Int) -> Bool {
        let glyph = v.layoutManager.glyphIndexForCharacter(at: at)
        return v.layoutManager.propertyForGlyph(at: glyph) == .null
    }

    /// The x where the character at `at` is drawn.
    private func x(_ v: LiveTextView, _ at: Int) -> CGFloat {
        let layout = v.layoutManager
        let glyph = layout.glyphIndexForCharacter(at: at)
        return layout.lineFragmentRect(forGlyphAt: glyph, effectiveRange: nil).minX + layout.location(forGlyphAt: glyph).x
    }

    private func fragment(_ v: LiveTextView, _ at: Int) -> CGRect {
        v.layoutManager.lineFragmentRect(forGlyphAt: v.layoutManager.glyphIndexForCharacter(at: at), effectiveRange: nil)
    }

    /// The line fragment of the line that holds `at`, found by its newline (a line of hidden characters has no glyph
    /// of its own but that one).
    private func lineFragment(_ v: LiveTextView, _ at: Int) -> CGRect {
        let ns = v.textStorage.string as NSString
        let end = ns.range(of: "\n", range: NSRange(location: at, length: ns.length - at)).location
        return fragment(v, end == NSNotFound ? ns.length - 1 : end)
    }

    @Test(arguments: [
        "blockquote", "code-block", "emphasis", "escapes-after-break", "escapes", "hard-breaks", "headings", "links",
        "lists", "rule", "table-align", "table-context", "table-empty-cells", "table-inline", "table-ragged", "tables",
        "task-lists",
    ])
    func theWebsCorpusStaysItsOwnSource(name: String) throws {
        let source = try RepoRoot.read("web/src/lib/widgets/editor/corpus/\(name).md")
        for editable in [true, false] {
            let v = field(source, editable: editable)
            #expect(v.textStorage.string == source)
            #expect(v.text == source)
            // Drawing the decorations (grounds, chips, bars, bullets, numbers, boxes, rules, grids) over it works.
            let image = UIGraphicsImageRenderer(bounds: v.bounds).image { v.layer.render(in: $0.cgContext) }
            #expect(image.size.width == v.bounds.width)
        }
    }

    @Test func theOwnersDescriptionShowsNoSyntax() throws {
        let source = "- [ ] Fun\n- [ ] he\n\n**fgh**\n\n> `[](https://)`"
        let v = field(source)
        // Nothing but the text is drawn: the checklist's markers, the bold's, the quote's and the code's.
        #expect(v.visibleText() == "Fun\nhe\n\nfgh\n\n[](https://)")
        for k in 0..<6 { #expect(hidden(v, k)) }
        let fgh = offset(v, "fgh")
        #expect(hidden(v, fgh - 1) && hidden(v, fgh - 2) && hidden(v, fgh + 3) && hidden(v, fgh + 4))
        #expect(font(v, fgh)?.fontDescriptor.symbolicTraits.contains(.traitBold) == true)
        // Inside code, Markdown is literal: the brackets and the parentheses are drawn, in a monospaced chip.
        let code = offset(v, "[](")
        #expect(!hidden(v, code) && !hidden(v, code + 1) && !hidden(v, code + 2))
        #expect(font(v, code)?.fontDescriptor.symbolicTraits.contains(.traitMonoSpace) == true)
        #expect(v.textStorage.attribute(.liveGlyph, at: code - 1, effectiveRange: nil) as? Int == LiveGlyph.space)
        // One box per item, apart, each beside its text and centred on its first line.
        let boxes = v.boxRects
        try #require(boxes.count == 2)
        #expect(!boxes[0].intersects(boxes[1]))
        for (box, word) in zip(boxes, ["Fun", "he"]) {
            let at = offset(v, word)
            let line = fragment(v, at)
            #expect(box.maxX < x(v, at))
            #expect(box.minY >= line.minY - 1 && box.maxY <= line.maxY + 1)
            #expect(abs(box.midY - line.midY) < line.height / 3)
        }
        // Both items' text starts at the same x.
        #expect(abs(x(v, offset(v, "Fun")) - x(v, offset(v, "he"))) < 0.5)
    }

    @Test func aLongItemWrapsUnderItsTextNotUnderItsBox() {
        let words = Array(repeating: "wrapping", count: 12).joined(separator: " ")
        let v = field("- [ ] \(words)\n- short", width: 220)
        let start = 6
        let first = fragment(v, start)
        // The first character drawn on the second visual line.
        var second = start
        while second < (v.text as NSString).length && fragment(v, second).minY == first.minY { second += 1 }
        #expect(fragment(v, second).minY > first.minY)
        #expect(abs(x(v, second) - x(v, start)) < 0.5)
        let box = v.boxRects[0]
        #expect(box.midY < fragment(v, second).minY)
        #expect(box.maxX < x(v, second))
    }

    @Test func anEmptyItemsBoxIsOnItsOwnLine() {
        for text in ["- [ ] a\n- [ ] \n- [ ] b", "- [ ] a\n- [ ] "] {
            let v = field(text)
            let boxes = v.boxRects
            #expect(boxes.count == text.components(separatedBy: "[ ]").count - 1)
            #expect(boxes[1].minY >= boxes[0].maxY - 0.5, "\(text)")
            let line = lineFragment(v, offset(v, "[ ]", after: "a"))
            #expect(abs(boxes[1].midY - line.midY) < line.height / 3, "\(text)")
        }
    }

    @Test func nestedItemsIndentAndTheirBoxesFollow() {
        let v = field("- [ ] a\n  - [ ] b\n    - [x] c")
        let xs = ["a", "b", "c"].map { x(v, offset(v, $0, after: "]")) }
        #expect(xs[0] < xs[1] && xs[1] < xs[2])
        let boxes = v.boxRects
        #expect(boxes.count == 3)
        #expect(boxes[0].minX < boxes[1].minX && boxes[1].minX < boxes[2].minX)
    }

    @Test func aHeadingIsLargerThanTheBodyAndItsMarkerHidden() {
        let v = field("# Plan\nbody")
        #expect(hidden(v, 0) && hidden(v, 1))
        #expect((font(v, 2)?.pointSize ?? 0) > (font(v, 7)?.pointSize ?? 0))
        #expect(x(v, 2) < 0.5)
    }

    @Test func anEscapeShowsItsCharacterAndNoMark() {
        let v = field("\\*not bold\\* &amp; &lt;b&gt;")
        #expect(v.visibleText() == "*not bold* & <b>")
        #expect(font(v, 2)?.fontDescriptor.symbolicTraits.contains(.traitItalic) == false)
    }

    @Test func aLinkIsLinkColouredWithItsTargetHiddenAndOpensReadOnly() {
        let v = field("Read [the docs](https://example.com/docs) now", editable: false)
        let at = offset(v, "the docs")
        #expect(v.visibleText() == "Read the docs now")
        #expect(v.textStorage.attribute(.foregroundColor, at: at, effectiveRange: nil) as? UIColor == look.dope.colors.ring.uiColor)
        #expect(v.textStorage.attribute(.link, at: at, effectiveRange: nil) as? URL == URL(string: "https://example.com/docs"))
    }

    @Test func listsDrawNoMarkersAsText() {
        let v = field("1. one\n1. two\n- dot\n> quote")
        #expect(v.visibleText() == "one\ntwo\ndot\nquote")
        #expect(v.styler.doc?.ordinal.prefix(2) == [1, 2])
    }

    @Test func aCodeBlockHidesItsFencesAndReadsNothing() {
        let v = field("before\n```\n# not a heading\n**x**\n```\nafter")
        #expect(v.visibleText() == "before\n\n# not a heading\n**x**\n\nafter")
        let inner = offset(v, "# not")
        #expect(!hidden(v, inner))
        #expect(font(v, inner)?.fontDescriptor.symbolicTraits.contains(.traitMonoSpace) == true)
        // The fence lines are short: the block's padding.
        #expect(lineFragment(v, offset(v, "```")).height < fragment(v, inner).height)
    }

    @Test func aBlankLineBetweenBlocksIsAGapUnlessTheCaretIsOnIt() throws {
        let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 390, height: 600))
        let v = field("one\n\ntwo")
        window.addSubview(v)
        window.makeKeyAndVisible()
        let gap = fragment(v, 4).height
        #expect(gap < fragment(v, 0).height)
        try #require(v.becomeFirstResponder())
        v.selectedRange = NSRange(location: 4, length: 0)
        v.restyle()
        v.layoutManager.ensureLayout(for: v.textContainer)
        #expect(fragment(v, 4).height > gap)
        v.resignFirstResponder()
    }

    @Test func copyGivesTheShownTextAndTheMarkdownAndPasteTakesTheMarkdown() throws {
        let v = field("Say **hi** to [Ann](https://a.b)")
        let pb = try #require(UIPasteboard(name: UIPasteboard.Name("tp.test.\(UUID().uuidString)"), create: true))
        v.pasteboard = pb
        v.selectedRange = NSRange(location: 0, length: (v.text as NSString).length)
        v.copy(nil)
        #expect(pb.string == "Say hi to Ann")
        let md = pb.data(forPasteboardType: markdownPasteboardType).flatMap { String(data: $0, encoding: .utf8) }
            ?? pb.value(forPasteboardType: markdownPasteboardType) as? String
        #expect(md == "Say **hi** to [Ann](https://a.b)")
        #expect(pastedMarkdown(pb) == "Say **hi** to [Ann](https://a.b)")
        var replaced: (NSRange, String)?
        v.onReplace = { replaced = ($0, $1) }
        v.selectedRange = NSRange(location: 0, length: 0)
        v.paste(nil)
        #expect(replaced?.1 == "Say **hi** to [Ann](https://a.b)")
    }

    @Test func aTextReplacedWholeIsRestyledWhole() {
        // A box toggled read-only: the model rewrites the description and the view takes the new text whole.
        let v = field("- [ ] Tap\n- [ ] Second\n\n## Notes")
        MarkdownTextView.sync(v, text: "- [x] Tap\n- [ ] Second\n\n## Notes", look: look, tint: .systemBlue)
        v.layoutIfNeeded()
        #expect(v.visibleText() == "Tap\nSecond\n\nNotes")
        #expect(hidden(v, offset(v, "- [ ] Second")))
        #expect(hidden(v, offset(v, "## ")))
    }

    @Test func theFieldsHeightIsItsKeptLayouts() {
        let v = field("one\ntwo")
        v.isScrollEnabled = false
        let two = v.fittingHeight(width: v.bounds.width)
        let last = lineFragment(v, offset(v, "two"))
        #expect(abs(two - (last.maxY + v.textContainerInset.top + v.textContainerInset.bottom)) <= 1)
        v.textStorage.replaceCharacters(in: NSRange(location: 7, length: 0), with: "\nthree")
        v.restyle()
        #expect(v.fittingHeight(width: v.bounds.width) > two)
        // A short frame (SwiftUI's first one) does not cut the layout short.
        v.frame.size.height = 20
        v.layoutIfNeeded()
        #expect(v.fittingHeight(width: v.bounds.width) > two)
        #expect(v.textContainer.size.height > 1_000_000, "the container never follows the view's height")
        for k in 0..<5 {
            v.insertText("\(k)")
            v.restyle()
            _ = v.fittingHeight(width: v.bounds.width)
        }
        // VoiceOver's value is the shown text, kept until the next restyle.
        #expect(v.accessibilityValue?.contains("two\nthree") == true && v.accessibilityValue?.contains("*") == false)
    }

    @Test func aBoxTogglesItsItemInPlace() throws {
        let v = field("- [ ] a\n- [x] b")
        let controller = DescriptionController()
        controller.textView = v
        var sent: String?
        controller.onText = { sent = $0 }
        v.onToggleTask = { controller.toggle($0) }
        v.selectedRange = NSRange(location: 15, length: 0)

        v.toggleTask(at: 0)
        #expect(v.text == "- [x] a\n- [x] b")
        #expect(sent == "- [x] a\n- [x] b")
        #expect(v.selectedRange == NSRange(location: 15, length: 0))
        v.toggleTask(at: 1)
        #expect(v.text == "- [x] a\n- [ ] b")
        // The look follows: the box's task is restyled at once.
        let doc = try #require(v.styler.doc)
        #expect(doc.tasks.map(\.checked) == [true, false])
    }

    @Test func aTablesColumnsLineUp() throws {
        let v = field("| a | bbbbbbbb |\n| --- | --- |\n| cccccccc | d |")
        let columns = try #require(v.styler.tableColumns.first ?? nil)
        #expect(columns.count == 3)
        // The second column's content starts at the same x in both rows, and after the first column's line.
        let b = x(v, offset(v, "bbbbbbbb"))
        let d = x(v, offset(v, "d", after: "cccccccc"))
        #expect(abs(b - d) < 0.5)
        #expect(b > columns[1])
        // The delimiter row and the pipes have no glyphs; the delimiter row no height.
        #expect(hidden(v, offset(v, "---")))
        #expect(hidden(v, 0))
        #expect(lineFragment(v, offset(v, "---")).height < 1)
        // The header is bold.
        #expect(font(v, offset(v, "a"))?.fontDescriptor.symbolicTraits.contains(.traitBold) == true)
    }

    @Test func aTableWiderThanTheFieldIsARowPerLine() {
        let wide = String(repeating: "w", count: 60)
        let v = field("| \(wide) | \(wide) |\n| --- | --- |\n| a | b |", width: 200)
        #expect(v.styler.tableColumns == [nil])
        // A row per line: the inner pipe a separator, the outer ones and the delimiter row not drawn.
        #expect(hidden(v, 0))
        #expect(!hidden(v, offset(v, " | ") + 1))
        #expect(lineFragment(v, offset(v, "---")).height < 1)
        #expect(v.text == "| \(wide) | \(wide) |\n| --- | --- |\n| a | b |")
    }

    @Test func theTableButtonWritesATableTheFieldLaysOut() {
        let v = field("Plan")
        let controller = DescriptionController()
        controller.textView = v
        v.selectedRange = NSRange(location: 4, length: 0)
        controller.apply { insertTable($0, $1) }
        #expect(v.text == "Plan\n\n" + emptyTableMarkdown(columns: 3, rows: 3))
        #expect(v.selectedRange == NSRange(location: 8, length: 0))
        v.layoutIfNeeded()
        #expect(v.styler.doc?.tables.count == 1)
        #expect(v.styler.tableColumns.first ?? nil != nil)
    }

    @Test func aFoldedHeadingHidesItsSection() throws {
        let source = "## Notes\nsecret\n- [ ] hidden task\n## Next\nshown"
        let v = field(source, editable: false)
        let doc = try #require(v.styler.doc)
        let key = try #require(LiveFolds.of(doc, folded: []).headings[0]?.key)
        // Read-only on a task: every foldable heading has its chevron, folded or not.
        v.showsFolds = true
        v.restyle()
        #expect(v.styler.folds.headings[0]?.folded == false)
        #expect(v.styler.folds.headings[3]?.folded == false)
        v.folded = [key]
        v.restyle()
        v.layoutManager.ensureLayout(for: v.textContainer)
        #expect(lineFragment(v, offset(v, "secret")).height < 1)
        #expect(v.boxRects.isEmpty)
        #expect(fragment(v, offset(v, "shown")).height > 1)
        #expect(v.text == source)
        // Editing keeps the folds (`LiveFoldsTests`); unfolding shows the section.
        v.isEditable = true
        v.restyle()
        #expect(v.styler.folds.hidden.contains(1))
        v.toggleFold(key)
        v.layoutManager.ensureLayout(for: v.textContainer)
        #expect(lineFragment(v, offset(v, "secret")).height > 1)
    }

    @Test func aKeystrokeRestylesItsLineOnly() {
        let text = (0..<600).map { i in
            switch i % 6 {
            case 0: "## Section \(i)"
            case 1: "Some **bold** and *italic* text with a [link](https://example.com/\(i))"
            case 2: "- [ ] item \(i) with `code`"
            case 3: "1. numbered \(i)"
            case 4: "> quote \(i)"
            default: ""
            }
        }.joined(separator: "\n")
        let v = field(text)
        let at = offset(v, "item 302") + 4
        v.textStorage.replaceCharacters(in: NSRange(location: at, length: 0), with: "x")
        v.restyle()
        #expect(v.styler.styledLines <= 2)
        #expect(v.text == (text as NSString).replacingCharacters(in: NSRange(location: at, length: 0), with: "x"))
    }

    /// Typing latency in a 600-line description (spec §11.1: a keystroke within a frame): the text change, its restyle
    /// and the layout the field's height needs, on the simulator in a debug build.
    @Test func typingInALongDescriptionStaysWithinAFrame() {
        let line = "- [ ] a task with **bold**, *italic*, `code` and a [link](https://example.com) to read"
        let text = (0..<600).map { i in i % 10 == 0 ? "## Heading \(i)" : i % 10 == 5 ? "" : line }.joined(separator: "\n")
        let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 390, height: 844))
        let v = field(text)
        // A task's description: its 60 headings fold, one of them folded.
        v.showsFolds = true
        v.folded = [foldHeadings(LiveMarkdown().analyze(text))[10].key]
        v.restyle()
        window.addSubview(v)
        window.makeKeyAndVisible()
        _ = v.sizeThatFits(CGSize(width: 390, height: CGFloat.greatestFiniteMagnitude))
        var times: [Double] = []
        var parts: [[Double]] = [[], [], []]
        var at = offset(v, "a task", after: "Heading 300") + 6
        func ms(_ a: UInt64, _ b: UInt64) -> Double { Double(b - a) / 1e6 }
        for _ in 0..<30 {
            let t0 = DispatchTime.now().uptimeNanoseconds
            v.selectedRange = NSRange(location: at, length: 0)
            v.insertText("x")
            let t1 = DispatchTime.now().uptimeNanoseconds
            v.restyle()
            let t2 = DispatchTime.now().uptimeNanoseconds
            _ = v.sizeThatFits(CGSize(width: 390, height: CGFloat.greatestFiniteMagnitude))
            let t3 = DispatchTime.now().uptimeNanoseconds
            times.append(ms(t0, t3))
            parts[0].append(ms(t0, t1))
            parts[1].append(ms(t1, t2))
            parts[2].append(ms(t2, t3))
            at += 1
        }
        var analyses: [Double] = []
        for k in 0..<20 {
            let edited = (v.text as NSString).replacingCharacters(in: NSRange(location: at + k, length: 0), with: "y")
            let t0 = DispatchTime.now().uptimeNanoseconds
            _ = v.styler.live.analyze(edited)
            analyses.append(ms(t0, DispatchTime.now().uptimeNanoseconds))
        }
        print("typing latency: analysis alone \(analyses.sorted()[10]) ms")
        let s0 = DispatchTime.now().uptimeNanoseconds
        _ = v.visibleText()
        print("typing latency: the shown text (VoiceOver's value) \(ms(s0, DispatchTime.now().uptimeNanoseconds)) ms")
        let medians = parts.map { $0.dropFirst(5).sorted()[12] }
        print("typing latency parts (insert, restyle, layout): \(medians)")
        let sorted = times.dropFirst(5).sorted()
        let median = sorted[sorted.count / 2]
        let p95 = sorted[Int(Double(sorted.count - 1) * 0.95)]
        print("typing latency, 600 lines: median \(median) ms, p95 \(p95) ms")
        #expect(median < 16, "a keystroke took \(median) ms")
    }
}
