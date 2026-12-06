// The Tasks panel as the drop zone of a card or bar dragged off the calendar (the calendar-to-sidebar spec; Android
// landscape spec §4, "Calendar → panel": TasksScreen.kt's zone; the web's sidebar outside zone running
// `task.unscheduleTo`). The calendar's own drag hands the task over beyond its edge (TPComponents' `CrossDrag`); here a
// window point becomes a row and a fraction of it (`rowUnder`), the row a place (`resolveDrop` with `offCalendar`:
// its place from the store, `samePlace`), the place the command's arguments (`unscheduleArgs`). A repeating task is
// refused (the command is unavailable: unscheduling a series would delete its rule), as is a closed task or a note.
import CoreGraphics
import Observation
import TPCommands
import TPComponents
import TPModel
import TPPlatform

/// The row under `point` among the shown rows' frames (row key → window frame) and how far down it the point is (0...1);
/// nil between or past the rows.
func rowUnder(_ point: CGPoint, _ frames: [String: CGRect]) -> (key: String, frac: Double)? {
    for (key, f) in frames where f.height > 0 && point.y >= f.minY && point.y < f.maxY {
        return (key, Double((point.y - f.minY) / f.height))
    }
    return nil
}

/// `task.unscheduleTo`'s arguments for a panel place; nil for a target that is no task's place (a list move, none).
func unscheduleArgs(_ id: String, _ target: DropTarget) -> TaskUnscheduleTo? {
    switch target {
    case let .taskMove(listId, parent, index): TaskUnscheduleTo(id, to: .move(listId: listId, parentId: parent, index: index))
    case let .taskPriority(p): TaskUnscheduleTo(id, to: .priority(p))
    case .listMove, .none: nil
    }
}

extension TasksModel {
    /// Task `id` dragged off the calendar over row `i`, `frac` of the way down it: where it lands, `.blocked` where the
    /// command refuses it (a repeating task), `.none` off a place. The lists panel only.
    func offCalendarDrop(_ id: String, row i: Int, frac: Double) -> DropResult {
        guard panel == .lists else { return .none }
        let result = resolveDrop(rows, .task(id: id, key: "", offCalendar: true), i, frac, view.groupBy, dropRules)
        guard result.target != .none else { return result }
        guard let args = unscheduleArgs(id, result.target),
              context.available(TaskScheduleCommands.unscheduleTo, args) else { return .blocked }
        return result
    }

    /// Task `id` dropped off the calendar on row `i`: one `task.unscheduleTo` (one undo step, "Date removed" with Undo),
    /// or nothing where it is refused. Returns whether the command ran.
    @discardableResult
    func dropOffCalendar(_ id: String, row i: Int, frac: Double) -> Bool {
        let result = offCalendarDrop(id, row: i, frac: frac)
        guard let args = unscheduleArgs(id, result.target) else {
            if result.indicator == .blocked { Haptics.shared.refused() }
            return false
        }
        if case .ran = context.run(TaskScheduleCommands.unscheduleTo, args) { return true }
        return false
    }
}

/// What the panel draws while a task from the calendar is over it, in window coordinates.
enum PanelMark: Hashable {
    /// The insertion line at `y`, from `x` (the depth's indent) to the panel's right edge.
    case line(y: CGFloat, x: CGFloat)
    /// The row the task goes into (a list, a task's subtasks, a priority group, its own row).
    case inside(CGRect)
}

/// The lists panel's zone (one per `TasksModel`): the shown rows' window frames, reported by the rows as they lay out;
/// the mark it draws. Registered with the shell's `TaskDropZones` (the wide layout).
@MainActor
@Observable
public final class PanelDropZone: TaskDropZone {
    @ObservationIgnored weak var model: TasksModel?
    /// The shown rows' frames in window coordinates (a row that goes off screen takes its own away).
    @ObservationIgnored var frames: [String: CGRect] = [:]
    /// The list's frame in window coordinates, and whether it is on screen.
    @ObservationIgnored var listFrame: CGRect = .null
    @ObservationIgnored var onScreen = false
    /// The last place asked for (row key, the fraction's quarter) and its answer: `over` resolves once per place.
    @ObservationIgnored private var memo: (task: String, key: String, quarter: Int, hover: ZoneHover)?
    /// What the panel draws now.
    private(set) var mark: PanelMark?

    init() {}

    public var dropFrame: CGRect? { onScreen && !listFrame.isNull ? listFrame : nil }

    public func over(_ task: String, at point: CGPoint) -> ZoneHover {
        guard let model, let (key, frac) = rowUnder(point, frames) else {
            clear()
            return .none
        }
        let quarter = min(3, max(0, Int(frac * 4)))
        if let m = memo, m.task == task, m.key == key, m.quarter == quarter { return m.hover }
        let rows = model.rows
        guard let i = rows.firstIndex(where: { $0.id == key }) else {
            clear()
            return .none
        }
        let result = model.offCalendarDrop(task, row: i, frac: frac)
        let hover: ZoneHover
        switch result.indicator {
        case .blocked: hover = .blocked
        case .none: hover = .none
        case .line, .inside: hover = result.target == .none ? .none : .target
        }
        let next = hover == .target ? markOf(result.indicator, rows) : nil
        if mark != next { mark = next }
        memo = (task, key, quarter, hover)
        return hover
    }

    public func leave() { clear() }

    public func drop(_ task: String, at point: CGPoint) -> Bool {
        defer { clear() }
        guard let model, let (key, frac) = rowUnder(point, frames),
              let i = model.rows.firstIndex(where: { $0.id == key }) else { return false }
        return model.dropOffCalendar(task, row: i, frac: frac)
    }

    private func clear() {
        memo = nil
        if mark != nil { mark = nil }
    }

    /// The mark of an indicator over the shown rows' frames (nil where its row is off screen).
    private func markOf(_ indicator: DropIndicator, _ rows: [SidebarRow]) -> PanelMark? {
        switch indicator {
        case let .line(before, depth):
            let x = listFrame.minX + TreeIndent.taskLead(depth)
            if rows.indices.contains(before), let f = frames[rows[before].id] { return .line(y: f.minY, x: x) }
            if rows.indices.contains(before - 1), let f = frames[rows[before - 1].id] { return .line(y: f.maxY, x: x) }
            return nil
        case let .inside(row):
            guard rows.indices.contains(row), let f = frames[rows[row].id] else { return nil }
            return .inside(f)
        case .blocked, .none:
            return nil
        }
    }
}
