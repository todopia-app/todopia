// Port of apps/android/model/src/main/kotlin/com/todopia/model/schedule/ScheduleTransitions.kt
// web/src/lib/model/schedule.ts: the pure transitions (wallOf, daysOf, timedAt, pickDay, preset, shiftSchedule,
// offsetSchedule, slotSchedule). Every transition of a timed schedule works in the wall time of the device zone and
// writes that zone as `tz`; a schedule merely read is never rewritten. Days are epoch days (Kotlin's `LocalDate`).
public import Foundation
public import TPCore

/// An end at a local midnight is minute 1440 of the previous day.
public let endOfDay = 1440

/// The 15-minute grid of the calendar: the step of a keyboard time move.
public let gridMin = 15

/// What the transitions need besides the schedule: the device zone and clock, and the preferences they use.
public struct ScheduleCtx: Sendable {
    public let zone: TimeZone
    public let now: Date
    /// `Preferences.defaultDurationMin`.
    public let defaultDurationMin: Int
    /// ISO weekday, 1 Monday ... 7 Sunday (`Preferences.weekStart`).
    public let weekStart: Int

    public init(zone: TimeZone, now: Date, defaultDurationMin: Int, weekStart: Int) {
        self.zone = zone
        self.now = now
        self.defaultDurationMin = defaultDurationMin
        self.weekStart = weekStart
    }
}

/// Today on the wall clock of the context's zone.
public func today(_ c: ScheduleCtx) -> EpochDay { localDay(c.now, c.zone) }

/// The all-day schedule from `a` to `b` (inclusive).
public func allDayOn(_ a: EpochDay, _ b: EpochDay) -> Schedule { .days(isoOfEpochDay(a), isoOfEpochDay(b)) }

/// A timed schedule on a zone's wall clock: the days and minutes of day its two ends show there.
public struct Wall: Hashable, Sendable {
    public let startDay: EpochDay
    public let startMinute: Int
    public let endDay: EpochDay
    public let endMinute: Int
    /// Seconds, to the microsecond.
    public let duration: TimeInterval

    public init(startDay: EpochDay, startMinute: Int, endDay: EpochDay, endMinute: Int, duration: TimeInterval) {
        self.startDay = startDay
        self.startMinute = startMinute
        self.endDay = endDay
        self.endMinute = endMinute
        self.duration = duration
    }
}

public func wallOf(_ s: Schedule.Timed, _ zone: TimeZone) -> Wall {
    // An end at midnight closes the day before (minute 1440), it does not start the next one.
    let endDay = localDay(Instants.milliBefore(s.endAt), zone)
    let start = wallClock(s.startAt, zone)
    let end = wallClock(s.endAt, zone)
    return Wall(
        startDay: start.day,
        startMinute: start.minute,
        endDay: endDay,
        endMinute: endDay == end.day ? end.minute : endOfDay,
        duration: Instants.between(s.startAt, s.endAt)
    )
}

/// The inclusive days a schedule covers.
public struct DaySpan: Hashable, Sendable {
    public let from: EpochDay
    public let to: EpochDay

    public init(from: EpochDay, to: EpochDay) {
        self.from = from
        self.to = to
    }
}

/// The inclusive days a schedule covers on the wall clock of `zone`; nil for no date or an unreadable all-day date.
public func daysOf(_ s: Schedule, _ zone: TimeZone) -> DaySpan? {
    switch s {
    case .none:
        return nil
    case let .allDay(d):
        guard let a = epochDayOfIso(d.start), let b = epochDayOfIso(d.end) else { return nil }
        return DaySpan(from: a, to: b)
    case let .timed(t):
        let w = wallOf(t, zone)
        return DaySpan(from: w.startDay, to: w.endDay)
    }
}

/// A timed schedule starting on `day` at wall `minute` (may be 1440 or more: it carries over) and lasting `duration`.
public func timedAt(_ day: EpochDay, _ minute: Int, _ duration: TimeInterval, _ zone: TimeZone) -> Schedule.Timed {
    let startAt = atWallTime(day, minute, zone)
    return Schedule.Timed(startAt: startAt, endAt: Instants.adding(duration, to: startAt), tz: zone.identifier)
}

/// Picking a day: a timed schedule keeps its time of day and duration, anything else becomes that all-day date.
public func pickDay(_ s: Schedule, _ day: EpochDay, _ c: ScheduleCtx) -> Schedule {
    guard case let .timed(t) = s else { return allDayOn(day, day) }
    let w = wallOf(t, c.zone)
    return .timed(timedAt(day, w.startMinute, w.duration, c.zone))
}

public enum SchedulePreset: Sendable, CaseIterable {
    case today
    case tomorrow
    case nextWeek
    case clear
}

/// Today, Tomorrow, Next week (the next week start after today) keep a timed schedule's time of day; Clear removes the
/// date.
public func preset(_ p: SchedulePreset, _ s: Schedule, _ c: ScheduleCtx) -> Schedule {
    if p == .clear { return .none }
    let now = today(c)
    let days: Int
    switch p {
    case .today: days = 0
    case .tomorrow: days = 1
    default:
        let d = (c.weekStart - weekdayOfEpochDay(now) + 7) % 7
        days = d == 0 ? 7 : d
    }
    return pickDay(s, now + days, c)
}

/// The instant of the wall time (`day`, `minute`; the minute carries over) in `zone` under Temporal's "earlier" (or
/// "later") disambiguation: an overlap has two instants, a gap shifts the wall time back (earlier) or forward (later)
/// by its length.
private func disambiguated(_ day: EpochDay, _ minute: Int, _ zone: TimeZone, earlier: Bool) -> Date {
    let wall = day * 86_400 + minute * 60
    func offset(_ t: Int) -> Int { zone.secondsFromGMT(for: Date(timeIntervalSince1970: TimeInterval(t))) }
    let before = offset(wall - 86_400)
    let after = offset(wall + 86_400)
    let valid = Set([wall - before, wall - after].filter { $0 + offset($0) == wall }).sorted()
    if valid.count == 1 { return Date(timeIntervalSince1970: TimeInterval(valid[0])) }
    if valid.count == 2 { return Date(timeIntervalSince1970: TimeInterval(earlier ? valid[0] : valid[1])) }
    // Two transitions within a day of the wall time (no zone does this): the compatible instant.
    if before == after { return atWallTime(day, minute, zone) }
    // A gap: the offset after the transition reads the wall time as the earlier instant.
    return Date(timeIntervalSince1970: TimeInterval(wall - (earlier ? after : before)))
}

/// The schedule moved by keyboard steps on the wall clock of `zone` (M4c A16): `days` moves a timed or all-day schedule
/// by whole days (a timed one keeps its wall times, DST-safe); `minutes` (its sign gives the direction) moves a timed
/// schedule's start to the next quarter-hour line that way, the end moving by the same time (the duration kept). A
/// timed schedule inside one local day stays inside it. Nil when nothing moves, or the move is not allowed: no date,
/// minutes on an all-day schedule, or a move off the day. The caller checks `validSchedule` and `sameSchedule`.
public func shiftSchedule(_ s: Schedule, _ zone: TimeZone, minutes: Int = 0, days: Int = 0) -> Schedule? {
    if s == .none || (days == 0 && minutes == 0) { return nil }
    switch s {
    case .none:
        return nil
    case let .allDay(d):
        if minutes != 0 { return nil }
        guard let a = epochDayOfIso(d.start), let b = epochDayOfIso(d.end) else { return nil }
        return allDayOn(a + days, b + days)
    case let .timed(t):
        let w = wallOf(t, zone)
        var delta = 0
        if minutes != 0 {
            let line = minutes > 0
                ? (floorDiv(w.startMinute, gridMin) + 1) * gridMin
                : (-floorDiv(-w.startMinute, gridMin) - 1) * gridMin
            delta = line - w.startMinute
        }
        // The wall minute may leave the day (a move across midnight): the date plus the minutes carries over.
        let day = w.startDay + days
        var startAt = atWallTime(day, w.startMinute + delta, zone)
        if minutes != 0 && days == 0 {
            // A repeated wall time (the clocks going back) has two instants: take the nearest one in the direction of
            // the step.
            let near = [true, false]
                .map { disambiguated(day, w.startMinute + delta, zone, earlier: $0) }
                .filter { minutes > 0 ? $0 > t.startAt : $0 < t.startAt }
                .sorted { minutes > 0 ? $0 < $1 : $0 > $1 }
            startAt = near.first ?? startAt
        }
        // A day move keeps the wall time of the end (an end at midnight stays the end of its day); a minute move keeps
        // the duration.
        let endAt = minutes == 0
            ? atWallTime(w.endDay + days, w.endMinute, zone)
            : Instants.adding(w.duration, to: startAt)
        let next = Schedule.Timed(startAt: startAt, endAt: endAt, tz: zone.identifier)
        if w.startDay == w.endDay {
            // Inside one local day the schedule may not leave it; one that already crosses midnight moves freely.
            let r = wallOf(next, zone)
            if r.startDay != day || r.endDay != day { return nil }
        }
        return .timed(next)
    }
}

/// The schedule moved by exactly `days` whole days and `minutes` on the wall clock of `zone` (a group drag or a rigid
/// offset of several items): no snap to the grid, unlike `shiftSchedule`; a timed one keeps its wall times across a DST
/// change, both ends moved by the same days and minutes (an end at midnight, minute 1440, carries over to the next
/// day's midnight); an all-day one moves by `days` only; nil for no date. Writes `zone` as `tz`.
public func offsetSchedule(_ s: Schedule, _ zone: TimeZone, days: Int = 0, minutes: Int = 0) -> Schedule? {
    switch s {
    case .none:
        return nil
    case let .allDay(d):
        guard let a = epochDayOfIso(d.start), let b = epochDayOfIso(d.end) else { return nil }
        return allDayOn(a + days, b + days)
    case let .timed(t):
        let w = wallOf(t, zone)
        return .at(
            atWallTime(w.startDay + days, w.startMinute + minutes, zone),
            atWallTime(w.endDay + days, w.endMinute + minutes, zone),
            zone.identifier
        )
    }
}

/// A timed schedule on `day` at `minute` (0-1439) for `durationMin` in `zone` (the keyboard draft's slot); the end may
/// be 24:00.
public func slotSchedule(_ day: EpochDay, _ minute: Int, _ durationMin: Int, _ zone: TimeZone) -> Schedule {
    .timed(timedAt(day, minute, TimeInterval(durationMin * 60), zone))
}
