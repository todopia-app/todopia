// Port of apps/android/model/src/test/kotlin/com/todopia/model/sidebar/SidebarFixtures.kt
import Foundation
import TPProto
@testable import TPModel

let inboxList = mkList("inbox", "a0", color: "green", kind: .inbox)

func todo(_ id: String, _ listId: String, _ sortKey: String, parent: String = "", priority: UInt32 = 0) -> PbTask {
    var t = mkTask(id, listId, sortKey)
    t.parentTaskID = parent
    t.priority = priority
    return t
}

func done(_ id: String, _ listId: String, _ sortKey: String, _ ms: Int64, parent: String = "", priority: UInt32 = 0) -> PbTask {
    var t = mkTask(id, listId, sortKey, status: .done)
    t.parentTaskID = parent
    t.completedAt = tsMs(ms)
    t.priority = priority
    return t
}

func wontDo(_ id: String, _ listId: String, _ sortKey: String, _ ms: Int64, parent: String = "") -> PbTask {
    var t = mkTask(id, listId, sortKey, status: .wontDo)
    t.parentTaskID = parent
    t.completedAt = tsMs(ms)
    return t
}

func note(_ id: String, _ listId: String, _ sortKey: String, parent: String = "", priority: UInt32 = 0) -> PbTask {
    var t = mkTask(id, listId, sortKey, status: .note)
    t.parentTaskID = parent
    t.priority = priority
    return t
}

func backlog(_ id: String, _ listId: String, _ sortKey: String, parent: String = "", priority: UInt32 = 0) -> PbTask {
    var t = mkTask(id, listId, sortKey, status: .backlog)
    t.parentTaskID = parent
    t.priority = priority
    return t
}

extension PbTask {
    /// On the calendar: an all-day schedule.
    func allDay() -> PbTask {
        var t = self
        t.scheduleKind = .allDay
        t.startDate = "2026-11-16"
        t.endDate = "2026-11-16"
        return t
    }

    /// On the calendar: a timed schedule.
    func timed() -> PbTask {
        var t = self
        t.scheduleKind = .timed
        t.startAt = tsMs(1_000_000)
        t.endAt = tsMs(2_000_000)
        t.tz = "Europe/Kyiv"
        return t
    }

    func trashed() -> PbTask {
        var t = self
        t.deletedAt = tsMs(1)
        return t
    }
}

extension PbList {
    func trashed() -> PbList {
        var l = self
        l.deletedAt = tsMs(1)
        return l
    }
}

extension PbTag {
    func trashed() -> PbTag {
        var g = self
        g.deletedAt = tsMs(1)
        return g
    }
}

/// The fixtures complete tasks at a few thousand ms: the clock stands at 0, inside the Completed window.
let early = instant(ms: 0)

func keys(_ rows: [SidebarRow]) -> [String] { rows.map(\.key) }

private func isAdd(_ r: SidebarRow) -> Bool { r.asAddTask != nil || r.asTaskDraft != nil }

/// The rows without the add rows and task drafts: the tests of everything else do not mention them.
func rowsOf(_ r: any PlannerReader, _ o: SidebarOptions = SidebarOptions()) -> [SidebarRow] {
    sidebarRows(r, o, now: early).filter { !isAdd($0) }
}

func withAdd(_ r: any PlannerReader, _ o: SidebarOptions = SidebarOptions()) -> [SidebarRow] { sidebarRows(r, o, now: early) }

func taskRowOf(_ rows: [SidebarRow], _ id: String) -> TaskRow? { rows.lazy.compactMap(\.asTask).first { $0.id == id } }

func taskKeys(_ rows: [SidebarRow]) -> [String] { rows.compactMap(\.asTask).map(\.key) }

/// A row as the list shows it; the defaults are an open top-level task of a list.
func trow(
    _ id: String,
    _ parent: String,
    key: String? = nil,
    depth: Int = 1,
    done: Bool = false,
    lingering: Bool = false,
    hasChildren: Bool = false,
    collapsed: Bool = false,
    note: Bool = false,
    wontDo: Bool = false
) -> SidebarRow {
    .task(TaskRow(
        key: key ?? "t:\(id)", id: id, depth: depth, parent: parent, done: done, lingering: lingering,
        hasChildren: hasChildren, collapsed: collapsed, note: note, wontDo: wontDo
    ))
}

func lrow(
    _ id: String,
    depth: Int,
    inbox: Bool = false,
    collapsed: Bool = false,
    open: Int,
    top: Int,
    _ hue: Hue
) -> SidebarRow {
    .list(ListRow(key: "l:\(id)", id: id, depth: depth, inbox: inbox, collapsed: collapsed, openCount: open, topCount: top, hue: hue))
}
