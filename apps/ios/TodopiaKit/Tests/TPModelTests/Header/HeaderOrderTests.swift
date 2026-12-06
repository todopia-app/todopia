// Port of apps/android/model/src/test/kotlin/com/todopia/model/header/HeaderOrderTest.kt
// The headerDropKeys and setHeaderKey cases of web/src/lib/model/header-order.test.ts (startGroup, barDay and
// headerPlacer read the calendar and are the calendar model's and the commands').
import Testing
import TPProto
@testable import TPModel

private func bar(_ id: String, _ key: String? = nil) -> HeaderBar { HeaderBar(id, key) }

/// The writes as a map (Kotlin's `Map` view of the ordered result).
private func asMap(_ w: [Keyed]) -> [String: String] { Dictionary(w.map { ($0.id, $0.sortKey) }, uniquingKeysWith: { _, b in b }) }

/// The group's order once `writes` are applied (plus `extra`, a bar that is not in the group yet): keyed bars by key,
/// then unkeyed by id.
private func orderAfter(_ group: [HeaderBar], _ writes: [Keyed], _ extra: String? = nil) -> [String] {
    let w = asMap(writes)
    let all = extra.map { group + [bar($0)] } ?? group
    let bars = all.map { b in w[b.task].map { HeaderBar(b.task, $0) } ?? b }
    let keyed = bars.filter { $0.key != nil }.sorted { ($0.key ?? "") < ($1.key ?? "") }
    let unkeyed = bars.filter { $0.key == nil }.sorted { $0.task < $1.task }
    return (keyed + unkeyed).map(\.task)
}

struct HeaderDropKeysTests {
    @Test func keyedGroupOneWriteTheMovedBars() throws {
        let g = [bar("A", "a1"), bar("B", "a2"), bar("C", "a3")]
        let w = try #require(try headerDropKeys(g, moved: "C", after: "A"))
        #expect(w.map(\.id) == ["C"])
        #expect(orderAfter(g, w) == ["A", "C", "B"])
    }

    @Test func toTheTopWithAfterNil() throws {
        let g = [bar("A", "a1"), bar("B", "a2"), bar("C", "a3")]
        let w = try #require(try headerDropKeys(g, moved: "C", after: nil))
        #expect(w.map(\.id) == ["C"])
        #expect(orderAfter(g, w) == ["C", "A", "B"])
    }

    @Test func materializesTheUnkeyedBarsAboveTheDropAndOnlyThose() throws {
        let g = [bar("A"), bar("B"), bar("C")]
        let w = try #require(try headerDropKeys(g, moved: "C", after: "A"))
        #expect(w.map(\.id).sorted() == ["A", "C"])
        #expect(orderAfter(g, w) == ["A", "C", "B"])
    }

    @Test func toTheTopOfAnUnkeyedGroupOneWrite() throws {
        let g = [bar("A"), bar("B"), bar("C")]
        let w = try #require(try headerDropKeys(g, moved: "C", after: nil))
        #expect(w.map(\.id) == ["C"])
        #expect(orderAfter(g, w) == ["C", "A", "B"])
    }

    @Test func anUnmovedSeriesBarBelowTheDropStaysUnkeyed() throws {
        let g = [bar("A"), bar("B"), bar("s")]
        let w = try #require(try headerDropKeys(g, moved: "B", after: nil))
        #expect(asMap(w)["s"] == nil)
        #expect(orderAfter(g, w) == ["B", "A", "s"])
    }

    @Test func mixedGroupKeepsExistingKeys() throws {
        let g = [bar("A", "a5"), bar("B"), bar("C")]
        let w = asMap(try #require(try headerDropKeys(g, moved: "A", after: "C")))
        #expect(w.keys.sorted() == ["A", "B", "C"])
        let b = try #require(w["B"])
        let c = try #require(w["C"])
        #expect(b > "a5" && c > b)
        #expect(orderAfter(g, try #require(try headerDropKeys(g, moved: "A", after: "C"))) == ["B", "C", "A"])
    }

    @Test func aKeyedBarThatStaysKeyedIsNotRewrittenInAMixedGroup() throws {
        let g = [bar("A", "a5"), bar("B"), bar("C")]
        let w = try #require(try headerDropKeys(g, moved: "C", after: "A"))
        #expect(asMap(w)["A"] == nil)
        #expect(orderAfter(g, w) == ["A", "C", "B"])
    }

    @Test func rebalanceStaysInsideTheGroup() throws {
        let g = [bar("A", "a1"), bar("B", "a1"), bar("C", "a2")]
        let w = try #require(try headerDropKeys(g, moved: "C", after: "A"))
        for k in w { #expect(["A", "B", "C"].contains(k.id)) }
        #expect(orderAfter(g, w) == ["A", "C", "B"])
    }

    @Test func noOpTheBarAlreadyFollowsAfter() throws {
        #expect(try headerDropKeys([bar("A", "a1"), bar("B", "a2")], moved: "B", after: "A") == nil)
        #expect(try headerDropKeys([bar("A", "a1"), bar("B", "a2")], moved: "A", after: nil) == nil)
        #expect(try headerDropKeys([bar("A"), bar("B"), bar("C")], moved: "B", after: "A") == nil)
    }

    @Test func aBarNotInTheGroupYetGetsAKeyAfterAfter() throws {
        let g = [bar("A", "a1"), bar("B")]
        let w = try #require(try headerDropKeys(g, moved: "new", after: "A"))
        #expect(w.map(\.id).sorted() == ["new"])
        #expect(orderAfter(g, w, "new") == ["A", "new", "B"])
    }

    @Test func anAfterThatIsGoneAppends() throws {
        let g = [bar("A", "a1"), bar("B", "a2")]
        let w = try #require(try headerDropKeys(g, moved: "A", after: "gone"))
        #expect(orderAfter(g, w) == ["B", "A"])
    }

    @Test func writesByTaskIdForAVirtualOccurrencesBar() throws {
        let g = [bar("A", "a1"), bar("s", "a2")]
        let w = try #require(try headerDropKeys(g, moved: "s", after: nil))
        #expect(w.map(\.id) == ["s"])
        #expect(try #require(asMap(w)["s"]) < "a1")
    }
}

struct SetHeaderKeyTests {
    @Test func isOneUpdateOfHeaderSortKey() {
        let m = setHeaderKey(tk("t"), "a5")
        #expect(m.entity == .task)
        #expect(m.op == .update)
        #expect(m.id == "t")
        #expect(m.paths == ["header_sort_key"])
        #expect(m.task.headerSortKey == "a5")
    }

    @Test func withHeaderKeyAddsTheKeyToAScheduleUpdate() throws {
        let base = tk("t")
        let sched = try #require(setSchedule(base, .days("2026-11-16", "2026-11-16")))
        let m = sched.withHeaderKey("a7")
        #expect(m.paths == sched.paths + ["header_sort_key"])
        #expect(base.applying(m).headerSortKey == "a7")
        #expect(base.applying(m).startDate == "2026-11-16")
    }
}
