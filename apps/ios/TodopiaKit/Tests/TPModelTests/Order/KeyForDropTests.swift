// Port of apps/android/model/src/test/kotlin/com/todopia/model/order/KeyForDropTest.kt (web/src/lib/model/order.test.ts)
import Testing
import TPCore
import TPProto
@testable import TPModel

struct KeyForDropTests {
    private func row(_ id: String, _ key: String) -> Keyed { Keyed(id, key) }

    /// The order after a drop: apply the result to the siblings and sort.
    private func applyDrop(_ siblings: [Keyed], _ movedId: String, _ drop: DropKeys) -> [String] {
        var keys = Dictionary(siblings.map { ($0.id, $0.sortKey) }, uniquingKeysWith: { _, b in b })
        keys[movedId] = drop.sortKey
        if case let .rebalance(_, changed) = drop { for c in changed { keys[c.id] = c.sortKey } }
        return keys.sorted { SortKeys.less($0.value, $0.key, $1.value, $1.key) }.map(\.key)
    }

    private func isKey(_ d: DropKeys) -> Bool {
        if case .key = d { return true }
        return false
    }

    @Test func insertsBetweenTwoNeighboursWithAPlainKey() throws {
        let d = try keyForDrop([row("x", "a"), row("y", "b")], movedId: "m", index: 1)
        #expect(isKey(d))
        #expect(d.sortKey > "a" && d.sortKey < "b" && SortKeys.isValid(d.sortKey))
    }

    @Test func ignoresTheMovedItemsOwnKeyWhenItIsInTheSet() throws {
        let s = [row("x", "a"), row("m", "b"), row("y", "c")]
        // Without m the set is [x, y]; index 1 sits between "a" and "c".
        let d = try keyForDrop(s, movedId: "m", index: 1)
        #expect(isKey(d))
        #expect(d.sortKey > "a" && d.sortKey < "c")
        #expect(applyDrop(s, "m", d) == ["x", "m", "y"])
        // Moving to the end uses the last other row as the lower neighbour.
        let end = try keyForDrop(s, movedId: "x", index: 2)
        #expect(isKey(end))
        #expect(end.sortKey > "c")
    }

    @Test func worksAtIndexZeroAndAtTheEnd() throws {
        let s = [row("x", "a"), row("y", "b")]
        let first = try keyForDrop(s, movedId: "m", index: 0)
        #expect(isKey(first))
        #expect(first.sortKey < "a")
        let last = try keyForDrop(s, movedId: "m", index: 2)
        #expect(isKey(last))
        #expect(last.sortKey > "b")
        #expect(try keyForDrop(s, movedId: "m", index: Int.max) == last) // past the end appends
        #expect(try keyForDrop(s, movedId: "m", index: -3) == first) // negative clamps to the start
        let only = try keyForDrop([], movedId: "m", index: 0)
        #expect(isKey(only))
        #expect(SortKeys.isValid(only.sortKey))
    }

    @Test func keepsAKeyOfExactly24Characters() throws {
        // Neighbours whose midpoint is exactly maxKeyLength long: the longest key that is still kept.
        let a = "a" + String(repeating: "1", count: 22)
        let b = "a" + String(repeating: "1", count: 21) + "2"
        let d = try keyForDrop([row("x", a), row("y", b)], movedId: "m", index: 1)
        #expect(isKey(d))
        #expect(d.sortKey.count == maxKeyLength)
    }

    @Test func rebalancesWhenTheNewKeyWouldBe25Characters() throws {
        let a = "a" + String(repeating: "1", count: 23) // 24 chars
        let b = "a" + String(repeating: "1", count: 22) + "2" // 24 chars, adjacent: the key between is 25 long
        let s = [row("x", a), row("y", b), row("z", "b")]
        let d = try keyForDrop(s, movedId: "m", index: 1)
        guard case let .rebalance(key, changed) = d else {
            Issue.record("not a rebalance: \(d)")
            return
        }
        #expect(applyDrop(s, "m", d) == ["x", "m", "y", "z"])
        #expect(SortKeys.isValid(key))
        for c in changed { #expect(c.sortKey.count <= maxKeyLength) }
    }

    @Test func rebalancesEqualNeighbours() throws {
        let s = [row("x", "V"), row("y", "V")]
        let d = try keyForDrop(s, movedId: "m", index: 1)
        #expect(!isKey(d))
        #expect(applyDrop(s, "m", d) == ["x", "m", "y"])
    }

    @Test func rebalancesInvertedNeighbours() throws {
        let s = [row("x", "b"), row("y", "a")]
        let d = try keyForDrop(s, movedId: "m", index: 1)
        #expect(!isKey(d))
        #expect(applyDrop(s, "m", d) == ["x", "m", "y"])
    }

    @Test func rebalancesAtTheEndsToo() throws {
        let longTail = "z" + String(repeating: "z", count: 23) + "1" // after() grows it past 24
        let s = [row("x", "a"), row("y", longTail)]
        let d = try keyForDrop(s, movedId: "m", index: 2)
        #expect(!isKey(d))
        #expect(applyDrop(s, "m", d) == ["x", "y", "m"])
    }

    @Test func reportsOnlyRowsWhoseKeyChangesNeverTheMovedItem() throws {
        // Inverted neighbours y/z at index 2; x already holds its even key ("C" for four rows).
        let s = [row("x", "C"), row("y", "b"), row("z", "a")]
        let d = try keyForDrop(s, movedId: "m", index: 2)
        guard case let .rebalance(_, changed) = d else {
            Issue.record("not a rebalance: \(d)")
            return
        }
        #expect(changed.map(\.id).sorted() == ["y", "z"])
        #expect(applyDrop(s, "m", d) == ["x", "y", "m", "z"])
    }

    @Test func isDeterministic() throws {
        let s = [row("x", "V"), row("y", "V")]
        #expect(try keyForDrop(s, movedId: "m", index: 1) == (try keyForDrop(s, movedId: "m", index: 1)))
    }

    @Test func throwsOnAStoredKeyThatIsNotASortKey() {
        #expect(throws: SortKeyError.self) { try keyForDrop([row("x", "a0")], movedId: "m", index: 1) }
    }

    @Test func liveChildrenKeepTheLiveChildrenOfOneTaskInOrder() {
        var a = PbTask()
        a.id = "a"
        var b = PbTask()
        b.id = "b"
        b.deletedAt = ts(instant(ms: 1))
        var c = PbTask()
        c.id = "c"
        #expect(liveChildren([a, b, c]).map(\.id) == ["a", "c"])
    }
}
