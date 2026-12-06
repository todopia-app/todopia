// Port of apps/android/model/src/main/kotlin/com/todopia/model/sidebar/SidebarView.kt
// web/src/lib/model/sidebar-view.ts.
//
// The sidebar's view state that persists on this device (M2b spec §5.6, M2c §5.2): the grouping, the collapsed set
// (list ids, task ids, the priority groups `p0`-`p3`, the tag groups `t:<tagId>` and `t:none`), whether tasks on the
// calendar are hidden, and the panel's width and whether it is hidden. Pure normalisation of what was stored (a JSON
// object read into `StoredValue`s by the owner, which writes `toMap()` back): garbage in, defaults out, field by field.
// It is UI state, not user data: never a mutation, never synced.

public let sidebarDefaultWidth = 320
public let sidebarMinWidth = 240
public let sidebarMaxWidth = 560

/// The calendar keeps at least this much width beside a widened panel (the drag handle's limit).
public let calendarMinWidth = 360

/// At most this many collapsed keys are stored; the oldest are dropped. Task and tag ids are never checked against the
/// data (it may not be loaded yet), so this bound is what keeps the set small.
public let maxCollapsed = 500

public struct SidebarView: Hashable, Sendable {
    public var groupBy: GroupBy
    /// Oldest first (the order the keys were collapsed in).
    public var collapsed: [String]
    /// Hide the tasks that have a schedule (they are on the calendar); true unless the user chose otherwise.
    public var hideScheduled: Bool
    /// The panel's width, `sidebarMinWidth`...`sidebarMaxWidth`.
    public var width: Int
    /// The whole panel is hidden (wide screens only: a narrow screen always shows its Lists pane).
    public var hidden: Bool

    public init(
        groupBy: GroupBy = .list,
        collapsed: [String] = [],
        hideScheduled: Bool = true,
        width: Int = sidebarDefaultWidth,
        hidden: Bool = false
    ) {
        self.groupBy = groupBy
        self.collapsed = collapsed
        self.hideScheduled = hideScheduled
        self.width = width
        self.hidden = hidden
    }

    /// The persisted form, `parseSidebarView`'s input (collapsed capped at `maxCollapsed`, the newest kept).
    public func toMap() -> [String: StoredValue] {
        [
            "groupBy": .string(groupBy.stored),
            "collapsed": .array(capped(collapsed).map(StoredValue.string)),
            "hideScheduled": .bool(hideScheduled),
            "width": .number(Double(width)),
            "hidden": .bool(hidden),
        ]
    }

    /// The options the rows are built with, over the synced preferences and the session's transient state.
    public func options(
        hideCompleted: Bool,
        hideNotes: Bool,
        hideCompletedSubtasks: Bool,
        mode: SidebarMode = .lists,
        doneOpen: Set<String> = [],
        lingering: Set<String> = [],
        draft: Draft? = nil
    ) -> SidebarOptions {
        SidebarOptions(
            groupBy: groupBy,
            mode: mode,
            collapsed: Set(collapsed),
            doneOpen: doneOpen,
            lingering: lingering,
            hideScheduled: hideScheduled,
            hideCompleted: hideCompleted,
            hideNotes: hideNotes,
            hideCompletedSubtasks: hideCompletedSubtasks,
            draft: draft
        )
    }
}

/// A width as a whole number within `sidebarMinWidth`...`sidebarMaxWidth`; not a finite number: the default.
public func clampSidebarWidth(_ px: Double) -> Int {
    if !px.isFinite { return sidebarDefaultWidth }
    return Int(min(max((px + 0.5).rounded(.down), Double(sidebarMinWidth)), Double(sidebarMaxWidth)))
}

/// The newest `maxCollapsed` keys.
private func capped(_ keys: [String]) -> [String] {
    keys.count > maxCollapsed ? Array(keys[(keys.count - maxCollapsed)...]) : keys
}

/// The view `raw` stores, field by field; unknown ids are kept, strings only, without duplicates.
public func parseSidebarView(_ raw: [String: StoredValue]?) -> SidebarView {
    var view = SidebarView()
    guard let raw else { return view }
    if let s = raw["groupBy"]?.string, let g = GroupBy(rawValue: s) { view.groupBy = g }
    if let h = raw["hideScheduled"]?.bool { view.hideScheduled = h }
    if case let .array(keys)? = raw["collapsed"] {
        var seen = Set<String>()
        var distinct: [String] = []
        for case let .string(k) in keys where seen.insert(k).inserted { distinct.append(k) }
        view.collapsed = capped(distinct)
    }
    if let w = raw["width"]?.number { view.width = clampSidebarWidth(w) }
    if raw["hidden"]?.bool == true { view.hidden = true }
    return view
}

private let groupKeysOfPriority: Set<String> = ["p0", "p1", "p2", "p3"]

/// Drops ids that are not in `liveIds`; keeps the priority groups and the tag group keys (`t:...`). List and task ids
/// look alike, so a caller that wants collapsed tasks kept passes live list AND task ids.
public func pruneCollapsed(_ collapsed: [String], _ liveIds: Set<String>) -> [String] {
    collapsed.filter { groupKeysOfPriority.contains($0) || $0.hasPrefix("t:") || liveIds.contains($0) }
}
