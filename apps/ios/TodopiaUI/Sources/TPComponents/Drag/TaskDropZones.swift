// Port of apps/android/components/src/main/kotlin/com/todopia/components/drag/DropZones.kt (`DropZones`, `DropZone`,
// `CrossDrag`), the web's `widgets/drag` drop zones (M3b §6) for the other direction: a calendar card or bar dragged off
// the calendar onto the Tasks panel (the calendar-to-sidebar spec; Android landscape spec §4, "Calendar → panel").
// The panel → calendar direction is a system drag session (`TaskDrag`); this one is the calendar's own UIKit drag,
// which keeps its touch beyond the grid's edge, so it hit-tests the zones itself. Features never import each other: the
// shell makes one `TaskDropZones` per session, the Tasks panel registers its zone, the calendar drives a `CrossDrag`.
public import CoreGraphics

/// What a zone makes of a task over it.
public enum ZoneHover: Sendable, Hashable {
    /// A place: the zone shows where it would land.
    case target
    /// A place that refuses it (a repeating task, a rule): "not allowed", the drop does nothing.
    case blocked
    /// No place under the finger (the zone shows nothing).
    case none
}

/// A surface that takes a task dragged off another (the Tasks panel for a calendar card). Points are in window
/// coordinates.
@MainActor
public protocol TaskDropZone: AnyObject {
    /// The zone's frame in window coordinates while it is on screen and takes drops; nil otherwise.
    var dropFrame: CGRect? { get }
    /// Task `task` is over the zone at `point`: the zone shows where it would land (once per place, not per move).
    func over(_ task: String, at point: CGPoint) -> ZoneHover
    /// The task left the zone (or its drag ended without a drop here): the zone's indicator goes.
    func leave()
    /// The task released at `point`: the zone runs its one command and says whether it did.
    func drop(_ task: String, at point: CGPoint) -> Bool
}

/// The zones of one shell (Android's `DropZones`): registered by the surfaces that take drops, hit-tested by the
/// surfaces that start them. Held weakly: a zone that goes away leaves.
@MainActor
public final class TaskDropZones {
    private struct Entry {
        weak var zone: (any TaskDropZone)?
    }

    private var entries: [Entry] = []

    public init() {}

    /// Registers `zone` (once; a later one is hit first).
    public func register(_ zone: any TaskDropZone) {
        entries.removeAll { $0.zone == nil || $0.zone === zone }
        entries.append(Entry(zone: zone))
    }

    public func unregister(_ zone: any TaskDropZone) {
        entries.removeAll { $0.zone == nil || $0.zone === zone }
    }

    /// The zone on screen under `point` (window coordinates), the last registered first.
    public func zone(at point: CGPoint) -> (any TaskDropZone)? {
        for e in entries.reversed() {
            if let z = e.zone, let f = z.dropFrame, f.contains(point) { return z }
        }
        return nil
    }
}

/// A source's side of a drag that may leave it (Android's `CrossDrag`): every move off the source hit-tests the zones,
/// tells the zone under the finger (`over`) and the one it left (`leave`), and the release drops on the zone under the
/// finger. With no zone there the drop does nothing.
@MainActor
public final class CrossDrag {
    public let task: String
    private let zones: TaskDropZones
    /// The zone the finger is over, and what it made of the task.
    public private(set) var zone: (any TaskDropZone)?
    public private(set) var hover: ZoneHover = .none

    public init(task: String, zones: TaskDropZones) {
        self.task = task
        self.zones = zones
    }

    /// The finger at `point` off the source: what the zone under it makes of the task (`.none` with no zone).
    @discardableResult
    public func move(to point: CGPoint) -> ZoneHover {
        let next = zones.zone(at: point)
        if let zone, zone !== next { zone.leave() }
        zone = next
        hover = next?.over(task, at: point) ?? .none
        return hover
    }

    /// The finger back over the source (or the drag cancelled): the zone it was over lets go.
    public func leave() {
        zone?.leave()
        zone = nil
        hover = .none
    }

    /// The finger lifted at `point` off the source: the zone under it runs its command. Returns what happened: `.target`
    /// when a command ran, `.blocked` when the place refused it, `.none` when no place was there.
    public func drop(at point: CGPoint) -> ZoneHover {
        move(to: point)
        guard let zone else { return .none }
        let shown = hover
        let ran = shown == .target && zone.drop(task, at: point)
        zone.leave()
        self.zone = nil
        hover = .none
        if ran { return .target }
        return shown == .blocked ? .blocked : .none
    }
}
