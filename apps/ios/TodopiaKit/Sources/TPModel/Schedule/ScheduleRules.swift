// Port of apps/android/model/src/main/kotlin/com/todopia/model/schedule/ScheduleRules.kt
// web/src/lib/model/schedule.ts: sameSchedule, validSchedule, SCHEDULE_PATHS, REPEAT_PATHS, NO_REPEAT, scheduleFields
// (as TaskPatch / PbTask writes).
public import TPProto
import TPCore

private let maxAllDayDays = 366
private let maxTimedMillis: Int64 = 14 * 24 * 60 * 60_000

/// The proto paths of the six schedule fields: `schedule_kind` and the five it owns.
public let schedulePaths = ["schedule_kind", "start_date", "end_date", "start_at", "end_at", "tz"]

/// The proto paths of the three repeat fields (ADR 0017).
public let repeatPaths = ["rrule", "repeat_mode", "exdates"]

/// Equal in every stored field, the zone included.
public func sameSchedule(_ a: Schedule, _ b: Schedule) -> Bool { a == b }

/// Whether the planner accepts it: all-day `end >= start` at most 366 days apart, timed `end > start` at most 14 days,
/// with a zone.
public func validSchedule(_ s: Schedule) -> Bool {
    switch s {
    case .none:
        return true
    case let .allDay(d):
        guard let a = epochDayOfIso(d.start), let b = epochDayOfIso(d.end) else { return false }
        return (0...maxAllDayDays).contains(b - a)
    case let .timed(t):
        let span = Instants.millis(t.endAt) - Instants.millis(t.startAt)
        return span >= 1 && span <= maxTimedMillis && !t.tz.isEmpty
    }
}

extension PbTask {
    /// The six schedule fields of `s`, the other kind's cleared (write them under `schedulePaths`).
    public mutating func setSchedule(_ s: Schedule) {
        switch s {
        case .none:
            scheduleKind = .none
            startDate = ""
            endDate = ""
            clearStartAt()
            clearEndAt()
            tz = ""
        case let .allDay(d):
            scheduleKind = .allDay
            startDate = d.start
            endDate = d.end
            clearStartAt()
            clearEndAt()
            tz = ""
        case let .timed(t):
            scheduleKind = .timed
            startDate = ""
            endDate = ""
            startAt = Instants.timestamp(of: t.startAt)
            endAt = Instants.timestamp(of: t.endAt)
            tz = t.tz
        }
    }

    /// A copy with the six schedule fields of `s` (Kotlin's `Task.withSchedule`).
    public func withSchedule(_ s: Schedule) -> PbTask {
        var t = self
        t.setSchedule(s)
        return t
    }
}

extension TaskPatch {
    /// Writes `s` under `schedulePaths`.
    public mutating func schedule(_ s: Schedule) { set(paths: schedulePaths) { $0.setSchedule(s) } }

    /// The three repeat fields cleared (as `planner.Normalize` leaves an unscheduled task), under `repeatPaths`.
    public mutating func noRepeat() {
        set(paths: repeatPaths) {
            $0.rrule = ""
            $0.repeatMode = .due
            $0.exdates = []
        }
    }
}
