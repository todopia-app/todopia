// Port of apps/android/model/src/main/kotlin/com/todopia/model/schedule/SchedulePanel.kt
// web/src/lib/model/schedule-panel.ts: the date panel's transitions (a range, the All day switch, a start and an end).
// Same rules as ScheduleTransitions.swift: wall time of `ScheduleCtx.zone`, the caller checks `validSchedule`.
import Foundation
public import TPCore

private let defaultStartMinute = 9 * 60
private let lastHourMinute = 23 * 60

/// An all-day or empty schedule as the single day it stands for (empty: today).
private func firstDay(_ s: Schedule, _ c: ScheduleCtx) -> EpochDay {
    if case let .allDay(d) = s, let day = epochDayOfIso(d.start) { return day }
    return today(c)
}

/// Picking a range (either order): all-day dates, or a timed schedule from the first day at its start time to the last
/// day at its end time (one task that crosses midnight). A single day is `pickDay`. The result may break the limits.
public func pickRange(_ s: Schedule, from: EpochDay, to: EpochDay, _ c: ScheduleCtx) -> Schedule {
    let (first, last) = from <= to ? (from, to) : (to, from)
    if first == last { return pickDay(s, first, c) }
    guard case let .timed(t) = s else { return allDayOn(first, last) }
    let w = wallOf(t, c.zone)
    return .at(atWallTime(first, w.startMinute, c.zone), atWallTime(last, w.endMinute, c.zone), c.zone.identifier)
}

/// The All day switch. On: a timed schedule becomes the local dates it covers. Off: an all-day schedule becomes its
/// first day at the next round hour after now when that day is today (not past 23:00, so it stays on the day), else at
/// 09:00, for the default duration. With no date the day is today.
public func setAllDay(_ s: Schedule, on: Bool, _ c: ScheduleCtx) -> Schedule {
    if on {
        switch s {
        case .allDay: return s
        case .none: return allDayOn(today(c), today(c))
        case let .timed(t):
            let w = wallOf(t, c.zone)
            return allDayOn(w.startDay, w.endDay)
        }
    }
    if case .timed = s { return s }
    let day = firstDay(s, c)
    let nextHour = (minuteOfDay(c.now, c.zone) / 60 + 1) * 60
    let minute = day == today(c) ? min(nextHour, lastHourMinute) : defaultStartMinute
    return .timed(timedAt(day, minute, TimeInterval(c.defaultDurationMin * 60), c.zone))
}

/// A new start minute of day (0-1439); the duration is kept. A non-timed schedule or an invalid minute returns `s` as
/// it is.
public func setStart(_ s: Schedule, minute: Int, _ c: ScheduleCtx) -> Schedule {
    guard case let .timed(t) = s, minute >= 0, minute < endOfDay else { return s }
    let w = wallOf(t, c.zone)
    return .timed(timedAt(w.startDay, minute, w.duration, c.zone))
}

/// A new end minute of day (0-1440, 1440 = the end of the day) on the end's own day. Nil when that is not after the
/// start (the field shows the error). Anything but a timed schedule is returned as it is.
public func setEnd(_ s: Schedule, minute: Int, _ c: ScheduleCtx) -> Schedule? {
    guard case let .timed(t) = s else { return s }
    if minute < 0 || minute > endOfDay { return nil }
    let endAt = atWallTime(wallOf(t, c.zone).endDay, minute, c.zone)
    return endAt > t.startAt ? .at(t.startAt, endAt, c.zone.identifier) : nil
}
