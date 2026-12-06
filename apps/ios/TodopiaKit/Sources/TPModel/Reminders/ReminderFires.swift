// Port of apps/android/model/src/main/kotlin/com/todopia/model/reminders/ReminderFires.kt
// server/internal/planner/series/fire.go (FireAt, NextFire, MayKeepDue, Desired, occurrencesOf, fire) and wall.go
// (AtWall, TPCore's `atWallTime`). The web never computes fire times (the server does, for Web Push); the device does it
// for its local notifications, with the server's semantics (ADR 0018, docs/specs/2026-11-17-m5c-reminders-design.md §4).
public import Foundation
public import TPProto
public import TPCore

/// Where an occurrence starts: an all-day one's floating date, or a timed one's instants and its date on the series'
/// wall clock.
public enum OccurrenceStart: Hashable, Sendable {
    case allDay(day: EpochDay)
    case timed(day: EpochDay, at: Date, end: Date)

    public var day: EpochDay {
        switch self {
        case let .allDay(d): d
        case let .timed(d, _, _): d
        }
    }
}

/// One reminder's fire: the reminder's `reminderCode`, the `occurrence` it reminds of (a plain task's start date), the
/// `start` of that occurrence and the instant `fireAt`. `dueSeries` is true for an occurrence of a due-mode series: only
/// then the notification names the occurrence (the server's payload `occ`), otherwise it names the task alone.
public struct Fire: Hashable, Sendable {
    public let taskId: String
    public let reminderCode: String
    public let occurrence: EpochDay
    public let fireAt: Date
    public let start: OccurrenceStart
    public let dueSeries: Bool

    public init(
        taskId: String,
        reminderCode: String,
        occurrence: EpochDay,
        fireAt: Date,
        start: OccurrenceStart,
        dueSeries: Bool
    ) {
        self.taskId = taskId
        self.reminderCode = reminderCode
        self.occurrence = occurrence
        self.fireAt = fireAt
        self.start = start
        self.dueSeries = dueSeries
    }
}

public enum ReminderFires {
    /// A fire more than this late is not delivered (O9, A7).
    public static let lateWindow: TimeInterval = 3600

    private static let minutesPerDay = 24 * 60

    /// What the fires of one task read, computed once per call: its series, or a plain task's own start.
    private struct Plan {
        let kind: ReminderKind
        let series: Series?
        let own: OccurrenceStart?
    }

    /// The task's occurrences; nil when it takes no fires: trashed, not to do (done, won't do, note, or the backlog,
    /// which has no schedule) or without a readable schedule.
    private static func planOf(_ t: PbTask) -> Plan? {
        let kind: ReminderKind
        switch t.scheduleKind {
        case .timed: kind = .timed
        case .allDay: kind = .allDay
        default: return nil
        }
        if t.hasDeletedAt || t.status != .todo { return nil }
        if let s = Series.of(t) { return Plan(kind: kind, series: s, own: nil) }
        guard let own = ownStart(t) else { return nil }
        return Plan(kind: kind, series: nil, own: own)
    }

    /// A scheduled task's own start (a series' current occurrence); nil without a schedule or with an unknown zone.
    private static func ownStart(_ t: PbTask) -> OccurrenceStart? {
        switch scheduleOf(t) {
        case .none:
            return nil
        case let .allDay(d):
            return epochDayOfIso(d.start).map { .allDay(day: $0) }
        case let .timed(s):
            guard let zone = Zones.zone(named: s.tz) else { return nil }
            return .timed(day: wallClock(s.startAt, zone).day, at: s.startAt, end: s.endAt)
        }
    }

    /// The start of the occurrence on `day`: the task's own for the anchor, a later one at the wall start minute in the
    /// zone.
    private static func seriesStart(_ s: Series, _ day: EpochDay) -> OccurrenceStart {
        if day == s.anchor {
            guard let own = ownStart(s.task) else { preconditionFailure("a series has a readable start") }
            return own
        }
        guard let timed = s.timed else { return .allDay(day: day) }
        let at = atWallTime(day, timed.startMinute, timed.zone)
        return .timed(day: day, at: at, end: Instants.adding(timed.duration, to: at))
    }

    /// The start of the occurrence on `day`; nil when `day` is none.
    private static func startOn(_ p: Plan, _ day: EpochDay) -> OccurrenceStart? {
        guard let s = p.series else { return p.own.flatMap { $0.day == day ? $0 : nil } }
        return s.isOccurrence(day) ? seriesStart(s, day) : nil
    }

    private static func fits(_ p: Plan, _ r: Reminder) -> Bool { r.kind == p.kind }

    /// r's instant for an occurrence starting at `st`: timed, the start minus before_min; all-day, the start date minus
    /// days_before at minute on `userZone`'s wall clock (none without a zone: an all-day reminder needs the user's zone).
    private static func fire(_ st: OccurrenceStart, _ r: Reminder, _ userZone: TimeZone?) -> Date? {
        switch (r, st) {
        case let (.timed(before), .timed(_, at, _)):
            return Instants.adding(-TimeInterval(before * 60), to: at)
        case let (.allDay(daysBefore, minute), _):
            guard let userZone else { return nil }
            return atWallTime(st.day - daysBefore, minute, userZone)
        default:
            return nil
        }
    }

    private static func entry(
        _ t: PbTask,
        _ p: Plan,
        _ r: Reminder,
        _ day: EpochDay,
        _ st: OccurrenceStart,
        _ at: Date
    ) -> Fire {
        Fire(
            taskId: t.id,
            reminderCode: r.code,
            occurrence: day,
            fireAt: at,
            start: st,
            dueSeries: p.series?.mode == .due
        )
    }

    /// The fire instant of `reminder` for the occurrence on `occurrence` (a plain task's is its start date); nil when the
    /// task takes no fires, `occurrence` is none, the reminder is not of the schedule's kind, or an all-day reminder has
    /// no `userZone`.
    public static func fireAt(_ task: PbTask, occurrence: EpochDay, _ reminder: Reminder, userZone: TimeZone?) -> Date? {
        guard let p = planOf(task), fits(p, reminder), let st = startOn(p, occurrence) else { return nil }
        return fire(st, reminder, userZone)
    }

    /// The first (occurrence, fire) of `reminder` strictly after `after`; nil when the task takes no fires, the reminder
    /// does not fit it, or nothing is left. Only the next fire per (task, reminder code) matters.
    public static func nextFire(_ task: PbTask, _ reminder: Reminder, userZone: TimeZone?, after: Date) -> Fire? {
        guard let p = planOf(task), fits(p, reminder) else { return nil }
        return next(task, p, reminder, userZone, after)
    }

    private static func next(_ t: PbTask, _ p: Plan, _ r: Reminder, _ userZone: TimeZone?, _ after: Date) -> Fire? {
        if case .allDay = r, userZone == nil { return nil }
        guard let s = p.series else {
            guard let own = p.own, let f = fire(own, r, userZone), f > after else { return nil }
            return entry(t, p, r, own.day, own, f)
        }
        // A fire grows with its occurrence's date, so the first fire after `after` is found walking forward from any
        // occurrence whose fire is not later. The search starts at the occurrence on or after w - reach - 2, w the wall
        // day of `after`: safe but loose (an occurrence on a wall day before w already fires before w). The walk then
        // goes occurrence by occurrence (a reach longer than the period may land two or more periods ahead), up to the
        // series' last.
        let loc: TimeZone
        let reach: Int
        switch r {
        case let .timed(beforeMin):
            guard let zone = s.timed?.zone else { return nil }
            loc = zone
            reach = (beforeMin + minutesPerDay - 1) / minutesPerDay
        case let .allDay(daysBefore, _):
            guard let userZone else { return nil }
            loc = userZone
            reach = daysBefore
        }
        let w = wallClock(after, loc).day
        var d = s.after(w - reach - 2)
        while let day = d {
            let st = seriesStart(s, day)
            if let f = fire(st, r, userZone), f > after { return entry(t, p, r, day, st, f) }
            d = s.after(day)
        }
        return nil
    }

    /// The next fire of every reminder of the task after `now`, in the task's reminder order (the earliest is the one to
    /// arm).
    public static func next(_ task: PbTask, userZone: TimeZone?, now: Date) -> [Fire] {
        desired(task, userZone: userZone, now: now, existing: [:])
    }

    /// The queue rows the task wants at `now`, one per reminder that has a fire, in the task's order. Keep-due: a row of
    /// `existing` (by reminder code) that is already due (fireAt <= now) stays while its occurrence is still one and its
    /// instant still matches, so editing a title at 09:59:59 never loses the 10:00 reminder; any other reminder gets the
    /// next fire after `now`. Rows of reminders the task no longer has are not desired.
    public static func desired(_ task: PbTask, userZone: TimeZone?, now: Date, existing: [String: Fire]) -> [Fire] {
        // Most tasks have no reminder: answer before reading the schedule (the device asks for every task at start).
        if task.reminders.isEmpty { return [] }
        guard let p = planOf(task) else { return [] }
        var out: [Fire] = []
        for r in remindersOf(task.reminders) where fits(p, r) {
            if let e = existing[r.code], e.fireAt <= now {
                let day = e.occurrence
                if let st = startOn(p, day), let f = fire(st, r, userZone), f == e.fireAt {
                    out.append(entry(task, p, r, day, st, e.fireAt))
                    continue
                }
            }
            if let f = next(task, p, r, userZone, now) { out.append(f) }
        }
        return out
    }

    /// Whether `desired` can depend on `existing`: true when at least one fitting reminder has its earliest possible
    /// fire at or before `now` (so a due row already in the queue might still match). False guarantees
    /// `desired(..., existing) == desired(..., [:])`.
    public static func mayKeepDue(_ task: PbTask, userZone: TimeZone?, now: Date) -> Bool {
        if task.reminders.isEmpty { return false }
        guard let p = planOf(task) else { return false }
        guard let earliest = p.series.map({ seriesStart($0, $0.anchor) }) ?? p.own else { return false }
        return remindersOf(task.reminders).contains { r in
            guard fits(p, r), let f = fire(earliest, r, userZone) else { return false }
            return f <= now
        }
    }

    /// Whether a fire is too late to deliver at `now`: more than `lateWindow` after its instant.
    public static func isTooLate(_ fire: Fire, now: Date) -> Bool { now > Instants.adding(lateWindow, to: fire.fireAt) }

    /// The reminder's next fire after `sent` was delivered (or skipped as too late): the next fire after
    /// max(fireAt, now - 1 h), so a device that was off for hours does not replay every missed occurrence.
    public static func nextAfterSend(
        _ task: PbTask,
        _ reminder: Reminder,
        userZone: TimeZone?,
        sent: Fire,
        now: Date
    ) -> Fire? {
        let floor = Instants.adding(-lateWindow, to: now)
        return nextFire(task, reminder, userZone: userZone, after: sent.fireAt > floor ? sent.fireAt : floor)
    }
}
