// Port of apps/android/model/src/test/kotlin/com/todopia/model/search/IndexCoreTest.kt
// web/src/lib/search/index-core.test.ts, without the device archive's cases (`archived`, `dropArchived`).
import Testing
@testable import TPModel

private let msDay: Int64 = 86_400_000

private func doc(
    _ id: String,
    _ title: String,
    _ description: String = "",
    _ tags: [String] = [],
    done: Bool = false,
    completedAt: Int64 = 0
) -> IndexDoc {
    IndexDoc(id, title, description, tags, done, completedAt)
}

/// A core whose tags `g-name` are live with that name.
private func withTags(_ names: String...) -> IndexCore {
    var core = IndexCore()
    core.tags(names.map { TagName("g-\($0)", $0) }, [String]())
    return core
}

private func ids(_ core: IndexCore, _ q: String, _ limit: Int = 20) -> [String] {
    core.query(q, [], limit, limit).open.map(\.id)
}

private func q(_ core: IndexCore, _ text: String, _ tags: [[String]] = [], open: Int = 20, done: Int = 20) -> SearchResult {
    core.query(text, tags, open, done)
}

private func idsOf(_ hits: [SearchHit]) -> [String] { hits.map(\.id) }

/// The text of a UTF-16 range.
private func sub(_ text: String, _ r: MatchRange) -> String { String(decoding: Array(text.utf16)[r.start..<r.end], as: UTF16.self) }

struct IndexCoreTests {
    @Test func findsATaskByATitleWordAndByAPrefix() {
        var core = IndexCore()
        core.upsert([doc("a", "Buy groceries"), doc("b", "Call the dentist")])
        #expect(ids(core, "groceries") == ["a"])
        #expect(ids(core, "groc") == ["a"])
        #expect(ids(core, "den") == ["b"])
    }

    @Test func requiresEveryTermAND() {
        var core = IndexCore()
        core.upsert([doc("a", "Buy milk"), doc("b", "Buy bread and milk"), doc("c", "Bread")])
        #expect(ids(core, "buy milk").sorted() == ["a", "b"])
        #expect(ids(core, "milk bread") == ["b"])
    }

    @Test func fuzzyMatchesEditDistance1OnlyFrom4Characters() {
        var core = IndexCore()
        core.upsert([doc("a", "Meeting notes"), doc("b", "Cat photo")])
        #expect(ids(core, "meting") == ["a"]) // missing letter, 6 chars
        #expect(ids(core, "notez") == ["a"]) // wrong letter, 5 chars
        #expect(ids(core, "catt") == ["b"]) // 4 chars, prefix + fuzzy
        #expect(ids(core, "cxt").isEmpty) // 3 chars: no fuzzy
        #expect(ids(core, "cot").isEmpty)
    }

    @Test func doesNotFuzzyMatchAtDistance2() {
        var core = IndexCore()
        core.upsert([doc("a", "Meeting")])
        #expect(ids(core, "mtng").isEmpty)
    }

    @Test func findsByTagAndByDescription() {
        var core = withTags("finance", "home")
        core.upsert([doc("a", "Plan", "the quarterly budget review", ["g-finance"]), doc("b", "Other", "", ["g-home"])])
        #expect(ids(core, "finance") == ["a"])
        #expect(ids(core, "budget") == ["a"])
        #expect(ids(core, "home") == ["b"])
    }

    @Test func ranksTitleAboveTagAboveDescription() {
        var core = withTags("rocket")
        core.upsert([doc("desc", "Zzz", "rocket"), doc("tag", "Zzz", "", ["g-rocket"]), doc("title", "rocket", "")])
        #expect(ids(core, "rocket") == ["title", "tag", "desc"])
    }

    @Test func splitsOnPunctuation() {
        var core = IndexCore()
        core.upsert([doc("a", "e-mail, phone/sms")])
        #expect(ids(core, "mail") == ["a"])
        #expect(ids(core, "sms") == ["a"])
    }

    @Test func normalizesTermsCaseAccentsYoShortI() {
        var core = IndexCore()
        core.upsert([doc("a", "Ёлка"), doc("b", "Йод"), doc("c", "Caf\u{E9} cr\u{E8}me")])
        #expect(ids(core, "ЕЛКА") == ["a"])
        #expect(ids(core, "иод") == ["b"])
        #expect(ids(core, "cafe creme") == ["c"])
        #expect(ids(core, "CAF\u{C9}") == ["c"])
    }

    @Test func upsertReplacesADocumentAlreadyPresent() {
        var core = withTags("oldtag", "newtag")
        core.upsert([doc("a", "old title", "", ["g-oldtag"])])
        core.upsert([doc("a", "new title", "", ["g-newtag"])])
        #expect(ids(core, "old").isEmpty)
        #expect(ids(core, "oldtag").isEmpty)
        #expect(ids(core, "new") == ["a"])
        #expect(ids(core, "newtag") == ["a"])
        #expect(core.size == 1)
    }

    @Test func upsertWithTheSameIdTwiceInOneBatchKeepsTheLast() {
        var core = IndexCore()
        core.upsert([doc("a", "first"), doc("a", "second")])
        #expect(ids(core, "first").isEmpty)
        #expect(ids(core, "second") == ["a"])
    }

    @Test func removeDropsDocumentsAndIgnoresUnknownIds() {
        var core = IndexCore()
        core.upsert([doc("a", "alpha task"), doc("b", "alpha other")])
        core.remove(["a", "nope"])
        #expect(ids(core, "alpha") == ["b"])
        core.remove(["b"])
        #expect(ids(core, "alpha").isEmpty)
    }

    @Test func aRemovedIdCanBeAddedAgain() {
        var core = IndexCore()
        core.upsert([doc("a", "alpha")])
        core.remove(["a"])
        core.upsert([doc("a", "beta")])
        #expect(ids(core, "alpha").isEmpty)
        #expect(ids(core, "beta") == ["a"])
    }

    @Test func capsHitsAtTheLimitAndReturnsScoreAndMatchedTerms() {
        var core = IndexCore()
        core.upsert((0..<30).map { doc("t\($0)", "common word \($0)") })
        let r = core.query("common", [], 5, 5)
        #expect(r.open.count == 5)
        #expect(r.openTotal == 30)
        #expect(r.open[0].score > 0)
        #expect(r.open[0].terms == ["common"])
    }

    @Test func anEmptyOrBlankQueryHasNoHitsAnEmptyIndexToo() {
        var core = IndexCore()
        #expect(core.query("x", [], 5, 5) == SearchResult.empty)
        core.upsert([doc("a", "alpha")])
        #expect(core.query("", [], 5, 5) == SearchResult.empty)
        #expect(core.query("   ", [], 5, 5) == SearchResult.empty)
        let capped = core.query("alpha", [], 0, 0)
        #expect(capped.open.isEmpty)
        #expect(capped.openTotal == 1) // the totals count what matches, the caps only cut the hits
    }

    @Test func aPrefixMatchRanksBelowAnExactOneAndTheTermsNameTheIndexedWord() {
        var core = IndexCore()
        core.upsert([doc("exact", "plan"), doc("prefix", "planning")])
        let hits = core.query("plan", [], 5, 5).open
        #expect(idsOf(hits) == ["exact", "prefix"])
        #expect(hits[1].terms == ["planning"])
    }

    @Test func equalScoresKeepTheIndexingOrder() {
        var core = IndexCore()
        core.upsert([doc("b", "same"), doc("a", "same"), doc("c", "same")])
        #expect(ids(core, "same") == ["b", "a", "c"])
    }

    @Test func manyTermsAddedAndRemovedAtOnceKeepThePrefixScanExact() {
        // More than the bulk threshold: the sorted term array is rebuilt in one pass, not edited term by term.
        var core = IndexCore()
        core.upsert((0..<100).map { doc("t\($0)", "alpha\($0) beta") })
        #expect(core.query("alpha", [], 200, 200).openTotal == 100)
        core.remove((0..<50).map { "t\($0)" })
        #expect(core.query("alpha", [], 200, 200).openTotal == 50)
        #expect(core.query("beta", [], 200, 200).openTotal == 50)
        // A few terms: edited one by one.
        core.upsert([doc("t1", "alpha1 gamma")])
        #expect(core.query("alpha", [], 200, 200).openTotal == 51)
        #expect(ids(core, "gamm") == ["t1"])
        core.remove(["t1"])
        #expect(ids(core, "gamm").isEmpty)
    }
}

struct IndexCoreOpenDoneTests {
    @Test func splitsHitsByDoneCutsEachGroupAtItsOwnLimitAndCountsTheTotals() {
        var core = IndexCore()
        core.upsert(
            (0..<7).map { doc("o\($0)", "common \($0)") }
                + (0..<5).map { doc("d\($0)", "common \($0)", done: true, completedAt: Int64($0 + 1) * msDay) }
        )
        let r = q(core, "common", open: 3, done: 2)
        #expect(r.open.count == 3)
        #expect(r.done.count == 2)
        #expect(r.openTotal == 7)
        #expect(r.doneTotal == 5)
        #expect(r.open.allSatisfy { $0.id.hasPrefix("o") })
        #expect(r.done.allSatisfy { $0.id.hasPrefix("d") })
    }

    @Test func aHitCarriesItsScoreMatchedTermsAndInTitle() throws {
        var core = IndexCore()
        core.upsert([doc("t", "rocket plan"), doc("d", "plan", "launch a rocket soon")])
        let byId = Dictionary(q(core, "rocket").open.map { ($0.id, $0) }, uniquingKeysWith: { a, _ in a })
        let t = try #require(byId["t"])
        let d = try #require(byId["d"])
        #expect(t.inTitle)
        #expect(t.terms == ["rocket"])
        #expect(t.score > 0)
        #expect(t.snippet == nil)
        #expect(!d.inTitle)
        #expect(d.terms == ["rocket"])
    }
}

struct IndexCoreSnippetTests {
    @Test func aDescriptionOnlyHitHasASnippetOfAtMost90CharactersWithRangesOnTheMatchedWords() throws {
        let filler = (0..<30).map { "filler\($0)" }.joined(separator: " ")
        var core = IndexCore()
        core.upsert([doc("a", "Plan", "\(filler) budget \(filler)")])
        let hit = q(core, "budget").open[0]
        #expect(!hit.inTitle)
        let s = try #require(hit.snippet)
        #expect(s.text.utf16.count <= 90)
        #expect(s.text.hasPrefix("\u{2026}") && s.text.hasSuffix("\u{2026}"))
        #expect(s.ranges.map { sub(s.text, $0) } == ["budget"])
    }

    @Test func marksTheWordAFuzzyOrPrefixQueryMatched() throws {
        var core = IndexCore()
        core.upsert([doc("a", "Plan", "the quarterly budget review")])
        for text in ["budg", "budjet"] {
            let s = try #require(q(core, text).open.first?.snippet, "\(text)")
            #expect(s.ranges.map { sub(s.text, $0) } == ["budget"], "\(text)")
        }
    }

    @Test func aTitleHitHasNoSnippetATagOnlyMatchHasNoneEither() {
        var core = withTags("finance")
        core.upsert([doc("a", "budget", "budget again"), doc("b", "Zzz", "nothing", ["g-finance"])])
        #expect(q(core, "budget").open[0].snippet == nil)
        let b = q(core, "finance").open[0]
        #expect(b.id == "b")
        #expect(!b.inTitle)
        #expect(b.snippet == nil)
    }

    @Test func snippetsComeFromThePlainDescriptionAsIndexedWhateverIsCut() {
        var core = IndexCore()
        core.upsert([doc("a", "Plan", "line one\nthe needle line")])
        #expect(q(core, "needle").open[0].snippet?.text == "line one the needle line")
    }

    @Test func aHitDeepInALongDescriptionGetsABoundedSnippetAroundTheMatch() throws {
        var core = IndexCore()
        let filler = String(repeating: "filler ", count: 500)
        core.upsert([doc("a", "Plan", "\(filler)needle \(filler)")])
        let s = try #require(q(core, "needle").open[0].snippet)
        #expect(s.text.utf16.count <= 90)
        #expect(s.ranges.map { sub(s.text, $0) } == ["needle"])
    }
}

struct IndexCoreTagsTests {
    @Test func aWordMatchingATagNameFindsTheTask() {
        var core = withTags("errands")
        core.upsert([doc("a", "x", "", ["g-errands"]), doc("b", "y")])
        #expect(ids(core, "errands") == ["a"])
    }

    @Test func aTagNeverNamedIsNotSearchableByItsId() {
        var core = IndexCore()
        core.upsert([doc("a", "x", "", ["g-ghost"])])
        #expect(ids(core, "ghost").isEmpty)
    }

    @Test func aRenameReindexesTheDocumentsCarryingTheTag() {
        var core = withTags("errands")
        core.upsert([doc("a", "x", "", ["g-errands"]), doc("b", "y")])
        core.tags([TagName("g-errands", "chores")], [String]())
        #expect(ids(core, "errands").isEmpty)
        #expect(ids(core, "chores") == ["a"])
    }

    @Test func aTagRemovedFromTheLiveSetStopsMatchingRestoringItMatchesAgain() {
        var core = withTags("errands")
        core.upsert([doc("a", "x", "", ["g-errands"])])
        core.tags([], ["g-errands"])
        #expect(ids(core, "errands").isEmpty)
        core.tags([TagName("g-errands", "errands")], [String]())
        #expect(ids(core, "errands") == ["a"])
    }

    @Test func aTagMessageReindexesDocumentsThatArrivedBeforeTheTag() {
        var core = IndexCore()
        core.upsert([doc("a", "x", "", ["g-late"])])
        #expect(ids(core, "late").isEmpty)
        core.tags([TagName("g-late", "late")], [String]())
        #expect(ids(core, "late") == ["a"])
    }

    @Test func linksOnAndOffReindexTheDocument() {
        var core = withTags("urgent")
        core.upsert([doc("a", "x")])
        core.links([("a", "g-urgent")], [])
        #expect(ids(core, "urgent") == ["a"])
        core.links([], [("a", "g-urgent")])
        #expect(ids(core, "urgent").isEmpty)
    }

    @Test func aLinksMessageForAnUnknownDocumentAppliesWhenTheDocumentArrives() {
        var core = withTags("urgent")
        core.links([("late", "g-urgent")], [])
        #expect(ids(core, "urgent").isEmpty)
        core.upsert([doc("late", "x", "", ["g-urgent"])])
        #expect(ids(core, "urgent") == ["late"])
    }

    @Test func anUpsertReplacesTheTagIdsADocumentHad() {
        var core = withTags("one", "two")
        core.upsert([doc("a", "x", "", ["g-one"])])
        core.upsert([doc("a", "x", "", ["g-two"])])
        #expect(ids(core, "one").isEmpty)
        #expect(ids(core, "two") == ["a"])
        #expect(q(core, "", [["g-one"]]).openTotal == 0)
    }

    @Test func aRemovedDocumentLeavesTheTagSets() {
        var core = withTags("t")
        core.upsert([doc("a", "x", "", ["g-t"])])
        core.remove(["a"])
        #expect(q(core, "", [["g-t"]]).openTotal == 0)
    }
}

struct IndexCoreTagFilterTests {
    private func tagged() -> IndexCore {
        var core = withTags("a", "b", "c")
        core.upsert([
            doc("1", "buy milk", "", ["g-a"]),
            doc("2", "buy bread", "", ["g-b"]),
            doc("3", "buy eggs", "", ["g-a", "g-b"]),
            doc("4", "sell car", "", ["g-c"]),
        ])
        return core
    }

    @Test func andsAcrossGroupsAndOrsWithinOne() {
        let core = tagged()
        #expect(idsOf(q(core, "", [["g-a"], ["g-b"]]).open) == ["3"])
        #expect(idsOf(q(core, "", [["g-a", "g-b"]]).open).sorted() == ["1", "2", "3"])
        #expect(idsOf(q(core, "", [["g-a", "g-c"], ["g-b"]]).open) == ["3"])
    }

    @Test func filtersATextQueryTheSameWay() {
        let core = tagged()
        #expect(idsOf(q(core, "buy", [["g-a"]]).open).sorted() == ["1", "3"])
        #expect(idsOf(q(core, "buy", [["g-a"], ["g-b"]]).open) == ["3"])
        #expect(q(core, "sell", [["g-a"]]).openTotal == 0)
    }

    @Test func anEmptyGroupMatchesNothing() {
        let core = tagged()
        #expect(q(core, "", [[]]).openTotal == 0)
        #expect(q(core, "buy", [[]]).openTotal == 0)
    }

    @Test func tagOnlyOpenByIdDescendingDoneByCompletionDescendingWithTotalsAndCaps() {
        var core = withTags("t")
        core.upsert([
            doc("0001", "x", "", ["g-t"]),
            doc("0003", "x", "", ["g-t"]),
            doc("0002", "x", "", ["g-t"]),
            doc("d1", "x", "", ["g-t"], done: true, completedAt: 5 * msDay),
            doc("d2", "x", "", ["g-t"], done: true, completedAt: 9 * msDay),
            doc("d3", "x", "", ["g-t"], done: true, completedAt: 7 * msDay),
            doc("none", "x"),
        ])
        let r = q(core, "", [["g-t"]], open: 2, done: 2)
        #expect(idsOf(r.open) == ["0003", "0002"])
        #expect(idsOf(r.done) == ["d2", "d3"])
        #expect(r.openTotal == 3)
        #expect(r.doneTotal == 3)
        #expect(r.open[0] == SearchHit(id: "0003", score: 0, terms: [], inTitle: false))
    }

    @Test func tagOnlyTiesInCompletionOrderFallBackToIdDescending() {
        var core = withTags("t")
        core.upsert([
            doc("a", "x", "", ["g-t"], done: true, completedAt: msDay),
            doc("c", "x", "", ["g-t"], done: true, completedAt: msDay),
            doc("b", "x", "", ["g-t"], done: true, completedAt: msDay),
        ])
        #expect(idsOf(q(core, "", [["g-t"]]).done) == ["c", "b", "a"])
    }

    @Test func tagOnlySkipsTagLinksOfDocumentsThatWereNeverIndexed() {
        var core = withTags("t")
        core.links([("ghost", "g-t")], [])
        #expect(q(core, "", [["g-t"]]).openTotal == 0)
    }

    @Test func textThatTokenizesToNothingIsEmptyATagQueryListsEveryCarrierNoTagsIsEmpty() {
        var core = withTags("gar")
        core.upsert([doc("a", "x", "", ["g-gar"]), doc("b", "y")])
        for text in ["-", " - ", "...", "\u{301}"] {
            #expect(idsOf(q(core, text, [["g-gar"]]).open) == ["a"], "\(text)")
            #expect(q(core, text).openTotal == 0, "\(text)")
        }
    }
}
