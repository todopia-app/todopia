// Port of apps/android/model/src/main/kotlin/com/todopia/model/header/HeaderOrder.kt
// web/src/lib/model/header-order.ts `headerDropKeys` and `setHeaderKey` (ADR 0021): the order among the calendar header
// bars that start on one day is a fractional `Task.header_sort_key`; a reorder happens inside one start group and writes
// keys. The start group itself (the bars of a day, in `headerOrder`) is the calendar model's: this file takes it as
// `HeaderBar`s.
public import TPProto
import TPCore

/// One bar of a start group: the task that holds it and its key (nil = never ordered by the user).
public struct HeaderBar: Hashable, Sendable {
    public let task: String
    public let key: String?

    public init(_ task: String, _ key: String?) {
        self.task = task
        self.key = key
    }
}

/// The header keys a drop writes, in order (task id and key; Kotlin's insertion-ordered map): `moved` (a task id, in the
/// group or not yet: a copy to be created) stands directly below the bar of task `after` (nil: the top; an `after` not
/// in the group: the bottom). The group's unkeyed bars ABOVE the drop get keys after the last keyed one, in their order,
/// so the group reads exactly as dropped (the materialisation of ADR 0021); unkeyed bars below it stay unkeyed (they
/// already sort after every keyed bar), so a series bar there keeps its other days as they were. Keyed bars keep theirs
/// unless `keyForDrop` rebalances the group (ADR 0006). Nil when the bar is already there. Throws on a stored key that
/// is not a valid sort key.
public func headerDropKeys(_ group: [HeaderBar], moved: String, after: String?) throws -> [Keyed]? {
    var last: String?
    var unkeyed: [String: String] = [:]
    var keyed: [Keyed] = []
    keyed.reserveCapacity(group.count)
    for bar in group {
        let key: String
        if let k = bar.key {
            key = k
        } else {
            key = try SortKeys.between(last, nil)
            unkeyed[bar.task] = key
        }
        last = key
        keyed.append(Keyed(bar.task, key))
    }
    let others = keyed.filter { $0.id != moved }
    let index: Int
    if let after {
        index = others.firstIndex { $0.id == after }.map { $0 + 1 } ?? others.count
    } else {
        index = 0
    }
    // Among the others, the moved bar stands at its own index in the group: there already.
    if keyed.firstIndex(where: { $0.id == moved }) == index { return nil }
    let drop = try keyForDrop(keyed, movedId: moved, index: index)
    var out: [Keyed] = []
    func put(_ id: String, _ key: String) {
        if let i = out.firstIndex(where: { $0.id == id }) { out[i] = Keyed(id, key) } else { out.append(Keyed(id, key)) }
    }
    for k in others.prefix(index) { if let u = unkeyed[k.id] { put(k.id, u) } }
    if case let .rebalance(_, changed) = drop { for c in changed { put(c.id, c.sortKey) } }
    put(moved, drop.sortKey)
    return out
}

/// One UPDATE of a task's header key.
public func setHeaderKey(_ t: PbTask, _ key: String) -> PbMutation {
    updateTask(t) { p in p.set("header_sort_key") { $0.headerSortKey = key } }
}

extension PbMutation {
    /// A schedule UPDATE that also writes the moved task's header key (one mutation per task in a step).
    public func withHeaderKey(_ key: String) -> PbMutation {
        guard case var .task(row)? = patch else { preconditionFailure("not a task mutation") }
        precondition(hasMask, "an UPDATE without a mask")
        var m = self
        row.headerSortKey = key
        m.task = row
        m.mask.paths.append("header_sort_key")
        return m
    }
}
