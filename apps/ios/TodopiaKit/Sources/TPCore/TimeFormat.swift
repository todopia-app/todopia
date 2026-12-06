// Port of apps/android/core/src/main/kotlin/com/todopia/core/TimeFormat.kt (web/src/lib/core/time.ts: parseTime,
// formatTime, formatTimeRange, formatHour, formatDay, formatWeekday, formatMonth, formatMonthSpan, localeWeekStart,
// localeHour12). The web names days and months in English from Intl; here they come from Foundation for the given
// Locale (en_US reads as the web: "Mon 16 Nov", "November 2026").
public import Foundation

/// The clock style: the preference `user_settings.time_format` (unspecified follows the locale).
public enum HourCycle: Sendable, Hashable {
    case h12
    case h24
    case locale

    public func is12(_ locale: Locale) -> Bool {
        switch self {
        case .h12: true
        case .h24: false
        case .locale: localeHour12(locale)
        }
    }
}

/// The names of days and months of one locale, read once: a `DateFormatter` is expensive to make. Names depend only on
/// the language and region (the identifier); the clock style and the first weekday are read from the `Locale` on every
/// call, because the user's 24-Hour Time and first-day-of-week settings change them without changing the identifier.
private struct LocaleNames: Sendable {
    let shortWeekdays: [String] // Foundation order: Sunday first
    let shortMonths: [String]
    let standaloneMonths: [String]

    init(_ locale: Locale) {
        let f = DateFormatter()
        f.locale = locale
        f.calendar = Calendar(identifier: .gregorian)
        shortWeekdays = f.shortWeekdaySymbols
        shortMonths = f.shortMonthSymbols
        standaloneMonths = f.standaloneMonthSymbols
    }

    private static let lock = NSLock()
    nonisolated(unsafe) private static var cache: [String: LocaleNames] = [:]

    static func of(_ locale: Locale) -> LocaleNames {
        let key = locale.identifier
        if let hit = lock.withLock({ cache[key] }) { return hit }
        let names = LocaleNames(locale)
        lock.withLock { cache[key] = names }
        return names
    }
}

/// Whether the locale shows a 12-hour clock (its hour cycle, the user's 24-Hour Time setting included).
public func localeHour12(_ locale: Locale) -> Bool {
    switch locale.hourCycle {
    case .oneToTwelve, .zeroToEleven: true
    case .zeroToTwentyThree, .oneToTwentyFour: false
    @unknown default: false
    }
}

/// First day of the week of the locale as an ISO weekday (1 Monday ... 7 Sunday), the user's setting included.
public func localeWeekStart(_ locale: Locale) -> Int {
    switch locale.firstDayOfWeek {
    case .monday: 1
    case .tuesday: 2
    case .wednesday: 3
    case .thursday: 4
    case .friday: 5
    case .saturday: 6
    case .sunday: 7
    @unknown default: 1
    }
}

/// A typed time as a minute of day: `9`, `930`, `9:30`, `21:30`, `9:30pm`, `12am`. Nil when it is not a time of day
/// (`24:00`, `abc`, `9:60`, `13pm`).
public func parseTime(_ input: String) -> Int? {
    let s = Array(input.trimmingCharacters(in: .whitespacesAndNewlines).lowercased().utf8)
    var i = 0
    func isDigit(_ c: UInt8) -> Bool { c >= UInt8(ascii: "0") && c <= UInt8(ascii: "9") }
    // ^(\d{1,2})(?::(\d{2})|(\d{2}))?\s*(am|pm)?$
    var run = [UInt8]()
    while i < s.count, isDigit(s[i]), run.count < 5 { run.append(s[i]); i += 1 }
    var hourDigits = [UInt8]()
    var minuteDigits = [UInt8]()
    if i < s.count, s[i] == UInt8(ascii: ":") {
        guard (1...2).contains(run.count) else { return nil }
        hourDigits = run
        i += 1
        while i < s.count, isDigit(s[i]), minuteDigits.count < 3 { minuteDigits.append(s[i]); i += 1 }
        guard minuteDigits.count == 2 else { return nil }
    } else {
        // \d{1,2} then an optional \d{2}: "9", "93", "930" (9:30), "2130" (21:30)
        switch run.count {
        case 1, 2: hourDigits = run
        case 3, 4:
            hourDigits = Array(run.prefix(run.count - 2))
            minuteDigits = Array(run.suffix(2))
        default: return nil
        }
    }
    // \s: space, tab, line feed, vertical tab, form feed, carriage return
    while i < s.count, [0x20, 0x09, 0x0A, 0x0B, 0x0C, 0x0D].contains(s[i]) { i += 1 }
    var meridiem = ""
    if i + 1 < s.count, s[i + 1] == UInt8(ascii: "m"), s[i] == UInt8(ascii: "a") || s[i] == UInt8(ascii: "p") {
        meridiem = s[i] == UInt8(ascii: "a") ? "am" : "pm"
        i += 2
    }
    guard i == s.count else { return nil }
    func number(_ d: [UInt8]) -> Int { d.reduce(0) { $0 * 10 + Int($1 - UInt8(ascii: "0")) } }
    var hour = number(hourDigits)
    let minute = minuteDigits.isEmpty ? 0 : number(minuteDigits)
    if minute > 59 { return nil }
    if !meridiem.isEmpty {
        if hour < 1 || hour > 12 { return nil }
        hour = hour % 12 + (meridiem == "pm" ? 12 : 0)
    } else if hour > 23 {
        return nil
    }
    return hour * 60 + minute
}

@inline(__always) private func two(_ n: Int) -> String { n < 10 ? "0\(n)" : String(n) }

/// `09:30` or `9:30 AM`, for a whole minute of day 0-1440. 1440 is the end of the day (a time-range end): `24:00`, or
/// `12:00 AM` on a 12-hour clock (which has no 24). The meridiem is the English "AM" / "PM" of the web.
public func formatTime(_ minute: Int, hour12: Bool) -> String {
    precondition((0...1440).contains(minute), "invalid minute of day: \(minute)")
    let h = minute / 60
    let mm = two(minute % 60)
    if !hour12 { return "\(two(h)):\(mm)" }
    return "\(h % 12 == 0 ? 12 : h % 12):\(mm) \(h % 24 < 12 ? "AM" : "PM")"
}

/// A time range's two ends as a calendar card shows them.
public struct TimeRange: Hashable, Sendable {
    public let start: String
    public let end: String

    public init(start: String, end: String) {
        self.start = start
        self.end = end
    }
}

/// A time range's two ends as a calendar card shows them: on a 12-hour clock the start drops its AM / PM when the end
/// has the same one ("2:00–10:15 AM", as Google and Apple Calendar), so a narrow card fits it on one line;
/// "11:00 AM–1:00 PM" keeps both. A 24-hour clock has nothing to drop.
public func formatTimeRange(_ start: Int, _ end: Int, hour12: Bool) -> TimeRange {
    let from = formatTime(start, hour12: hour12)
    let to = formatTime(end, hour12: hour12)
    if !hour12 || from.suffix(2) != to.suffix(2) { return TimeRange(start: from, end: to) }
    return TimeRange(start: String(from.dropLast(3)), end: to)
}

/// An hour line's label (the calendar's gutter): "1 AM" / "12 PM" on a 12-hour clock, "13:00" on a 24-hour one.
public func formatHour(_ hour: Int, hour12: Bool) -> String {
    precondition((0...24).contains(hour), "invalid hour: \(hour)")
    if !hour12 { return "\(two(hour)):00" }
    return "\(hour % 12 == 0 ? 12 : hour % 12) \(hour % 24 < 12 ? "AM" : "PM")"
}

/// An hour line's label as the calendar's gutter shows it: the figure and, only for noon and midnight, its period.
public struct GutterHour: Equatable, Sendable {
    public let figure: String
    public let period: String?

    public init(figure: String, period: String?) {
        self.figure = figure
        self.period = period
    }
}

/// The calendar gutter's label of `hour` (web `Calendar.svelte`, owner 2026-11-30: a column of "AM" / "PM" capitals was
/// noise): on a 12-hour clock the bare figure, its period kept for noon and midnight alone; on a 24-hour clock "13:00".
public func gutterHour(_ hour: Int, hour12: Bool) -> GutterHour {
    let label = formatHour(hour, hour12: hour12)
    guard hour12, let space = label.firstIndex(of: " ") else { return GutterHour(figure: label, period: nil) }
    let period = hour % 12 == 0 ? String(label[label.index(after: space)...]) : nil
    return GutterHour(figure: String(label[..<space]), period: period)
}

/// The style of `formatDay`: `short` "16", `date` "16 Nov", `chip` "Mon 16 Nov", `header` "Mon 16".
public enum DayStyle: Sendable {
    case short
    case date
    case chip
    case header
}

private func weekdayName(_ isoWeekday: Int, _ locale: Locale) -> String {
    LocaleNames.of(locale).shortWeekdays[isoWeekday % 7] // ISO 7 (Sunday) is Foundation's index 0
}

private func monthName(_ month: Int, _ locale: Locale) -> String { LocaleNames.of(locale).shortMonths[month - 1] }

private func longMonthName(_ month: Int, _ locale: Locale) -> String {
    LocaleNames.of(locale).standaloneMonths[month - 1]
}

public func formatDay(_ day: EpochDay, _ style: DayStyle, _ locale: Locale) -> String {
    let c = civilOfEpochDay(day)
    switch style {
    case .short: return String(c.day)
    case .header: return "\(weekdayName(weekdayOfEpochDay(day), locale)) \(c.day)"
    case .date: return "\(c.day) \(monthName(c.month, locale))"
    case .chip: return "\(weekdayName(weekdayOfEpochDay(day), locale)) \(c.day) \(monthName(c.month, locale))"
    }
}

/// `Mon` ... `Sun` for an ISO weekday (1 Monday ... 7 Sunday).
public func formatWeekday(_ isoWeekday: Int, _ locale: Locale) -> String {
    precondition((1...7).contains(isoWeekday), "invalid ISO weekday: \(isoWeekday)")
    return weekdayName(isoWeekday, locale)
}

/// `November 2026`, from the full month name; `month` is 1-12.
public func formatMonth(_ year: Int, _ month: Int, _ locale: Locale) -> String {
    precondition((1...12).contains(month), "invalid month: \(month)")
    return "\(longMonthName(month, locale)) \(year)"
}

/// The months of the epoch days `from` ... `to` (inclusive), for the calendar's toolbar: `November 2026`,
/// `November – December 2026`, or `December 2026 – January 2027` across a year (an en dash). Only the first and the
/// last month are named.
public func formatMonthSpan(_ from: EpochDay, _ to: EpochDay, _ locale: Locale) -> String {
    let a = civilOfEpochDay(from)
    let b = civilOfEpochDay(max(from, to))
    if a.year == b.year && a.month == b.month { return formatMonth(a.year, a.month, locale) }
    if a.year == b.year { return "\(longMonthName(a.month, locale)) – \(formatMonth(b.year, b.month, locale))" }
    return "\(formatMonth(a.year, a.month, locale)) – \(formatMonth(b.year, b.month, locale))"
}
