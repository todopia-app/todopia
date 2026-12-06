// Port of apps/android/model/src/main/kotlin/com/todopia/model/reminders/Reminders.kt
// web/src/lib/model/reminders.ts and server/internal/planner/reminder/reminder.go (Code, Less, Validate).
//
// Reminders (M5c, ADR 0018): a task's list relative to its start, and the user's two defaults. The rules mirror the
// server's `planner/reminder` (bounds, at most 5, one kind, the canonical order) and `planner/task.Normalize` (no
// schedule means none, the other kind dropped); the builders write the cleared or converted list explicitly so undo
// restores it. Labels ("1 h before") are presentation and live with the UI.
public import TPProto

public enum ReminderKind: Sendable, Hashable {
    case timed
    case allDay
}

public enum Reminder: Hashable, Sendable {
    /// Minutes before the start, 0 (at the start) to 40320 (28 days).
    case timed(beforeMin: Int)
    /// `daysBefore` 0-28 days before the start date, at `minute` 0-1439 of that day on the user's clock.
    case allDay(daysBefore: Int, minute: Int)

    public var kind: ReminderKind {
        switch self {
        case .timed: .timed
        case .allDay: .allDay
        }
    }

    /// The reminder's stable key: `b<before_min>` or `d<days_before>m<minute>`.
    public var code: String {
        switch self {
        case let .timed(b): "b\(b)"
        case let .allDay(d, m): "d\(d)m\(m)"
        }
    }
}

/// The two default lists of `user_settings` (each canonical and of its kind).
public struct ReminderDefaults: Hashable, Sendable {
    public let timed: [Reminder]
    public let allDay: [Reminder]

    public init(timed: [Reminder], allDay: [Reminder]) {
        self.timed = timed
        self.allDay = allDay
    }

    public func of(_ kind: ReminderKind) -> [Reminder] { kind == .timed ? timed : allDay }

    /// Both defaults empty: the default "no reminder", also while the settings row is absent.
    public static let none = ReminderDefaults(timed: [], allDay: [])
}

public let maxReminders = 5
public let maxBeforeMin = 40_320
public let maxDaysBefore = 28
public let maxReminderMinute = 1439
private let nineAm = 540

/// The reminder a kind change falls back to when the new kind's default is empty: "At start" / "On the day, 09:00".
public func basicReminder(_ kind: ReminderKind) -> Reminder {
    kind == .timed ? .timed(beforeMin: 0) : .allDay(daysBefore: 0, minute: nineAm)
}

/// The wire list as plain reminders; an entry with no arm set is skipped.
public func remindersOf(_ list: [PbReminder]) -> [Reminder] {
    list.compactMap { r in
        switch r.kind {
        case let .beforeMin(b)?: .timed(beforeMin: Int(b))
        case let .day(d)?: .allDay(daysBefore: Int(d.daysBefore), minute: Int(d.minute))
        case nil: nil
        }
    }
}

/// The reminders as wire rows (an out-of-range value wraps as Wire's Int does: the server refuses it).
public func toPb(_ list: [Reminder]) -> [PbReminder] {
    list.map { r in
        var pb = PbReminder()
        switch r {
        case let .timed(b):
            pb.beforeMin = UInt32(truncatingIfNeeded: b)
        case let .allDay(d, m):
            var day = PbDayReminder()
            day.daysBefore = UInt32(truncatingIfNeeded: d)
            day.minute = UInt32(truncatingIfNeeded: m)
            pb.day = day
        }
        return pb
    }
}

/// Equal lists, order included (both canonical when they come from a row or `canonical`).
public func sameReminders(_ a: [Reminder], _ b: [Reminder]) -> Bool { a == b }

private func inBounds(_ r: Reminder) -> Bool {
    switch r {
    case let .timed(b): (0...maxBeforeMin).contains(b)
    case let .allDay(d, m): (0...maxDaysBefore).contains(d) && (0...maxReminderMinute).contains(m)
    }
}

/// The canonical order, earliest fire first: timed by `beforeMin` descending; all-day by `daysBefore` descending, then
/// `minute` ascending; across kinds timed first (the server's `reminder.Less`). Negative, zero or positive.
public func compareReminders(_ a: Reminder, _ b: Reminder) -> Int {
    switch (a, b) {
    case let (.timed(x), .timed(y)): return y < x ? -1 : (y > x ? 1 : 0)
    case (.timed, _): return -1
    case (_, .timed): return 1
    case let (.allDay(xd, xm), .allDay(yd, ym)):
        if xd != yd { return yd < xd ? -1 : 1 }
        return xm < ym ? -1 : (xm > ym ? 1 : 0)
    }
}

/// Sorted canonically, unique, at most 5, one kind, in bounds; nil when invalid.
public func canonical(_ list: [Reminder]) -> [Reminder]? {
    guard list.count <= maxReminders, list.allSatisfy(inBounds) else { return nil }
    if let first = list.first, list.contains(where: { $0.kind != first.kind }) { return nil }
    let sorted = list.sorted { compareReminders($0, $1) < 0 }
    for i in sorted.indices.dropFirst() where compareReminders(sorted[i - 1], sorted[i]) == 0 { return nil }
    return sorted
}

private let timedPresets = [0, 5, 10, 15, 30, 60, 120, 1440]
private let allDayPresets = [0, 1, 2, 7]

/// The "+ Add reminder" menu and the palette's defaults, nearest first.
public func presets(_ kind: ReminderKind) -> [Reminder] {
    kind == .timed
        ? timedPresets.map { .timed(beforeMin: $0) }
        : allDayPresets.map { .allDay(daysBefore: $0, minute: nineAm) }
}

/// A stored list as a valid list of `kind`, else none (the server validates both defaults; a bad row reads as "no
/// reminder").
private func validListOf(_ list: [PbReminder], _ kind: ReminderKind) -> [Reminder] {
    guard let c = canonical(remindersOf(list)), c.allSatisfy({ $0.kind == kind }) else { return [] }
    return c
}

/// The user's defaults; empty while the settings row is absent.
public func reminderDefaults(_ settings: PbUserSettings?) -> ReminderDefaults {
    guard let settings else { return .none }
    return ReminderDefaults(
        timed: validListOf(settings.defaultRemindersTimed, .timed),
        allDay: validListOf(settings.defaultRemindersAllDay, .allDay)
    )
}

/// []: []; a list of `kind`: itself; else the kind's default, or the basic reminder when that is empty.
public func convertReminders(_ list: [Reminder], _ kind: ReminderKind, _ d: ReminderDefaults) -> [Reminder] {
    if list.isEmpty { return [] }
    if list.allSatisfy({ $0.kind == kind }) { return list }
    let defaults = d.of(kind)
    return defaults.isEmpty ? [basicReminder(kind)] : defaults
}

/// The reminder kind of a schedule; nil for none.
func reminderKind(of s: Schedule) -> ReminderKind? {
    switch s {
    case .timed: .timed
    case .allDay: .allDay
    case .none: nil
    }
}

/// What a schedule change to `next` writes; nil = leave the reminders alone (and unmasked). No date: `[]` when the task
/// has reminders. A task without reminders: the kind's default on its first date (from no schedule), nothing on a move
/// or a kind change. A task with reminders: nothing within their kind, the conversion on a kind change.
public func remindersFor(_ t: PbTask, _ next: Schedule, _ d: ReminderDefaults) -> [Reminder]? {
    guard let kind = reminderKind(of: next) else { return t.reminders.isEmpty ? nil : [] }
    let list = remindersOf(t.reminders)
    if list.isEmpty {
        let firstDate = t.scheduleKind != .allDay && t.scheduleKind != .timed
        return firstDate && !d.of(kind).isEmpty ? d.of(kind) : nil
    }
    return list.allSatisfy({ $0.kind == kind }) ? nil : convertReminders(list, kind, d)
}
