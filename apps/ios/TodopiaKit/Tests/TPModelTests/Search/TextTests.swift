// Port of apps/android/model/src/test/kotlin/com/todopia/model/search/TextTest.kt and AndroidRegexTest.kt
// web/src/lib/search/{normalize,query,markdown,highlight}.test.ts. Strings compare as code units where the subject is
// a normalized form (Swift's `==` on String is canonical equivalence: `é` equals `e` + U+0301).
import Foundation
import Testing
@testable import TPModel

private func units(_ s: String) -> [UInt16] { Array(s.utf16) }

/// The text of a UTF-16 range.
private func sub(_ text: String, _ r: MatchRange) -> String { String(decoding: Array(text.utf16)[r.start..<r.end], as: UTF16.self) }

private func words(_ text: String, _ ranges: [MatchRange]) -> [String] { ranges.map { sub(text, $0) } }

struct NormalizeTests {
    @Test func lowerCases() {
        #expect(units(normalize("Inbox")) == units("inbox"))
        #expect(units(normalize("ÅLAND")) == units("aland"))
    }

    @Test func treatsYoAsYeAndShortIAsI() {
        #expect(units(normalize("Ёлка")) == units("елка"))
        #expect(units(normalize("йод")) == units("иод"))
        #expect(units(normalize("Йога Ёж")) == units("иога еж"))
    }

    @Test func stripsLatinAccents() {
        #expect(units(normalize("Caf\u{E9} cr\u{E8}me")) == units("cafe creme"))
        #expect(units(normalize("na\u{EF}ve Zo\u{EB} \u{D1}and\u{FA}")) == units("naive zoe nandu"))
    }

    @Test func isTheSameForComposedAndDecomposedInput() {
        #expect(units(normalize("\u{E9}")) == units(normalize("e\u{301}")))
    }

    @Test func keepsDigitsPunctuationAndSpaces() {
        #expect(normalize("3 days: view!") == "3 days: view!")
        #expect(normalize("") == "")
    }

    @Test func lowerCasesAFinalSigmaAsJavaScriptAndJavaDo() {
        #expect(units(normalize("ΟΔΟΣ")) == units("οδος"))
    }
}

struct QueryTests {
    @Test func splitsTagTokensFromTheText() {
        #expect(parseQuery("#a b #c") == ParsedQuery(text: "b", tagTokens: ["a", "c"]))
        #expect(parseQuery("buy milk") == ParsedQuery(text: "buy milk", tagTokens: []))
        #expect(parseQuery("  buy   #Work  milk ") == ParsedQuery(text: "buy milk", tagTokens: ["work"]))
    }

    @Test func dropsALoneHash() {
        #expect(parseQuery("#") == ParsedQuery(text: "", tagTokens: []))
        #expect(parseQuery("# milk") == ParsedQuery(text: "milk", tagTokens: []))
    }

    @Test func removesZeroWidthCharacters() {
        #expect(parseQuery("#wo\u{200B}rk mi\u{200D}lk") == ParsedQuery(text: "milk", tagTokens: ["work"]))
        #expect(parseQuery("#\u{200B}") == ParsedQuery(text: "", tagTokens: []))
    }

    @Test func normalizesTagTokensAndKeepsRussianText() {
        #expect(parseQuery("#Ёлка купить хлеб") == ParsedQuery(text: "купить хлеб", tagTokens: ["елка"]))
        #expect(parseQuery("#Caf\u{E9}") == ParsedQuery(text: "", tagTokens: ["cafe"]))
    }

    @Test func treatsAHashInsideAWordAsText() {
        #expect(parseQuery("c# notes") == ParsedQuery(text: "c# notes", tagTokens: []))
    }

    private let tags = [
        TagName("1", "Work"),
        TagName("2", "workout"),
        TagName("3", "Deep work"),
        TagName("4", "Ёлка"),
        TagName("5", "zero\u{200B}width"),
    ]

    @Test func matchesTheLiveTagsWhoseNormalizedNameStartsWithTheToken() {
        #expect(matchTags(["work"], tags) == [["1", "2"]])
        #expect(matchTags(["deep"], tags) == [["3"]])
        #expect(matchTags(["deep w"], tags) == [["3"]])
        #expect(matchTags(["елка"], tags) == [["4"]])
    }

    @Test func ignoresZeroWidthCharactersInNames() {
        #expect(matchTags(["zerow"], tags) == [["5"]])
    }

    @Test func oneGroupPerTokenInOrder() {
        #expect(matchTags(["work", "елка"], tags) == [["1", "2"], ["4"]])
    }

    @Test func returnsNilWhenATokenMatchesNoTagNoTokensMeansNoGroups() {
        #expect(matchTags(["work", "nope"], tags) == nil)
        #expect(matchTags(["x"], []) == nil)
        #expect(matchTags([], tags) == [])
    }
}

struct PlainTextTests {
    @Test func returnsPlainTextUnchanged() {
        #expect(plainText("buy milk") == "buy milk")
        #expect(plainText("") == "")
    }

    @Test func dropsHeadingMarkers() {
        #expect(plainText("# Title\n\n### Sub") == "Title Sub")
    }

    @Test func dropsListTaskListAndQuoteMarkers() {
        #expect(plainText("- one\n* two\n+ three") == "one two three")
        #expect(plainText("1. first\n2) second") == "first second")
        #expect(plainText("- [ ] open\n- [x] done") == "open done")
        #expect(plainText("> quoted\n>> deeper") == "quoted deeper")
        #expect(plainText("  - nested") == "nested")
    }

    @Test func keepsLinkTextWithoutTheURL() {
        #expect(plainText("see [the docs](https://example.com/a?b=1) now") == "see the docs now")
        #expect(plainText("[t](https://x.y \"title\")") == "t")
    }

    @Test func dropsAttTargetsAndKeepsTheNamesOfAttachments() {
        let id = "01937c1e-8b2a-7f00-9c1d-3e4f5a6b7c8d"
        #expect(plainText("![Screenshot 10.04.png](att:\(id))") == "Screenshot 10.04.png")
        #expect(plainText("![Screenshot.png](att:\(id)?w=50)\n\n[invoice-2026-11.pdf](att:\(id))") == "Screenshot.png invoice-2026-11.pdf")
        #expect(plainText("see [the log](att:\(id)) now") == "see the log now")
        #expect(plainText("![a \\] b \\[c\\] (d).png](att:\(id))") == "a ] b [c] (d).png")
    }

    @Test func keepsImageAltTextWithoutTheURL() {
        #expect(plainText("![a cat](cat.png) here") == "a cat here")
    }

    @Test func dropsEmphasisMarkers() {
        #expect(plainText("**bold** and *it* and __b__ and _i_ and ~~gone~~") == "bold and it and b and i and gone")
        #expect(plainText("***both***") == "both")
    }

    @Test func keepsIntrawordUnderscoresAndArithmeticStars() {
        #expect(plainText("snake_case_name") == "snake_case_name")
        #expect(plainText("привет_мир_тест") == "привет_мир_тест")
        #expect(plainText("слово *жирно* и _курсив_") == "слово жирно и курсив")
        #expect(plainText("2*3*4") == "2*3*4")
    }

    @Test func keepsCodeTextAndDropsTheMarkers() {
        #expect(plainText("run `make check` now") == "run make check now")
        #expect(plainText("```ts\nconst a = 1;\n```") == "const a = 1;")
        #expect(plainText("~~~\n# not a heading\n~~~") == "# not a heading")
    }

    @Test func doesNotApplyEmphasisInsideCode() {
        #expect(plainText("`a*b*c` and `*x*`") == "a*b*c and *x*")
    }

    @Test func keepsHTMLLikeTextAsText() {
        #expect(plainText("use <div> and <b>x</b>") == "use <div> and <b>x</b>")
    }

    @Test func unescapesBackslashEscapedPunctuation() {
        #expect(plainText("\\*not emphasis\\*") == "*not emphasis*")
    }

    @Test func dropsHorizontalRules() {
        #expect(plainText("a\n\n---\n\nb") == "a b")
    }

    @Test func collapsesWhitespace() {
        #expect(plainText("a  \n\n\n b\t\tc  ") == "a b c")
    }

    // The editor stores & < > as entities and a leading space or tab as a numeric one; they must not become terms.
    @Test func decodesTheNamedEntities() {
        #expect(plainText("a &amp; b") == "a & b")
        #expect(plainText("x &lt; y &gt; z") == "x < y > z")
    }

    @Test func decodesANumericLeadingSpaceOrTabAndCollapsesIt() {
        #expect(plainText("&#32;indented") == "indented")
        #expect(plainText("&#9;tabbed") == "tabbed")
        #expect(plainText("line one\n&#32;&#32;line two") == "line one line two")
    }

    @Test func decodesQuotesHexReferencesAndAstralCodePoints() {
        #expect(plainText("&quot;q&quot; &#39;s&#39; &apos;t&apos;") == "\"q\" 's' 't'")
        #expect(plainText("&#x41;&#X42;") == "AB")
        #expect(plainText("&#128512; ok") == "\u{1F600} ok")
    }

    @Test func decodesOnceAmpLtIsTheTextLt() {
        #expect(plainText("&amp;lt; and &amp;amp;") == "&lt; and &amp;")
    }

    @Test func leavesUnknownOrInvalidReferencesAsText() {
        #expect(plainText("&foo; &#0; &#xD800; &#99999999; AT&T") == "&foo; &#0; &#xD800; &#99999999; AT&T")
    }

    @Test func decodesInsideCodeAndAfterMarkupIsGone() {
        #expect(plainText("**a &amp; b** and `x &lt; y`") == "a & b and x < y")
        #expect(plainText("[R&amp;D](https://x.y)") == "R&D")
    }

    /// AndroidRegexTest's second case: a no-break space and an ideographic space part words as JavaScript's `\s` does.
    @Test func unicodeWhiteSpaceStillSeparatesWords() {
        #expect(plainText("**a**\u{A0}b\u{3000}c") == "a b c")
    }

    @Test func aNumberIsJavaScriptsAsciiDigitsNotEveryUnicodeDigit() {
        // An Arabic-Indic "1." is no list marker (ICU's `\d` would take it).
        #expect(plainText("\u{661}. item") == "\u{661}. item")
    }

    /// AndroidRegexTest's first case, as its hazard is here: ICU's `\s` and `\d` are not JavaScript's, so no search
    /// pattern may spell them (the web is the reference).
    @Test func noSearchPatternUsesICUsWhiteSpaceOrDigitClass() throws {
        let file = RepoRoot.url.appendingPathComponent("apps/ios/TodopiaKit/Sources/TPModel/Search/Markdown.swift")
        let source = try String(contentsOf: file, encoding: .utf8)
        let offenders = source.split(separator: "\n").filter { line in
            !line.trimmingCharacters(in: .whitespaces).hasPrefix("//") && (line.contains("\\\\s") || line.contains("\\\\d"))
        }
        #expect(offenders.isEmpty, "\(offenders)")
    }
}

struct MarkTermsTests {
    @Test func marksTheWordsWhoseNormalizedFormIsATerm() {
        let text = "Buy groceries, then Groceries again"
        let ranges = markTerms(text, ["groceries"])
        #expect(words(text, ranges) == ["groceries", "Groceries"])
        #expect(ranges == [MatchRange(4, 13), MatchRange(20, 29)])
    }

    @Test func matchesWholeWordsOnly() {
        #expect(markTerms("grocery store", ["groc"]).isEmpty)
    }

    @Test func rangesIndexTheOriginalTextWithDecomposedCharactersAndYo() {
        let text = "Cafe\u{301} ёлка й x"
        #expect(words(text, markTerms(text, ["cafe", "елка", "и"])).map(units) == ["Cafe\u{301}", "ёлка", "й"].map(units))
        let precomposed = "Caf\u{E9} крем"
        #expect(words(precomposed, markTerms(precomposed, ["cafe"])).map(units) == [units("Caf\u{E9}")])
    }

    @Test func splitsOnPunctuationAsTheIndexDoes() {
        let text = "e-mail, phone/sms"
        #expect(words(text, markTerms(text, ["mail", "sms"])) == ["mail", "sms"])
    }

    @Test func isEmptyForNoTermsOrNoText() {
        #expect(markTerms("anything", [String]()).isEmpty)
        #expect(markTerms("", ["a"]).isEmpty)
    }

    @Test func hasTermsSaysWhetherATextHasASearchableWord() {
        #expect(hasTerms("a"))
        #expect(!hasTerms(""))
        #expect(!hasTerms("-"))
        #expect(!hasTerms(" ... "))
        #expect(!hasTerms("\u{301}"))
    }
}

struct SnippetTests {
    @Test func isNilWhenNothingMatches() {
        #expect(snippet("nothing to see", ["zebra"]) == nil)
        #expect(snippet("", ["a"]) == nil)
    }

    @Test func returnsAShortTextWholeWithRangesOnTheMatchedWords() throws {
        let s = try #require(snippet("the quarterly budget review", ["budget"]))
        #expect(s.text == "the quarterly budget review")
        #expect(words(s.text, s.ranges) == ["budget"])
    }

    @Test func isAtMost90CharactersStartsAtAWordAtMost30BeforeTheMatchWithEllipses() throws {
        let filler = (0..<40).map { "word\($0)" }.joined(separator: " ")
        let s = try #require(snippet("\(filler) needle \(filler)", ["needle"]))
        #expect(s.text.utf16.count <= 90)
        #expect(s.text.hasPrefix("\u{2026}"))
        #expect(s.text.hasSuffix("\u{2026}"))
        #expect(words(s.text, s.ranges) == ["needle"])
        let at = try #require(s.text.range(of: "needle"))
        #expect(s.text.utf16.distance(from: s.text.startIndex, to: at.lowerBound) <= 32) // the ellipsis plus at most 30
        // the first kept word is whole
        #expect(String(s.text.dropFirst()).firstMatch(of: #/^word[0-9]+ /#) != nil)
    }

    @Test func hasNoLeadingEllipsisWhenTheMatchIsWithinTheFirst30Characters() throws {
        let s = try #require(snippet("a needle \(String(repeating: "tail ", count: 40))", ["needle"]))
        #expect(s.text.hasPrefix("a needle"))
        #expect(s.text.hasSuffix("\u{2026}"))
        #expect(s.text.utf16.count <= 90)
    }

    @Test func hasNoTrailingEllipsisWhenTheTextEndsInsideTheWindow() throws {
        let s = try #require(snippet("\(String(repeating: "head ", count: 30))needle end", ["needle"]))
        #expect(s.text.hasSuffix("needle end"))
        #expect(!s.text.hasSuffix("\u{2026}"))
        #expect(s.text.hasPrefix("\u{2026}"))
    }

    @Test func marksEveryMatchedWordInsideTheWindowAndDropsThoseOutside() throws {
        let s = try #require(snippet("x needle y \(String(repeating: "pad ", count: 60)) needle z", ["needle"]))
        #expect(words(s.text, s.ranges) == ["needle"])
    }

    @Test func turnsLineBreaksIntoSpacesWithoutMovingTheRanges() throws {
        let s = try #require(snippet("first line\nsecond needle line", ["needle"]))
        #expect(s.text == "first line second needle line")
        #expect(words(s.text, s.ranges) == ["needle"])
    }

    @Test func honoursAnotherWidth() throws {
        let pad = String(repeating: "pad ", count: 30)
        let s = try #require(snippet("\(pad)needle \(pad)", ["needle"], width: 40))
        #expect(s.text.utf16.count <= 40)
        #expect(words(s.text, s.ranges) == ["needle"])
    }

    @Test func neverCutsASurrogatePairAtTheEnd() throws {
        let s = try #require(snippet("w match \(String(repeating: "\u{1F600}", count: 60))", ["match"]))
        let u = Array(s.text.utf16)
        #expect(u.count <= 90)
        #expect(s.text.hasSuffix("\u{2026}"))
        #expect(!(0xD800..<0xDC00).contains(u[u.count - 2])) // no high surrogate before the ellipsis
        #expect(!s.text.unicodeScalars.contains("\u{FFFD}")) // no half pair decoded
    }

    @Test func neverSeparatesACombiningMarkFromItsBaseLetterAtTheEnd() throws {
        let s = try #require(snippet("a match \(String(repeating: "e\u{301}", count: 60))", ["match"]))
        #expect(s.text.utf16.count <= 90)
        var body = s.text.unicodeScalars
        body.removeLast() // the ellipsis
        #expect(body.last == "\u{301}") // a base letter without its mark would have been cut apart
    }

    @Test func stopsScanningOnceTheWindowIsFilled() throws {
        let text = "needle \(String(repeating: "x ", count: 100_000))"
        let clock = ContinuousClock()
        var s: Snippet?
        let took = clock.measure { s = snippet(text, ["needle"]) }
        #expect(took < .milliseconds(200))
        #expect(try #require(s).ranges == [MatchRange(0, 6)])
    }
}
