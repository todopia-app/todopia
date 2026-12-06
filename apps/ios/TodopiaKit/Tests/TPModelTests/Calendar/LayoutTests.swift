// Port of apps/android/model/src/test/kotlin/com/todopia/model/calendar/LayoutTest.kt
// web/src/lib/model/calendar.test.ts (keepUnchanged, layoutDay, layoutHeader, headerOrder, header keys).
import Testing
@testable import TPModel

private func g(_ id: String, _ startMin: Int, _ endMin: Int) -> GridCard {
    GridCard(id: id, task: id, day: 0, startMin: startMin, endMin: endMin)
}

private func hbar(_ id: String, _ from: String, _ to: String? = nil) -> HeaderItem {
    HeaderItem(id: id, task: id, from: day(from), to: day(to ?? from))
}

private func hk(_ id: String, _ key: String, _ from: String, _ to: String? = nil) -> HeaderItem {
    with(hbar(id, from, to)) { $0.key = key }
}

struct KeepUnchangedTests {
    @Test func isThePreviousListItselfWhenNothingChanged() {
        let prev = [g("a", 60, 120), g("b", 90, 150)]
        #expect(sameStorage(prev, keepUnchanged(prev, [g("a", 60, 120), g("b", 90, 150)])))
        let none: [GridCard] = []
        #expect(keepUnchanged(none, []).isEmpty)
    }

    @Test func takesTheChangedItems() {
        let prev = [g("a", 60, 120), g("b", 90, 150), g("c", 200, 260)]
        let next = keepUnchanged(prev, [g("a", 60, 120), g("b", 270, 330), g("c", 200, 260)])
        #expect(!sameStorage(prev, next))
        #expect(next == [g("a", 60, 120), g("b", 270, 330), g("c", 200, 260)])
        // A done flag is a change too.
        let flagged = keepUnchanged(prev, [with(g("a", 60, 120)) { $0.done = true }, prev[1], prev[2]])
        #expect(flagged[0] == with(g("a", 60, 120)) { $0.done = true })
    }

    @Test func followsTheNewOrderAdditionsAndRemovals() {
        let prev = [g("a", 60, 120), g("b", 90, 150)]
        let reordered = keepUnchanged(prev, [g("b", 90, 150), g("a", 60, 120)])
        #expect(!sameStorage(prev, reordered))
        #expect(reordered == [prev[1], prev[0]])
        #expect(keepUnchanged(prev, [g("a", 60, 120)]) == [g("a", 60, 120)])
        let added = keepUnchanged(prev, [g("a", 60, 120), g("b", 90, 150), g("c", 0, 30)])
        #expect(added.count == 3)
        #expect(added[1] == prev[1])
        #expect(keepUnchanged([], [g("a", 60, 120)]) == [g("a", 60, 120)])
    }

    @Test func comparesHeaderItemsByEveryFieldAnOptionalStartIncluded() {
        let bar = HeaderItem(id: "h", task: "h", from: 10, to: 12)
        let timedBar = with(bar) { $0.startMin = 600 }
        let prev = [bar]
        #expect(sameStorage(prev, keepUnchanged(prev, [bar])))
        #expect(keepUnchanged(prev, [timedBar])[0] == timedBar)
    }
}

struct LayoutDayTests {
    @Test func putsTwoOverlappingItemsInColumns0And1Of2() {
        let lay = layoutDay([g("a", 60, 120), g("b", 90, 150)])
        #expect(lay["a"] == ColumnPlacement(column: 0, columns: 2))
        #expect(lay["b"] == ColumnPlacement(column: 1, columns: 2))
    }

    @Test func givesSeparateClustersTheirOwnWidths() {
        let lay = layoutDay([g("a", 0, 60), g("b", 60, 120), g("c", 120, 180), g("d", 130, 170)])
        #expect(lay["a"] == ColumnPlacement(column: 0, columns: 1))
        #expect(lay["b"] == ColumnPlacement(column: 0, columns: 1))
        #expect(lay["c"] == ColumnPlacement(column: 0, columns: 2))
        #expect(lay["d"] == ColumnPlacement(column: 1, columns: 2))
    }

    @Test func aChainABCWithAAndCApartReusesColumn0AndAllThreeShare2Columns() {
        let lay = layoutDay([g("a", 0, 60), g("b", 30, 90), g("c", 60, 120)])
        #expect(lay["a"] == ColumnPlacement(column: 0, columns: 2))
        #expect(lay["b"] == ColumnPlacement(column: 1, columns: 2))
        #expect(lay["c"] == ColumnPlacement(column: 0, columns: 2))
    }

    @Test func packsA5MinuteTaskAs15Minutes() {
        let lay = layoutDay([g("short", 60, 65), g("next", 70, 100)])
        #expect(lay["short"] == ColumnPlacement(column: 0, columns: 2))
        #expect(lay["next"] == ColumnPlacement(column: 1, columns: 2))
        // 15 minutes later they no longer share.
        let apart = layoutDay([g("short", 60, 65), g("next", 75, 100)])
        #expect(apart["next"] == ColumnPlacement(column: 0, columns: 1))
    }

    @Test func ordersByStartThenLongerFirstThenIdWhateverTheInputOrder() {
        let lay = layoutDay([g("c", 60, 90), g("b", 60, 120), g("a", 60, 90)])
        #expect(lay["b"]?.column == 0) // longest first
        #expect(lay["a"]?.column == 1) // then id
        #expect(lay["c"]?.column == 2)
        #expect(lay["a"]?.columns == 3)
    }

    @Test func isEmptyForNoItems() {
        #expect(layoutDay([]).isEmpty)
    }
}

private let range = DayRange(day("2026-11-16"), day("2026-11-22"))

private func lanes(_ r: HeaderLayout) -> [String: Int] { Dictionary(r.lanes.map { ($0.id, $0.lane) }, uniquingKeysWith: { a, _ in a }) }

struct LayoutHeaderTests {
    @Test func packsGreedilyByStartThenLongerThenIdWithColumnAndSpan() {
        let r = layoutHeader(range, [
            hbar("c", "2026-11-17"),
            hbar("b", "2026-11-16", "2026-11-17"),
            hbar("a", "2026-11-16", "2026-11-19"),
            hbar("d", "2026-11-18"),
        ])
        let byId = Dictionary(r.lanes.map { ($0.id, $0) }, uniquingKeysWith: { a, _ in a })
        #expect(byId["a"] == Lane("a", lane: 0, startCol: 0, span: 4))
        #expect(byId["b"] == Lane("b", lane: 1, startCol: 0, span: 2))
        #expect(byId["c"] == Lane("c", lane: 2, startCol: 1, span: 1))
        #expect(byId["d"] == Lane("d", lane: 1, startCol: 2, span: 1))
        #expect(r.laneCount == 3)
    }

    @Test func clipsABarToTheRange() {
        let r = layoutHeader(range, [hbar("wide", "2026-11-10", "2026-11-30"), hbar("out", "2026-11-01", "2026-11-05")])
        #expect(r.lanes == [Lane("wide", lane: 0, startCol: 0, span: 7)])
    }

    @Test func withPrevABarThatIsStillThereKeepsItsLaneWhileANewEarlierBarIsAdded() {
        let first = layoutHeader(range, [hbar("a", "2026-11-17", "2026-11-18"), hbar("b", "2026-11-17")])
        let prev = lanes(first)
        #expect([prev["a"], prev["b"]] == [0, 1])
        let next = layoutHeader(
            range,
            [hbar("new", "2026-11-16", "2026-11-19"), hbar("a", "2026-11-17", "2026-11-18"), hbar("b", "2026-11-17")],
            prev: prev
        )
        let byId = lanes(next)
        #expect(byId["a"] == 0)
        #expect(byId["b"] == 1)
        #expect(byId["new"] == 2)
        // without prev the new, earlier bar takes lane 0 and pushes the others down
        let repacked = layoutHeader(
            range,
            [hbar("new", "2026-11-16", "2026-11-19"), hbar("a", "2026-11-17", "2026-11-18"), hbar("b", "2026-11-17")]
        )
        #expect(repacked.lanes.first { $0.id == "a" }?.lane == 1)
    }

    @Test func aKeptLaneThatIsTakenFallsBackToTheLowestFreeOne() {
        let r = layoutHeader(range, [hbar("a", "2026-11-16", "2026-11-18"), hbar("b", "2026-11-17")], prev: ["a": 0, "b": 0])
        #expect(r.lanes.first { $0.id == "a" }?.lane == 0)
        #expect(r.lanes.first { $0.id == "b" }?.lane == 1)
    }

    @Test func aNegativeKeptLaneTakesTheLowestFreeOne() {
        let r = layoutHeader(range, [hbar("a", "2026-11-16")], prev: ["a": -1])
        #expect(r.lanes == [Lane("a", lane: 0, startCol: 0, span: 1)])
    }

    @Test func placesEveryBarHoweverManyLanesTheyNeed() {
        let items = [
            hbar("a", "2026-11-16", "2026-11-18"),
            hbar("b", "2026-11-16", "2026-11-17"),
            hbar("c", "2026-11-16"),
            hbar("d", "2026-11-17"),
        ]
        let r = layoutHeader(range, items)
        #expect(r.laneCount == 3)
        #expect(r.lanes.map { "\($0.id)\($0.lane)" } == ["a0", "b1", "c2", "d2"])
    }

    @Test func reportsNoLanesForNoItems() {
        #expect(layoutHeader(range, []) == HeaderLayout(lanes: [], laneCount: 0))
    }
}

// Header order (spec 2026-11-18 §5.2, ADR 0021): start day, then keyed by key, then unkeyed longer first, then id.
struct HeaderItemOrderTests {
    private func order(_ xs: HeaderItem...) -> [String] { xs.sorted(by: headerOrder).map(\.id) }

    @Test func anEarlierStartStaysAboveAKeyedLaterOne() {
        #expect(order(hk("late", "a1", "2026-11-17"), hbar("early", "2026-11-16")) == ["early", "late"])
    }

    @Test func keyedBeforeUnkeyedWithinAStartDay() {
        #expect(order(hbar("plain", "2026-11-16", "2026-11-20"), hk("keyed", "z9", "2026-11-16")) == ["keyed", "plain"])
    }

    @Test func keyedByKey() {
        #expect(
            order(hk("b", "a5", "2026-11-16"), hk("a", "a7", "2026-11-16"), hk("c", "a1", "2026-11-16", "2026-11-18"))
                == ["c", "b", "a"]
        )
    }

    @Test func unkeyedLongerFirstThenId() {
        #expect(
            order(hbar("b", "2026-11-16"), hbar("a", "2026-11-16"), hbar("long", "2026-11-16", "2026-11-17"))
                == ["long", "a", "b"]
        )
    }
}

struct LayoutHeaderKeysTests {
    @Test func aShortKeyedBarAboveALongOneInItsGroupPushesTheLongOneDownOverItsSpan() {
        let r = layoutHeader(
            range,
            [hbar("long", "2026-11-16", "2026-11-18"), hk("short", "a1", "2026-11-16"), hbar("next", "2026-11-17")]
        )
        let lane = lanes(r)
        #expect([lane["short"], lane["long"], lane["next"]] == [0, 1, 0])
    }

    @Test func anEarlierGroupStaysOnTopWhateverTheKeys() {
        let r = layoutHeader(range, [hk("tue", "a1", "2026-11-17"), hbar("mon", "2026-11-16", "2026-11-17")])
        let lane = lanes(r)
        #expect([lane["mon"], lane["tue"]] == [0, 1])
    }

    @Test func withPrevAKeyChangeKeepsTheLanesDuringAScrollAFreshPackShowsTheNewOrder() {
        let first = layoutHeader(range, [hk("a", "a1", "2026-11-16"), hk("b", "a2", "2026-11-16")])
        let prev = lanes(first)
        let swapped = [hk("a", "a3", "2026-11-16"), hk("b", "a2", "2026-11-16")]
        #expect(layoutHeader(range, swapped, prev: prev).lanes.map { "\($0.id)\($0.lane)" } == ["b1", "a0"])
        #expect(layoutHeader(range, swapped).lanes.map { "\($0.id)\($0.lane)" } == ["b0", "a1"])
    }
}

struct DayProgressTests {
    private func card(_ id: String, _ d: Int, done: Bool = false, wontDo: Bool = false) -> GridCard {
        GridCard(id: id, task: id, day: d, startMin: 0, endMin: 60, done: done, wontDo: wontDo)
    }

    private func bar(_ id: String, _ from: Int, _ to: Int, done: Bool = false, wontDo: Bool = false) -> HeaderItem {
        HeaderItem(id: id, task: id, from: from, to: to, done: done, wontDo: wontDo)
    }

    @Test func countsTheDaysCardsAndTheBarsCoveringItAWontDoTaskInNeitherNumber() {
        let grid = [card("a", 5, done: true), card("b", 5), card("w", 5, wontDo: true), card("o", 6)]
        let header = [bar("x", 4, 6, done: true), bar("wx", 5, 5, wontDo: true)]
        #expect(dayProgress(5, grid: grid, header: header) == DayProgress(done: 2, total: 3))
        #expect(dayProgress(6, grid: grid, header: header) == DayProgress(done: 1, total: 2))
        #expect(dayProgress(9, grid: grid, header: header) == DayProgress(done: 0, total: 0))
        let all = dayProgresses(DayRange(4, 7), grid: grid, header: header)
        #expect(all == [
            DayProgress(done: 1, total: 1), DayProgress(done: 2, total: 3), DayProgress(done: 1, total: 2),
            DayProgress(done: 0, total: 0),
        ])
    }

    @Test func aDayOfOnlyWontDoTasksHasNoRingADayWhoseEveryTaskIsDoneIsClosed() {
        let only = dayProgress(1, grid: [card("w", 1, wontDo: true)], header: [])
        #expect(!only.present)
        let closed = dayProgress(1, grid: [card("a", 1, done: true), card("w", 1, wontDo: true)], header: [])
        #expect(closed.closed)
    }

    @Test func quietWhenNothingIsDoneAndWithTodayOnlyOnAnotherDayUntilItIsClosed() {
        let half = DayProgress(done: 1, total: 2)
        #expect(!half.quiet(isToday: false, todayOnly: false))
        #expect(half.quiet(isToday: false, todayOnly: true))
        #expect(!half.quiet(isToday: true, todayOnly: true))
        #expect(!DayProgress(done: 2, total: 2).quiet(isToday: false, todayOnly: true))
        #expect(DayProgress(done: 0, total: 2).quiet(isToday: true, todayOnly: false))
    }
}
