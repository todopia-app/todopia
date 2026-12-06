// Port of apps/android/model/src/main/kotlin/com/todopia/model/repeat/Series.kt
// web/src/lib/model/repeat.ts (the series: seriesOf, isOccurrence, futureOccurrences, occurrenceSchedule, nextStart,
// seriesToday, occurrenceDayIn) and server/internal/planner/series/series.go (Of, IsOccurrence, After, Start, lastOf).
//
// Repeating series (ADR 0017): the task is the series, its schedule the current occurrence; later occurrences are
// computed (`recurrence` over epoch days on the series' wall clock: the floating dates of an all-day series, `tz` for a
// timed one). An occurrence is named by its date, `YYYY-MM-DD`.
public import Foundation
public import TPProto
public import TPCore

public enum RepeatMode: Sendable, Hashable {
    case due
    case completion

    /// The wire value.
    public var pb: PbRepeatMode { self == .completion ? .completion : .due }
}

/// The mode a stored task has (an unspecified mode reads as due).
public func repeatModeOf(_ t: PbTask) -> RepeatMode { t.repeatMode == .completion ? .completion : .due }

/// Where a timed series' occurrences start on the wall clock of `zone`: `startMinute`, lasting `duration` seconds.
public struct TimedShape: Hashable, Sendable {
    public let startMinute: Int
    public let duration: TimeInterval
    public let tz: String
    public let zone: TimeZone
}

/// Where a schedule sits on its own wall clock.
struct Shape: Sendable {
    let anchor: EpochDay
    let spanDays: Int
    let timed: TimedShape?
}

/// Where a schedule sits on its own wall clock; nil for no date or one that cannot be read.
func shapeOf(_ s: Schedule) -> Shape? {
    switch s {
    case .none:
        return nil
    case let .allDay(d):
        guard let a = epochDayOfIso(d.start), let b = epochDayOfIso(d.end), b >= a else { return nil }
        return Shape(anchor: a, spanDays: b - a, timed: nil)
    case let .timed(t):
        guard let zone = Zones.zone(named: t.tz), t.endAt > t.startAt else { return nil }
        let w = wallClock(t.startAt, zone)
        // An end at midnight closes the day before, it does not start the next one.
        let endDay = wallClock(Instants.justBefore(t.endAt), zone).day
        let duration = Instants.between(t.startAt, t.endAt)
        return Shape(
            anchor: w.day,
            spanDays: endDay - w.day,
            timed: TimedShape(startMinute: w.minute, duration: duration, tz: t.tz, zone: zone)
        )
    }
}

/// The schedule of the occurrence on `day`: the shape's shifted by whole days, or its wall start minute that day plus
/// the duration.
func scheduleAt(_ s: Shape, _ day: EpochDay) -> Schedule {
    guard let timed = s.timed else { return .days(isoOfEpochDay(day), isoOfEpochDay(day + s.spanDays)) }
    let startAt = atWallTime(day, timed.startMinute, timed.zone)
    return .at(startAt, Instants.adding(timed.duration, to: startAt), timed.tz)
}

struct NextOccurrence {
    let day: EpochDay
    let passed: Int
}

/// A repeating task's expansion state. `task` is the series; `anchor` the current occurrence's date (epoch day on the
/// series' wall clock: the floating start date, or the local start date in `tz`); `spanDays` the whole days an
/// occurrence spans after its first; `exdates` the skipped or detached dates; `last` the last allowed occurrence from
/// COUNT (the anchor plus COUNT - 1 rule dates, exdated ones counting) or UNTIL (inclusive), nil = no end.
public struct Series: Sendable {
    public let task: PbTask
    public let rule: Rule
    public let mode: RepeatMode
    public let anchor: EpochDay
    public let spanDays: Int
    public let timed: TimedShape?
    public let exdates: Set<EpochDay>
    public let last: EpochDay?

    var shape: Shape { Shape(anchor: anchor, spanDays: spanDays, timed: timed) }

    private func within(_ d: EpochDay) -> Bool { last.map { d <= $0 } ?? true }

    /// Whether `day` is an occurrence now: the current one, or (due mode) a rule date after it, not an exdate, within
    /// `last`.
    public func isOccurrence(_ day: EpochDay) -> Bool {
        if day == anchor { return true }
        return mode == .due && day > anchor && within(day) && !exdates.contains(day)
            && matches(rule, anchor: anchor, day: day)
    }

    /// The first occurrence strictly after `day`: the anchor when `day` is before it, then (due mode) the rule dates
    /// minus exdates, up to `last`; nil when none is left (completion mode has the anchor only).
    public func after(_ day: EpochDay) -> EpochDay? {
        if day < anchor { return anchor }
        if mode != .due { return nil }
        // Each exdate skipped is one step; nextDate itself gives up after 1000 periods.
        var n = nextDate(rule, anchor: anchor, after: day)
        while let d = n, within(d) {
            if !exdates.contains(d) { return d }
            n = nextDate(rule, anchor: anchor, after: d)
        }
        return nil
    }

    /// Due mode: the occurrence dates (epoch days) in `from`...`to` after the anchor, minus exdates, up to `last`;
    /// completion mode: none.
    public func futureOccurrences(from: EpochDay, to: EpochDay) -> [EpochDay] {
        if mode == .completion { return [] }
        var out: [EpochDay] = []
        let end = last.map { min(to, $0) } ?? to
        var d = nextDate(rule, anchor: anchor, after: max(anchor, from - 1))
        while let day = d, day <= end {
            if !exdates.contains(day) { out.append(day) }
            d = nextDate(rule, anchor: anchor, after: day)
        }
        return out
    }

    /// The schedule of the occurrence on `day`: the anchor's shifted by whole days (all-day), or the wall start minute
    /// in `tz` on that day plus the duration (timed; DST "compatible"). The current occurrence is the task's own
    /// schedule.
    public func occurrenceSchedule(_ day: EpochDay) -> Schedule { day == anchor ? scheduleOf(task) : scheduleAt(shape, day) }

    /// The date (epoch day) the occurrence on `day` is drawn on in `zone` (the device's): an all-day occurrence's own
    /// floating date; a timed one's start instant's local date there.
    public func occurrenceDayIn(_ day: EpochDay, _ zone: TimeZone) -> EpochDay {
        if case let .timed(t) = occurrenceSchedule(day) { return wallClock(t.startAt, zone).day }
        return day
    }

    /// The first occurrence after `after` (not an exdate, within `last`) and how many rule dates that passes, exdated
    /// ones counting.
    func nextOccurrence(_ after: EpochDay) -> NextOccurrence? {
        var passed = 0
        var n = nextDate(rule, anchor: anchor, after: after)
        while let d = n, within(d) {
            passed += 1
            if !exdates.contains(d) { return NextOccurrence(day: d, passed: passed) }
            n = nextDate(rule, anchor: anchor, after: d)
        }
        return nil
    }

    /// The series' next start after completing / skipping the current occurrence on `today`: due mode the next
    /// occurrence after the current one; completion mode `today` plus the interval; nil when the series ends (COUNT=1,
    /// past UNTIL).
    public func nextStart(_ today: EpochDay) -> EpochDay? {
        if mode == .due { return nextOccurrence(anchor)?.day }
        if rule.count == 1 { return nil }
        let d = addInterval(rule, today)
        if let until = rule.until, d > until { return nil }
        return d
    }

    /// A live, not closed (done or won't do), scheduled top-level task with a valid rule (a simple one in completion
    /// mode) and a readable schedule (a known zone) as a series; nil otherwise.
    public static func of(_ t: PbTask) -> Series? {
        if t.rrule.isEmpty || t.hasDeletedAt || isClosedStatus(t.status) || !t.parentTaskID.isEmpty { return nil }
        guard let rule = parseRule(t.rrule) else { return nil }
        let mode = repeatModeOf(t)
        if mode == .completion && !rule.isSimple { return nil }
        guard let shape = shapeOf(scheduleOf(t)) else { return nil }
        var exdates = Set<EpochDay>()
        for x in t.exdates { if let d = epochDayOfIso(x) { exdates.insert(d) } }
        return Series(
            task: t,
            rule: rule,
            mode: mode,
            anchor: shape.anchor,
            spanDays: shape.spanDays,
            timed: shape.timed,
            exdates: exdates,
            last: lastOf(rule, mode, shape.anchor)
        )
    }

    private static func lastOf(_ rule: Rule, _ mode: RepeatMode, _ anchor: EpochDay) -> EpochDay? {
        var last = rule.until
        if let count = rule.count {
            var d = anchor
            if mode == .due {
                // The current occurrence plus COUNT - 1 rule dates after it, exdated ones counting.
                var i = 1
                while i < count {
                    guard let n = nextDate(rule, anchor: anchor, after: d) else { break }
                    d = n
                    i += 1
                }
            }
            // Completion mode: a COUNT above 1 ends the series at some completion, only COUNT=1 here.
            if mode == .due || count == 1 { last = min(last ?? Int.max, d) }
        }
        return last
    }
}

/// The current occurrence's date, `YYYY-MM-DD`; nil for a non-series.
public func currentOccurrence(_ t: PbTask) -> String? { Series.of(t).map { isoOfEpochDay($0.anchor) } }

/// Whether `date` names an occurrence of `t` now.
public func isOccurrence(_ t: PbTask, _ date: String) -> Bool {
    guard let s = Series.of(t), let d = epochDayOfIso(date) else { return false }
    return s.isOccurrence(d)
}

/// "Today" for a series: the device's date for an all-day series, the date in `tz` for a timed one (epoch day). A zone
/// this device does not know falls back to the device's date (such a task is no series).
public func seriesToday(_ t: PbTask, _ now: Date, _ deviceZone: TimeZone) -> EpochDay {
    if t.scheduleKind == .timed, !t.tz.isEmpty, let zone = Zones.zone(named: t.tz) { return wallClock(now, zone).day }
    return wallClock(now, deviceZone).day
}
