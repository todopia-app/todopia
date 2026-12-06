// Port of apps/android/model/src/main/kotlin/com/todopia/model/calendar/Items.kt
// web/src/lib/model/calendar.ts (GridItem, HeaderItem, itemKey, parseItemKey, mergeHeader, headerOrder, keepUnchanged).
public import TPCore

/// What the calendar draws for a task or one of its occurrences (Kotlin's sealed `CalendarItem`).
public protocol CalendarItem: Hashable, Sendable, Identifiable where ID == String {
    /// The item key (`itemKey`): the task id, or `<task id>/<YYYY-MM-DD>` for a virtual occurrence.
    var id: String { get }

    /// The task (the series for an occurrence).
    var task: String { get }

    /// A due-mode series' item (the current occurrence and virtual ones): the occurrence's date on its wall clock.
    var occ: String? { get }

    /// A virtual occurrence (drawn faded).
    var virtual: Bool { get }

    /// Done (a won't-do task is not).
    var done: Bool { get }

    /// Won't do (closed without being done); `done` is false then.
    var wontDo: Bool { get }
}

/// A timed card of one `day` (epoch day of the shown zone); `startMin` and `endMin` are minutes of that day's wall
/// clock, `endMin` 1440 for a task that ends at local midnight. Kotlin's (and the web's) `GridItem`: SwiftUI has a
/// `GridItem` of its own.
public struct GridCard: CalendarItem {
    public var id: String
    public var task: String
    public var occ: String?
    public var virtual: Bool
    public var day: EpochDay
    public var startMin: Int
    public var endMin: Int
    public var done: Bool
    public var wontDo: Bool

    public init(
        id: String,
        task: String,
        occ: String? = nil,
        virtual: Bool = false,
        day: EpochDay,
        startMin: Int,
        endMin: Int,
        done: Bool = false,
        wontDo: Bool = false
    ) {
        self.id = id
        self.task = task
        self.occ = occ
        self.virtual = virtual
        self.day = day
        self.startMin = startMin
        self.endMin = endMin
        self.done = done
        self.wontDo = wontDo
    }
}

/// A header bar: `from` and `to` are epoch days, inclusive and not clipped; `startMin` only for a timed bar; `key` the
/// task's (a virtual occurrence's series') `header_sort_key`, nil when empty (ADR 0021).
public struct HeaderItem: CalendarItem {
    public var id: String
    public var task: String
    public var occ: String?
    public var virtual: Bool
    public var from: EpochDay
    public var to: EpochDay
    public var startMin: Int?
    public var key: String?
    public var done: Bool
    public var wontDo: Bool

    public init(
        id: String,
        task: String,
        occ: String? = nil,
        virtual: Bool = false,
        from: EpochDay,
        to: EpochDay,
        startMin: Int? = nil,
        key: String? = nil,
        done: Bool = false,
        wontDo: Bool = false
    ) {
        self.id = id
        self.task = task
        self.occ = occ
        self.virtual = virtual
        self.from = from
        self.to = to
        self.startMin = startMin
        self.key = key
        self.done = done
        self.wontDo = wontDo
    }
}

/// A task and, for a virtual occurrence, its date: what an item key names.
public struct ItemKey: Hashable, Sendable {
    public let task: String
    public let occ: String?

    public init(task: String, occ: String?) {
        self.task = task
        self.occ = occ
    }
}

/// The key of an item: only a `virtual` item gets the occurrence date suffix (ADR 0017).
public func itemKey(_ task: String, _ occ: String? = nil, virtual: Bool = false) -> String {
    if virtual, let occ { return "\(task)/\(occ)" }
    return task
}

/// `itemKey`'s inverse (task ids hold no `/`).
public func parseItemKey(_ key: String) -> ItemKey {
    guard let at = key.utf8.firstIndex(of: UInt8(ascii: "/")) else { return ItemKey(task: key, occ: nil) }
    return ItemKey(task: String(key[..<at]), occ: String(key[key.index(after: at)...]))
}

/// The order of header bars (spec 2026-11-18 §5.2, ADR 0021): start day; within a start day the bars with a header key
/// by key (byte order, as `sort_key`), then the bars without one, longer first, then id. An `areInIncreasingOrder`
/// predicate (Kotlin's `Comparator`).
public func headerOrder(_ a: HeaderItem, _ b: HeaderItem) -> Bool {
    if a.from != b.from { return a.from < b.from }
    let ka = a.key
    let kb = b.key
    if ka != nil || kb != nil {
        guard let ka else { return false }
        guard let kb else { return true }
        if ka != kb { return codeUnitLess(ka, kb) }
    }
    let la = a.to - a.from
    let lb = b.to - b.from
    if la != lb { return la > lb }
    return codeUnitLess(a.id, b.id)
}

/// The header of a window: per-day header lists merged into one list, each id once (the first wins; a bar's span is
/// whole, so every day gives the same item; two occurrences of one series are two ids), sorted by `headerOrder`.
public func mergeHeader<S: Sequence>(_ perDay: S) -> [HeaderItem] where S.Element == [HeaderItem] {
    var seen = Set<String>()
    var out: [HeaderItem] = []
    for day in perDay {
        for item in day where seen.insert(item.id).inserted { out.append(item) }
    }
    out.sort(by: headerOrder)
    return out
}

/// A fresh item list (`next`) made to keep what did not change since `prev`: when every item equals `prev`'s at the
/// same place the result is `prev` itself (its storage), so a reader that compares the arrays finds them equal at the
/// cost of a pointer check (Swift's array equality starts there) and a memo keyed on it does not run again. Kotlin also
/// keeps the unchanged items' objects inside a changed list; values have no identity, so that half has no counterpart.
public func keepUnchanged<T: CalendarItem>(_ prev: [T], _ next: [T]) -> [T] {
    if prev.isEmpty { return next.isEmpty ? prev : next }
    return prev == next ? prev : next
}
