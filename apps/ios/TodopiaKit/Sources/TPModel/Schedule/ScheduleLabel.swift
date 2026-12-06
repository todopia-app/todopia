// Port of apps/android/model/src/main/kotlin/com/todopia/model/schedule/ScheduleLabel.kt
// web/src/lib/model/schedule.ts `scheduleLabel`, as structured data: the strings (and their month and weekday names,
// 12 / 24 h clock) belong to the UI's formatting (TPCore's TimeFormat and the string catalog).
public import Foundation
public import TPCore

/// How a day of the label is named: near `today` by a word, else by its date.
public enum DayName: Sendable, Hashable {
    case yesterday
    case today
    case tomorrow
    case date
}

public struct LabelDay: Hashable, Sendable {
    public let date: EpochDay
    public let name: DayName

    public init(date: EpochDay, name: DayName) {
        self.date = date
        self.name = name
    }
}

/// The times of a timed schedule: `startMinute` belongs to `ScheduleLabel.from`, `endMinute` (up to 1440) to
/// `ScheduleLabel.to`.
public struct LabelTimes: Hashable, Sendable {
    public let startMinute: Int
    public let endMinute: Int

    public init(startMinute: Int, endMinute: Int) {
        self.startMinute = startMinute
        self.endMinute = endMinute
    }
}

/// What the schedule chip says: the first and last day (equal for a single day; a range of dates keeps its dates, only
/// a single day near today is named) and, for a timed schedule, its times. Across days each end names its own day.
public struct ScheduleLabel: Hashable, Sendable {
    public let from: LabelDay
    public let to: LabelDay
    public let times: LabelTimes?

    public init(from: LabelDay, to: LabelDay, times: LabelTimes?) {
        self.from = from
        self.to = to
        self.times = times
    }

    public var isRange: Bool { from.date != to.date }
    public var isTimed: Bool { times != nil }
}

/// The label of `s` on the wall clock of `zone`; nil for "No date". With `today` a single day within one day of it is
/// named (`DayName`); without it every day is a `.date`.
public func scheduleLabel(_ s: Schedule, _ zone: TimeZone, today: EpochDay? = nil) -> ScheduleLabel? {
    guard let span = daysOf(s, zone) else { return nil }
    let single = span.from == span.to
    let timed = s.asTimed
    func day(_ d: EpochDay) -> LabelDay {
        let near = today.map { d - $0 } ?? -2
        let name: DayName = switch near {
        case -1: .yesterday
        case 0: .today
        case 1: .tomorrow
        default: .date
        }
        // A range of dates keeps its dates: only a single day (or the ends of a timed range) is named.
        return LabelDay(date: d, name: single || timed != nil ? name : .date)
    }
    let times = timed.map { t in
        let w = wallOf(t, zone)
        return LabelTimes(startMinute: w.startMinute, endMinute: w.endMinute)
    }
    return ScheduleLabel(from: day(span.from), to: day(span.to), times: times)
}
