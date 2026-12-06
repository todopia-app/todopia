// Port of apps/android/model/src/main/kotlin/com/todopia/model/order/KeyForDrop.kt (web/src/lib/model/order.ts, ADR 0006)
public import TPProto
import TPCore

/// A replacement of a key that would grow beyond this many characters is a rebalance (ADR 0006).
public let maxKeyLength = 24

/// A row's id and its sort key.
public struct Keyed: Hashable, Sendable {
    public let id: String
    public let sortKey: String

    public init(_ id: String, _ sortKey: String) {
        self.id = id
        self.sortKey = sortKey
    }
}

/// What a drop writes: one key, or a rebalance of the whole sibling set.
public enum DropKeys: Hashable, Sendable {
    case key(String)
    /// The moved item's key; `changed` excludes it and every row whose key stays as it is.
    case rebalance(String, changed: [Keyed])

    /// The moved item's key.
    public var sortKey: String {
        switch self {
        case let .key(k): k
        case let .rebalance(k, _): k
        }
    }
}

/// The key for dropping `movedId` at `index` among `siblings`: the live set in order, which may contain `movedId`;
/// `index` counts the set without it. An index past the end appends; a negative index clamps to 0. A plain key between
/// the neighbours when one exists and is short enough, otherwise a rebalance of the whole set (ADR 0006): neighbours
/// that are equal or out of order (two devices appended concurrently) or a key past `maxKeyLength`. Throws when a
/// neighbour's stored key is not a valid sort key (the server never stores one).
public func keyForDrop(_ siblings: [Keyed], movedId: String, index: Int) throws -> DropKeys {
    let others = siblings.filter { $0.id != movedId }
    let at = min(max(index, 0), others.count)
    let a = at > 0 ? others[at - 1].sortKey : nil
    let b = at < others.count ? others[at].sortKey : nil
    if a == nil || b == nil || codeUnitLess(a ?? "", b ?? "") {
        let key = try SortKeys.between(a, b)
        if key.utf8.count <= maxKeyLength { return .key(key) }
    }
    let order = Array(others[..<at]) + [Keyed(movedId, "")] + Array(others[at...])
    let keys = SortKeys.even(order.count)
    var changed: [Keyed] = []
    for (i, row) in order.enumerated() where row.id != movedId && row.sortKey != keys[i] {
        changed.append(Keyed(row.id, keys[i]))
    }
    return .rebalance(keys[at], changed: changed)
}

/// The live children of one task, order kept: the sibling set of a subtask drop (a rebalance never writes a trashed row).
public func liveChildren(_ children: [PbTask]) -> [PbTask] { children.filter { !$0.hasDeletedAt } }
