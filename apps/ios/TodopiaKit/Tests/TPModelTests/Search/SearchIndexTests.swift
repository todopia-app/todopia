// Port of apps/android/model/src/test/kotlin/com/todopia/model/search/SearchIndexTest.kt (SearchIndexTest and
// SearchBudgetTest), plus the build off the main actor.
import Foundation
import Testing
import TPProto
@testable import TPModel

private func task(_ id: String, _ title: String, _ description: String = "", status: PbTaskStatus = .todo) -> PbTask {
    var t = mkTask(id, status: status)
    t.title = title
    t.descriptionMd = description
    return t
}

private func store(_ tasks: [PbTask], _ tags: [PbTag] = [], _ links: [PbTaskTag] = []) -> MapPlannerReader {
    views(tasks: tasks, tags: tags, links: links)
}

private func gone(_ t: PbTask) -> PbTask { with(t) { $0.deletedAt = tsMs(1) } }

struct SearchIndexTests {
    @Test func findsOpenTasksByTitleMarkdownDescriptionAndTagTrashedOnesNever() {
        let r = store(
            [
                task("a", "Buy groceries"),
                task("b", "Plan", "the **quarterly** budget [review](https://x.y)"),
                gone(task("c", "Buy trashed")),
                task("d", "Other"),
            ],
            [mkTag("g1", "finance")],
            [mkLink("d", "g1")]
        )
        let index = SearchIndex.build(r)
        #expect(index.size == 3)
        #expect(index.query("groc", 10) == ["a"])
        #expect(index.query("quarterly", 10) == ["b"])
        #expect(index.query("review", 10) == ["b"])
        #expect(index.query("https", 10).isEmpty) // the link target is not a term
        #expect(index.query("finance", 10) == ["d"])
        #expect(index.query("trashed", 10).isEmpty)
    }

    @Test func notesAreOpenDocumentsClosedTasksAreDoneDocumentsAfterTheOpenOnes() {
        let r = store([
            task("n", "common note", status: .note),
            task("t", "common todo"),
            with(task("d", "common done", status: .done)) { $0.completedAt = tsMs(5) },
            with(task("w", "common wont", status: .wontDo)) { $0.completedAt = tsMs(9) },
        ])
        let index = SearchIndex.build(r)
        let result = index.search("common")
        #expect(result.open.map(\.id).sorted() == ["n", "t"])
        #expect(Set(result.done.map(\.id)) == ["d", "w"])
        #expect(result.openTotal == 2)
        #expect(result.doneTotal == 2)
        #expect(index.query("common", 10).count == 4)
        #expect(index.query("common", 3).count == 3)
        #expect(Set(index.query("common", 10).suffix(2)) == ["d", "w"])
    }

    @Test func aTagTokenNarrowsToTheTasksCarryingATagWhoseNameStartsWithIt() {
        let r = store(
            [task("a", "buy milk"), task("b", "buy bread"), task("c", "sell car")],
            [mkTag("g1", "Deep work"), mkTag("g2", "home")],
            [mkLink("a", "g1"), mkLink("c", "g1"), mkLink("b", "g2")]
        )
        let index = SearchIndex.build(r)
        #expect(index.query("buy #deep", 10) == ["a"])
        #expect(index.query("#deep", 10).sorted() == ["a", "c"])
        #expect(index.query("buy #nope", 10).isEmpty) // a token no live tag starts with finds nothing
        #expect(index.query("buy", 10).sorted() == ["a", "b"])
        #expect(index.query("   ", 10).isEmpty)
        #expect(index.query("#", 10).isEmpty)
    }

    @Test func updateIndexesAChangedTaskAnewAndDropsATrashedOrRemovedOne() {
        var index = SearchIndex.build(store([task("a", "alpha"), task("b", "beta")]))
        let after = store([task("a", "gamma"), gone(task("b", "beta")), task("c", "alpha")])
        index.update(after, ["a", "b", "c", "gone"])
        #expect(index.query("beta", 10).isEmpty)
        #expect(index.query("gamma", 10) == ["a"])
        #expect(index.query("alpha", 10) == ["c"])
        #expect(index.size == 2)
    }

    @Test func updateFollowsTagRenamesTrashedTagsAndLinkChanges() {
        let tasks = [task("a", "x"), task("b", "y")]
        let first = store(tasks, [mkTag("g1", "errands")], [mkLink("a", "g1")])
        var index = SearchIndex.build(first)
        #expect(index.query("errands", 10) == ["a"])
        // a rename needs no task ids
        let renamed = store(tasks, [mkTag("g1", "chores")], [mkLink("a", "g1")])
        index.update(renamed, [String]())
        #expect(index.query("errands", 10).isEmpty)
        #expect(index.query("chores", 10) == ["a"])
        #expect(index.query("#chores", 10) == ["a"])
        // a link added to b: its task id is passed
        let links = [mkLink("a", "g1"), mkLink("b", "g1")]
        let linked = store(tasks, [mkTag("g1", "chores")], links)
        index.update(linked, ["b"])
        #expect(index.query("chores", 10).sorted() == ["a", "b"])
        // the tag is trashed: it names nothing and no #token finds it
        let trashed = store(tasks, [mkTag("g1", "chores").trashed()], links)
        index.update(trashed, [String]())
        #expect(index.query("chores", 10).isEmpty)
        #expect(index.query("#chores", 10).isEmpty)
        // and restored: matches again
        index.update(linked, [String]())
        #expect(index.query("chores", 10).sorted() == ["a", "b"])
    }

    @Test func aTasksDescriptionEntitiesAndAttachmentsNeverBecomeTerms() {
        let description = "R&amp;D ![shot.png](att:01937c1e-8b2a-7f00-9c1d-3e4f5a6b7c8d)"
        let index = SearchIndex.build(store([task("a", "Plan", description)]))
        #expect(index.query("shot", 10) == ["a"])
        #expect(index.query("amp", 10).isEmpty)
        #expect(index.query("att", 10).isEmpty)
    }

    @Test func aCopyIsAValueAnUpdateOfOneLeavesTheOtherAsItWas() {
        let index = SearchIndex.build(store([task("a", "alpha")]))
        var next = index
        next.update(store([task("a", "beta")]), ["a"])
        #expect(index.query("alpha", 10) == ["a"])
        #expect(next.query("alpha", 10).isEmpty)
        #expect(next.query("beta", 10) == ["a"])
    }
}

/// The owner the app gives the index (TPSearchUI's later round): an actor that builds and updates it off the main actor
/// and hands the value out.
private actor SearchHolder {
    private var index: SearchIndex?

    func rebuild(_ snapshot: MapPlannerReader) { index = SearchIndex.build(snapshot) }

    func current() -> SearchIndex? { index }
}

struct SearchIndexIsolationTests {
    @Test func buildsOffTheMainActorAndCrossesBackAsAValue() async throws {
        let snapshot = store([task("a", "Buy groceries"), task("b", "Call the dentist")])
        let built = await Task.detached { SearchIndex.build(snapshot) }.value
        #expect(built.query("groc", 10) == ["a"])
        let holder = SearchHolder()
        await holder.rebuild(snapshot)
        let index = try #require(await holder.current())
        #expect(index.query("dent", 10) == ["b"])
    }
}

struct SearchBudgetTests {
    // The budget of spec §14: building 10 000 tasks < 200 ms and a query < 10 ms (a release build on a phone). The test
    // runs beside the rest of the suite in a debug build, so it keeps the best of a few runs and allows an order of
    // magnitude more; it prints what it measured.
    private static let words: [String] = (0..<2000).map { "w" + String($0 * 7919, radix: 36) }

    private static func tasks(_ n: Int) -> [PbTask] {
        (0..<n).map { i in
            func w(_ k: Int) -> String { words[(i * 31 + k * 97) % words.count] }
            let title = (1...4).map(w).joined(separator: " ")
            let description = (5...12).map(w).joined(separator: " ")
            return task("t\(i)", title, description, status: i % 5 == 0 ? .done : .todo)
        }
    }

    private static func ms(_ d: Duration) -> Double {
        Double(d.components.seconds) * 1000 + Double(d.components.attoseconds) / 1e15
    }

    @Test func builds10000TasksAndQueriesThemWithinTheBudget() {
        let r = store(Self.tasks(10_000))
        _ = SearchIndex.build(store(Self.tasks(1000))) // warm the caches as the app's first build would not
        let clock = ContinuousClock()
        var index: SearchIndex?
        var build = Duration.seconds(3600)
        for _ in 0..<3 { build = min(build, clock.measure { index = SearchIndex.build(r) }) }
        guard let index else { return }
        print(String(format: "search budget: build 10 000 tasks %.1f ms (best of 3)", Self.ms(build)))
        #expect(index.size == 10_000)

        let words = Self.words
        let queries = ["w1", words[5], "\(words[1]) \(words[2])", String(words[7].dropLast()) + "x", "zzzzzz"]
        for q in queries { _ = index.search(q) } // warm
        var worst = 0.0
        for q in queries {
            var best = Duration.seconds(3600)
            for _ in 0..<7 { best = min(best, clock.measure { _ = index.search(q) }) }
            print(String(format: "search budget: query '%@' %.2f ms (best of 7)", q, Self.ms(best)))
            worst = max(worst, Self.ms(best))
        }
        #expect(build < .seconds(2), "build took \(build)")
        #expect(worst < 100, "a query took \(worst) ms")
    }
}
