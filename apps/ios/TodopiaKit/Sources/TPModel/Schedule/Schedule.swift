// Port of apps/android/model/src/main/kotlin/com/todopia/model/schedule/Schedule.kt
// web/src/lib/model/schedule.ts: the `Schedule` value and `scheduleOf`.
public import Foundation
public import TPProto

/// The value a task's six schedule fields make. `start` / `end` of an all-day schedule are the inclusive `YYYY-MM-DD`
/// strings as stored; a timed schedule is two instants and the zone it was set in. The rules, transitions and the
/// builder that writes it are in `ScheduleRules.swift`, `ScheduleTransitions.swift`, `ScheduleLabel.swift` and
/// `SetSchedule.swift`.
public enum Schedule: Hashable, Sendable {
    case none
    case allDay(AllDay)
    case timed(Timed)

    public struct AllDay: Hashable, Sendable {
        public let start: String
        public let end: String

        public init(start: String, end: String) {
            self.start = start
            self.end = end
        }
    }

    public struct Timed: Hashable, Sendable {
        public let startAt: Date
        public let endAt: Date
        public let tz: String

        public init(startAt: Date, endAt: Date, tz: String) {
            self.startAt = startAt
            self.endAt = endAt
            self.tz = tz
        }
    }

    /// The timed schedule, if it is one.
    public var asTimed: Timed? {
        if case let .timed(t) = self { return t }
        return nil
    }

    /// The all-day schedule, if it is one.
    public var asAllDay: AllDay? {
        if case let .allDay(a) = self { return a }
        return nil
    }

    /// An all-day schedule from `start` to `end` (inclusive ISO dates).
    public static func days(_ start: String, _ end: String) -> Schedule { .allDay(AllDay(start: start, end: end)) }

    /// A timed schedule.
    public static func at(_ startAt: Date, _ endAt: Date, _ tz: String) -> Schedule {
        .timed(Timed(startAt: startAt, endAt: endAt, tz: tz))
    }
}

/// The schedule a task's fields hold; `.none` without a readable one.
public func scheduleOf(_ t: PbTask) -> Schedule {
    if t.scheduleKind == .allDay { return .allDay(Schedule.AllDay(start: t.startDate, end: t.endDate)) }
    if t.scheduleKind == .timed, t.hasStartAt, t.hasEndAt {
        return .timed(Schedule.Timed(startAt: Instants.date(t.startAt), endAt: Instants.date(t.endAt), tz: t.tz))
    }
    return .none
}
