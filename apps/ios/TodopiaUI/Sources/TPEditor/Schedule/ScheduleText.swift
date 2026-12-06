// Port of apps/android/feature/editor/src/main/kotlin/com/todopia/feature/editor/schedule/ScheduleText.kt and the pure
// parts of SchedulePanel.kt / RemindersSection.kt / MonthGrid.kt: the schedule chip's words (web model/schedule.ts
// `scheduleLabel` strings over TPModel's structured `ScheduleLabel`), the duration and reminder labels, the custom
// reminder form's rules, the repeat anchor and the month grid's first day. The module keeps its own copy of the chip's
// renderer until a shared one lands in TPComponents.
import Foundation
import TPCore
import TPModel
import TPProto

/// The localised words of a schedule label.
nonisolated struct DayNames: Sendable {
    let yesterday: String
    let today: String
    let tomorrow: String
    let noDate: String

    static var current: DayNames {
        DayNames(
            yesterday: EditorStrings.yesterday, today: EditorStrings.today, tomorrow: EditorStrings.tomorrow,
            noDate: EditorStrings.noDate
        )
    }
}

nonisolated private let enDash = "–"
nonisolated private let middleDot = "·"

/// `No date`, `Mon 16 Nov`, `16–18 Nov` (both months when a range crosses one) and, for a timed schedule, its times:
/// after the day on one day (`Mon 16 Nov · 10:00–11:00`), each after its own day across days.
nonisolated func scheduleText(
    _ s: Schedule, _ zone: TimeZone, today: EpochDay, hour12: Bool, _ locale: Locale, _ names: DayNames
) -> String {
    guard let label = scheduleLabel(s, zone, today: today) else { return names.noDate }
    func day(_ d: LabelDay) -> String {
        switch d.name {
        case .yesterday: names.yesterday
        case .today: names.today
        case .tomorrow: names.tomorrow
        case .date: formatDay(d.date, .chip, locale)
        }
    }
    let from = label.from
    let to = label.to
    let a = civilOfEpochDay(from.date)
    let b = civilOfEpochDay(to.date)
    let days: String =
        if !label.isRange { day(from) }
        else if a.year == b.year && a.month == b.month { "\(a.day)\(enDash)\(formatDay(to.date, .date, locale))" }
        else { "\(formatDay(from.date, .date, locale))\(enDash)\(formatDay(to.date, .date, locale))" }
    guard let times = label.times else { return days }
    let start = formatTime(times.startMinute, hour12: hour12)
    let end = formatTime(times.endMinute, hour12: hour12)
    // Across days each end names its own day.
    if label.isRange { return "\(day(from)) \(start) \(enDash) \(day(to)) \(end)" }
    return "\(days) \(middleDot) \(start)\(enDash)\(end)"
}

nonisolated private let hourMin = 60
nonisolated private let dayMin = 1440

/// "15 min", "1 h", "1 h 30 min".
nonisolated func durationLabel(_ min: Int) -> String {
    let h = min / hourMin
    let m = min % hourMin
    if h == 0 { return EditorStrings.durationMin(m) }
    if m == 0 { return EditorStrings.durationH(h) }
    return EditorStrings.durationHMin(h, m)
}

/// The date a series starts on, on its own wall clock (today for an undated task): the repeat rules' anchor.
nonisolated func repeatStart(_ t: PbTask, today: EpochDay) -> EpochDay {
    switch t.scheduleKind {
    case .allDay:
        return epochDayOfIso(t.startDate) ?? today
    case .timed:
        guard t.hasStartAt, let zone = Zones.zone(named: t.tz) else { return today }
        return localDay(Instants.date(t.startAt), zone)
    default:
        return today
    }
}

/// "At start", "1 h 30 min before", "2 days 3 h before"; "On the day · 09:00", "The day before · 09:00",
/// "2 weeks before · 5:00 PM".
nonisolated func reminderLabel(_ r: Reminder, hour12: Bool) -> String {
    switch r {
    case let .timed(beforeMin):
        if beforeMin == 0 { return EditorStrings.atStart }
        let days = beforeMin / dayMin
        let hours = beforeMin % dayMin / hourMin
        let minutes = beforeMin % hourMin
        var parts: [String] = []
        if days > 0 { parts.append(EditorStrings.days(days)) }
        if hours > 0 { parts.append(EditorStrings.hours(hours)) }
        if minutes > 0 { parts.append(EditorStrings.minutes(minutes)) }
        return EditorStrings.before(parts.joined(separator: " "))
    case let .allDay(n, minute):
        let day: String =
            if n == 0 { EditorStrings.onTheDay }
            else if n == 1 { EditorStrings.dayBefore }
            else if n % 7 == 0 { EditorStrings.weeksBefore(n / 7) }
            else { EditorStrings.daysBefore(n) }
        return EditorStrings.reminderAllDay(day, formatTime(minute, hour12: hour12))
    }
}

/// The custom reminder form's units (timed reminders).
nonisolated enum DurationUnit: Int, CaseIterable, Sendable {
    case minutes = 1
    case hours = 60
    case days = 1440

    var title: String {
        switch self {
        case .minutes: EditorStrings.unitMinutes
        case .hours: EditorStrings.unitHours
        case .days: EditorStrings.unitDays
        }
    }
}

/// Why the custom form cannot add its reminder yet (nothing while a field is still empty).
nonisolated enum CustomProblem: Hashable, Sendable {
    case whole
    case atMost
    case already

    var text: String {
        switch self {
        case .whole: EditorStrings.whole
        case .atMost: EditorStrings.atMostDays(maxDaysBefore)
        case .already: EditorStrings.already
        }
    }
}

/// What the custom form says: the reminder to add, or why not.
nonisolated struct CustomForm: Hashable, Sendable {
    let reminder: Reminder?
    let problem: CustomProblem?
}

/// The custom form: timed, an amount and a unit before the start; all-day, days before (0-28) and a time of day.
nonisolated func customForm(
    _ kind: ReminderKind, text: String, unit: DurationUnit, minute: Int, present: Set<String>
) -> CustomForm {
    let t = U16(text).trimmed().string
    if t.isEmpty { return CustomForm(reminder: nil, problem: nil) }
    guard let n = Int(t), n >= 0 else { return CustomForm(reminder: nil, problem: .whole) }
    let r: Reminder
    if kind == .timed {
        let (total, overflow) = n.multipliedReportingOverflow(by: unit.rawValue)
        if overflow || total > maxDaysBefore * dayMin { return CustomForm(reminder: nil, problem: .atMost) }
        r = .timed(beforeMin: total)
    } else {
        if n > maxDaysBefore { return CustomForm(reminder: nil, problem: .atMost) }
        r = .allDay(daysBefore: n, minute: minute)
    }
    return present.contains(r.code) ? CustomForm(reminder: nil, problem: .already) : CustomForm(reminder: r, problem: nil)
}

/// The first day shown for the month of (`year`, `month`) when weeks start on ISO weekday `weekStart` (1 Monday ... 7
/// Sunday).
nonisolated func gridStart(year: Int, month: Int, weekStart: Int) -> EpochDay {
    let first = epochDayOfCivil(year, month, 1)
    return first - ((weekdayOfEpochDay(first) - weekStart + 7) % 7)
}

/// A month of the grid (Kotlin's `YearMonth`).
nonisolated struct YearMonth: Hashable, Sendable {
    let year: Int
    let month: Int

    init(year: Int, month: Int) {
        self.year = year
        self.month = month
    }

    init(day: EpochDay) {
        let c = civilOfEpochDay(day)
        self.init(year: c.year, month: c.month)
    }

    func plus(_ months: Int) -> YearMonth {
        let total = year * 12 + (month - 1) + months
        return YearMonth(year: Int((Double(total) / 12).rounded(.down)), month: ((total % 12) + 12) % 12 + 1)
    }

    func contains(_ day: EpochDay) -> Bool { YearMonth(day: day) == self }
}
