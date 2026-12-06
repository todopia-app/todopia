// Port of the instant-making half of apps/android/feature/calendar/src/main/kotlin/com/todopia/feature/calendar/gesture/
// CalendarGesture.kt (`timedWall`, `fitSpan`, `allDayOn`, the drafts' `timedOn`) and of DraftSchedule in
// CalendarActions.kt. The grid's drops arrive in wall terms of the device zone (`CalendarSpan`, TPCalendar's gesture
// arithmetic never makes instants); here they become the model's `Schedule` as the Kotlin builds it: instants from
// `atWallTime` in the device zone ("compatible": a time in a spring-forward gap moves forward), written with the device
// zone's id. A resize keeps the stored instant of the end it did not move (`CalendarMove.edge`, Kotlin's `fitSpan`
// with `Keep`), so a drop never rounds an end the user did not touch.
import Foundation
import TPCore
import TPModel

/// A new task's schedule from a gesture on the calendar (Kotlin's `DraftSchedule`): what the editor opens on.
nonisolated public struct CalendarDraft: Hashable, Sendable {
    /// The schedule as the model writes it: timed (inside one local day of the device zone) or all-day.
    public let schedule: Schedule

    public init(schedule: Schedule) { self.schedule = schedule }
}

nonisolated enum CalendarDrops {
    /// The shortest timed span a drop of `wallMinutes` writes once its instants are resolved (Kotlin's `minDuration`,
    /// the snap step): the grid's 15 minutes, or for a span the 5-minute step made shorter, that step (and never more
    /// than the span itself), so only a span a spring-forward gap swallowed is lengthened.
    static func minimumMinutes(wallMinutes: Int) -> Int {
        wallMinutes >= gridMinutes ? gridMinutes : max(1, min(fineMinutes, wallMinutes))
    }

    /// The schedule a dropped span makes. `current` is the item's stored schedule (the task's, or the occurrence's for
    /// a repeating task's item): a timed resize keeps the instant of the end `edge` did not move.
    static func schedule(_ span: CalendarSpan, edge: CalendarEdge, current: Schedule, zone: TimeZone) -> Schedule {
        switch span {
        case let .allDay(from, to):
            return allDayOn(from, to)
        case let .timed(startDay, startMin, endDay, endMin):
            let kept = current.asTimed
            var start = edge == .end ? kept?.startAt ?? atWallTime(startDay, startMin, zone) : atWallTime(startDay, startMin, zone)
            var end = edge == .start ? kept?.endAt ?? atWallTime(endDay, endMin, zone) : atWallTime(endDay, endMin, zone)
            // A wall time in a spring-forward gap resolves forward and can swallow the span: the minimum duration
            // applies after the resolution, moving the end (or the start, when the end is the one kept).
            let minimum = TimeInterval(minimumMinutes(wallMinutes: (endDay - startDay) * 1440 + endMin - startMin) * 60)
            if end.timeIntervalSince(start) < minimum {
                if edge == .start { start = end.addingTimeInterval(-minimum) } else { end = start.addingTimeInterval(minimum) }
            }
            return .at(start, end, zone.identifier)
        }
    }

    /// A timed draft on `day` from `startMin` to `endMin` (wall minutes; 1440 the midnight) of the device zone.
    static func draft(day: EpochDay, startMin: Int, endMin: Int, zone: TimeZone) -> CalendarDraft {
        let s = schedule(
            .timed(startDay: day, startMin: startMin, endDay: day, endMin: endMin), edge: .both, current: .none, zone: zone
        )
        return CalendarDraft(schedule: s)
    }

    /// An all-day draft from `from` to `to`, inclusive.
    static func allDayDraft(from: EpochDay, to: EpochDay) -> CalendarDraft {
        CalendarDraft(schedule: allDayOn(min(from, to), max(from, to)))
    }
}
