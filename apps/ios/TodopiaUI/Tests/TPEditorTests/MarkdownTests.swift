// Port of apps/android/feature/editor/src/test/kotlin/com/todopia/feature/editor/description/MarkdownTest.kt and
// FoldsTest.kt (web model/heading-folds.test.ts).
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

private func texts(_ spans: [MdSpan]) -> [MdText] {
    spans.flatMap { s -> [MdText] in
        switch s {
        case let .text(t): [t]
        case let .link(_, children): texts(children)
        case .attachment: []
        }
    }
}

private func links(_ spans: [MdSpan]) -> [String] {
    spans.compactMap { if case let .link(url, _) = $0 { url } else { nil } }
}

private func spans(_ b: MdBlock) -> [MdSpan] {
    switch b {
    case let .heading(_, s, _), let .paragraph(s, _), let .item(_, _, _, s, _), let .quote(s, _): s
    default: []
    }
}

private struct Item {
    let depth: Int
    let marker: String
    let checked: Bool?
    let spans: [MdSpan]
    let line: Int
}

private func items(_ blocks: [MdBlock]) -> [Item] {
    blocks.compactMap {
        if case let .item(d, m, c, s, l) = $0 { Item(depth: d, marker: m, checked: c, spans: s, line: l) } else { nil }
    }
}

struct MarkdownTests {
    private let att = "att:018f0000-0000-7000-8000-000000000001"

    @Test func headingsParagraphsAndRules() {
        let b = parseMarkdown("# Title\n\nFirst line\nsecond line\n\n---\n### Small")
        guard b.count == 4, case let .heading(level, _, _) = b[0], case let .heading(small, _, _) = b[3] else {
            Issue.record("blocks: \(b)")
            return
        }
        #expect(level == 1)
        #expect(text(spans(b[1])) == "First line second line")
        #expect(b[2] == .rule(line: 5))
        #expect(small == 3)
    }

    @Test func aTickTickHighlightIsBold() {
        let s = spans(parseMarkdown("before ==Сделай цель!!!== after")[0])
        #expect(text(s) == "before Сделай цель!!! after")
        #expect(texts(s).contains { $0.bold && $0.text == "Сделай цель!!!" })
        // An equals sign alone is text.
        #expect(text(spans(parseMarkdown("a = b == c")[0])) == "a = b == c")
    }

    @Test func anHtmlCommentIsNotShown() {
        let b = parseMarkdown("## Будни <!-- {\"folded\":true} -->\ntext <!-- a --> more")
        #expect(text(spans(b[0])) == "Будни ")
        #expect(text(spans(b[1])) == "text  more")
        // An unclosed one is text.
        #expect(text(spans(parseMarkdown("a <!-- b")[0])) == "a <!-- b")
    }

    @Test func aHardBreakKeepsItsLine() {
        #expect(text(spans(parseMarkdown("one  \ntwo")[0])) == "one\ntwo")
    }

    @Test func aCarriageReturnIsNotPartOfTheLine() {
        #expect(parseMarkdown("# T\r\ntext\r\n").count == 2)
    }

    @Test func listsAndTheirDepth() {
        let i = items(parseMarkdown("- one\n  - nested\n1. first\n- [ ] todo\n- [x] done"))
        #expect(i.map(\.depth) == [0, 1, 0, 0, 0])
        #expect(i.map(\.marker) == ["•", "•", "1.", "•", "•"])
        #expect(i.map(\.checked) == [nil, nil, nil, false, true])
        #expect(text(i[3].spans) == "todo")
    }

    @Test func aTaskItemToggles() {
        let md = "intro\n- [ ] a\n- [x] b\n* [X] c"
        #expect(toggleTask(md, line: 1) == "intro\n- [x] a\n- [x] b\n* [X] c")
        #expect(toggleTask(md, line: 2) == "intro\n- [ ] a\n- [ ] b\n* [X] c")
        #expect(toggleTask(md, line: 3) == "intro\n- [ ] a\n- [x] b\n* [ ] c")
        #expect(toggleTask(md, line: 0) == nil)
        #expect(toggleTask(md, line: 9) == nil)
    }

    @Test func theBlockRecordsItsLine() {
        #expect(items(parseMarkdown("a\n\n- [ ] x")).first?.line == 2)
    }

    @Test func quotesCodeAndTables() {
        let b = parseMarkdown("> quoted\n\n```\ncode here\n```\n\n| a | b |\n|---|---|\n| 1 | 2 |")
        #expect(text(spans(b[0])) == "quoted")
        #expect(b[1] == .code(text: "code here", line: 2))
        guard case let .table(header, aligns, rows, line) = b[2] else {
            Issue.record("not a table: \(b[2])")
            return
        }
        #expect(header.map(text) == ["a", "b"])
        #expect(aligns == [.none, .none])
        #expect(rows.map { $0.map(text) } == [["1", "2"]])
        #expect(line == 6)
    }

    @Test func inlineEmphasisCodeAndLinks() {
        let s = parseInline(
            "**bold** and *it* and ~~gone~~ and `code` and [site](https://example.com) and ![pic](https://x/y.png)"
        )
        #expect(text(s) == "bold and it and gone and code and site and pic")
        let t = texts(s)
        #expect(t.contains { $0.text == "bold" && $0.bold })
        #expect(t.contains { $0.text == "it" && $0.italic })
        #expect(t.contains { $0.text == "gone" && $0.strike })
        #expect(t.contains { $0.text == "code" && $0.code })
        #expect(links(s) == ["https://example.com"])
    }

    @Test func nestedEmphasisAndIntrawordUnderscores() {
        #expect(texts(parseInline("**bold *and italic***")).contains { $0.text == "and italic" && $0.bold && $0.italic })
        #expect(text(parseInline("snake_case_name")) == "snake_case_name")
    }

    @Test func attachmentReferencesAreChips() {
        let s = parseInline("see [report.pdf](\(att)) and ![shot](\(att)?w=50)")
        let chips: [(String, String, Bool)] = s.compactMap {
            if case let .attachment(id, name, image) = $0 { (id, name, image) } else { nil }
        }
        #expect(chips.map(\.1) == ["report.pdf", "shot"])
        #expect(chips.map(\.2) == [false, true])
        #expect(chips.first?.0 == "018f0000-0000-7000-8000-000000000001")
    }

    @Test func entitiesTheEditorWritesAreShownDecoded() {
        #expect(text(parseInline("a &amp; b &lt; c &gt; d")) == "a & b < c > d")
        #expect(decodeEntities("&#32;x") == " x")
        #expect(decodeEntities("&#x41;") == "A")
        #expect(decodeEntities("&unknown;") == "&unknown;")
    }

    @Test func bareAddressesBecomeLinks() {
        let s = parseInline("go to https://example.com/a?b=1, now")
        #expect(links(s) == ["https://example.com/a?b=1"])
        #expect(text(s) == "go to https://example.com/a?b=1, now")
        #expect(links(parseInline("see <https://x.y/z>")) == ["https://x.y/z"])
    }

    @Test func anEscapeIsLiteral() {
        #expect(text(parseInline("\\*not bold\\*")) == "*not bold*")
    }

    @Test func emptyTextHasNoBlocks() {
        #expect(parseMarkdown("").isEmpty)
        #expect(parseMarkdown("\n\n").isEmpty)
    }

    @Test func onlyHttpHttpsAndMailtoTargetsAreOpenable() {
        for ok in ["https://example.com", "http://a.b/c?d=e", "HTTPS://X.COM", "mailto:me@example.com"] {
            #expect(isOpenableLink(ok), "\(ok)")
        }
        for bad in [
            "example.com", "foo:", "file:///sdcard/x", "intent://x#Intent;end", "javascript:alert(1)", "/relative", "#top",
            "", "https:", "http://a b",
        ] {
            #expect(!isOpenableLink(bad), "\(bad)")
        }
    }

    @Test func emojiAndOtherScriptsKeepTheirText() {
        #expect(text(parseInline("**👍🏽 готово** ok")) == "👍🏽 готово ok")
        #expect(texts(parseInline("**👍🏽 готово** ok")).first?.bold == true)
    }

    // MARK: - Folds (FoldsTest.kt)

    @Test func aHeadingIsNamedByLevelTextAndHowManyEqualHeadingsComeBeforeIt() {
        #expect(foldKeys([(1, "Plan"), (2, "Notes"), (3, "Notes"), (2, "Notes")]) == [
            "1|0|Plan", "2|0|Notes", "3|0|Notes", "2|1|Notes",
        ])
        let before = foldKeys([(2, "Steps")])[0]
        #expect(foldKeys([(1, "New"), (2, "Steps")])[1] == before)
        #expect(foldKeys([(2, "Steps!")])[0] != before)
    }

    @Test func theKeysAreTheWebEditorsForTheSameMarkdown() {
        // The web names a heading by its text as the editor holds it: escapes and entities decoded, link text kept.
        let blocks = parseMarkdown("# A \\# b &amp; [c](https://x.y)\n\ntext\n\n#### Four\n\n## Two\n\n- item")
        #expect(foldKeysOf(blocks) == ["1|0|A # b & c", nil, nil, "2|0|Two", nil])
    }

    @Test func aFoldedHeadingHidesUpToTheNextHeadingOfItsLevelOrHigher() {
        // H1 · p · H2 · p · H3 · p · H2 · p · H1 · p
        let levels = [1, 0, 2, 0, 3, 0, 2, 0, 1, 0]
        func set(_ i: Int...) -> [Bool] { levels.indices.map { i.contains($0) } }
        #expect(hiddenBlocks(levels, set()) == levels.map { _ in false })
        #expect(hiddenBlocks(levels, set(2)) == set(3, 4, 5))
        #expect(hiddenBlocks(levels, set(0)) == set(1, 2, 3, 4, 5, 6, 7))
        #expect(hiddenBlocks(levels, set(8)) == set(9))
        // A folded heading inside a folded section stays hidden; its own fold holds once the outer one opens.
        #expect(hiddenBlocks(levels, set(0, 4)) == hiddenBlocks(levels, set(0)))
        #expect(hiddenBlocks(levels, set(4)) == set(5))
    }

    @Test func onlyAHeadingWithSomethingUnderItFolds() {
        let blocks = parseMarkdown("## Empty\n\n## Full\n\ntext\n\n### Last")
        #expect(!foldsSomething(blocks, 0))
        #expect(foldsSomething(blocks, 1))
        #expect(!foldsSomething(blocks, 3))
    }

    @MainActor @Test func theDeviceKeepsTheLatestTasksFoldsUpToTheCap() {
        var m: [(taskId: String, keys: [String])] = []
        m = withHeadingFolds(m, "a", ["k"])
        m = withHeadingFolds(m, "b", ["k"])
        m = withHeadingFolds(m, "a", ["k2"])
        #expect(m.map(\.taskId) == ["b", "a"])
        #expect(!withHeadingFolds(m, "a", []).contains { $0.taskId == "a" })
        for i in 0..<maxFoldedTasks { m = withHeadingFolds(m, "t\(i)", ["k"]) }
        #expect(m.count == maxFoldedTasks)
        #expect(!m.contains { $0.taskId == "b" })

        let memory = MemoryHeadingFolds()
        memory.setFolds(["2|0|Steps"], of: "t1")
        #expect(memory.folds(of: "t1") == ["2|0|Steps"])
        memory.setFolds([], of: "t1")
        #expect(memory.all.isEmpty)
    }
}
