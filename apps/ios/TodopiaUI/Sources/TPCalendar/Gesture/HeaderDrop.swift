// Port of apps/android/feature/calendar/src/main/kotlin/com/todopia/feature/calendar/gesture/HeaderDrop.kt: the place
// of a drop among the header bars of a start group (ADR 0021; the `after` of web calendar-gesture.ts `placed`: the gap
// between the group's other bars nearest the pointer, in the lanes of the column under it). The keys the drop writes
// (Kotlin's `headerKeys`, from the model's `headerDropKeys` over sort keys) are TPModel's: the drop hands the group
// over (`CalendarHeaderMove.group`) and the integration computes them.
public import TPCore

/// A start group's bar as the column under the pointer shows it: its task, header key and lane.
nonisolated public struct GroupRow: Sendable, Hashable {
    public var task: String
    public var key: String?
    public var lane: Int

    public init(task: String, key: String?, lane: Int) {
        self.task = task
        self.key = key
        self.lane = lane
    }
}

/// The task the drop stands directly below (nil: the top), among the start group's `rows` other than `moved`, for a
/// pointer at `laneY` (lanes from the header's top, fractional): the bars whose lane's middle is above it.
nonisolated public func afterAt(_ rows: [GroupRow], moved: String, laneY: Double) -> String? {
    var after: String?
    var afterLane = Int.min
    for r in rows where r.task != moved {
        if Double(r.lane) + 0.5 < laneY, r.lane > afterLane {
            after = r.task
            afterLane = r.lane
        }
    }
    return after
}

/// A drop in the all-day lanes: the new schedule (nil: the bar stays on its days and only its place in the start group
/// changes), the start day of its group, the task it now stands below (nil: the top), and the group's bars (the other
/// bars starting that day, in lane order) from which the integration derives the header keys (`headerDropKeys`).
nonisolated public struct CalendarHeaderMove: Sendable, Hashable {
    public var span: CalendarSpan?
    public var startDay: EpochDay
    public var after: String?
    public var group: [GroupRow]

    public init(span: CalendarSpan?, startDay: EpochDay, after: String?, group: [GroupRow]) {
        self.span = span
        self.startDay = startDay
        self.after = after
        self.group = group
    }
}

/// The header place of a drop at `day` (the pointer's) and `laneY` of the press `press` over `header` (Kotlin's
/// `GestureLayer.headerDrop`): a bar keeps its offset from the day it was grabbed on, anything else starts on the day.
nonisolated public func headerPlace(
    header: CalendarHeader,
    press: Press,
    task: String,
    day: EpochDay,
    laneY: Double,
    span: CalendarSpan?
) -> CalendarHeaderMove {
    let startDay: EpochDay
    if case let .bar(id, _, grabDay) = press, let b = header.bar(id) {
        startDay = b.from + (day - grabDay)
    } else {
        startDay = day
    }
    let group = header.bars.filter { $0.from == startDay }.sorted { $0.lane < $1.lane }
        .map { GroupRow(task: $0.task, key: $0.headerKey, lane: $0.lane) }
    return CalendarHeaderMove(span: span, startDay: startDay, after: afterAt(group, moved: task, laneY: laneY), group: group)
}
