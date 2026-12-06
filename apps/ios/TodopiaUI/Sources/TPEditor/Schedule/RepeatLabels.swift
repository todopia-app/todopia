// Port of apps/android/feature/editor/src/main/kotlin/com/todopia/feature/editor/schedule/RepeatLabels.kt
// The repeat section's names (the web's `describe` in repeat-rules.ts, `repeatLabel` in recurrence.ts): words and plurals
// from `EditorStrings`, month and weekday names from the locale. Pure functions (Kotlin's are composables only because
// Android reads its resources in composition).
import Foundation
import TPCore
import TPModel

/// Full standalone weekday names per locale ("Monday"), cached: a `DateFormatter` is costly to make.
nonisolated private enum WeekdayNames {
    private static let lock = NSLock()
    nonisolated(unsafe) private static var cache: [String: [String]] = [:]

    /// Foundation order: Sunday first.
    static func of(_ locale: Locale) -> [String] {
        let key = locale.identifier
        if let hit = lock.withLock({ cache[key] }) { return hit }
        let f = DateFormatter()
        f.locale = locale
        f.calendar = Calendar(identifier: .gregorian)
        let names = f.standaloneWeekdaySymbols ?? []
        lock.withLock { cache[key] = names }
        return names
    }
}

/// "Monday".
nonisolated func weekdayName(_ d: Weekday, _ locale: Locale) -> String {
    let names = WeekdayNames.of(locale)
    let i = d.rawValue % 7
    return i < names.count ? names[i] : formatWeekday(d.rawValue, locale)
}

/// "2 days", "3 weeks": an amount of the unit of `freq`.
nonisolated func unitAmount(_ freq: Freq, _ n: Int) -> String {
    switch freq {
    case .daily: EditorStrings.days(n)
    case .weekly: EditorStrings.weeks(n)
    case .monthly: EditorStrings.months(n)
    case .yearly: EditorStrings.years(n)
    }
}

nonisolated private func freqName(_ f: Freq) -> String {
    switch f {
    case .daily: EditorStrings.daily
    case .weekly: EditorStrings.weekly
    case .monthly: EditorStrings.monthly
    case .yearly: EditorStrings.yearly
    }
}

/// The label of a preset of the repeat menu.
nonisolated func presetLabel(_ key: PresetKey, _ start: EpochDay, completion: Bool, _ locale: Locale) -> String {
    let s = startParts(start)
    let weekday = weekdayName(s.weekday, locale)
    switch key {
    case .none: return EditorStrings.repeatNone
    case .daily: return EditorStrings.daily
    case .weekly: return completion ? EditorStrings.weekly : EditorStrings.weeklyOn(weekday)
    case .weekdays: return EditorStrings.weekdays
    case .monthlyDay: return completion ? EditorStrings.monthly : EditorStrings.monthlyDay(s.day)
    case .monthlyNth: return EditorStrings.monthlyNth(EditorStrings.ordinal(s.ordinal), weekday)
    case .monthlyLast: return EditorStrings.monthlyLast(weekday)
    case .monthlyLastDay: return EditorStrings.monthlyLastDay
    case .yearly: return completion ? EditorStrings.yearly : EditorStrings.yearlyOn(formatDay(start, .date, locale))
    case .custom: return EditorStrings.repeatCustom
    }
}

/// The label of a monthly radio of the custom form.
nonisolated func monthlyChoiceLabel(_ c: MonthlyChoice, _ locale: Locale) -> String {
    switch c.kind {
    case .day: EditorStrings.onDay(c.day ?? 1)
    case .nth: c.nth.map { EditorStrings.onNth(EditorStrings.ordinal($0.n), weekdayName($0.weekday, locale)) } ?? ""
    case .lastWeekday: c.nth.map { EditorStrings.onLast(weekdayName($0.weekday, locale)) } ?? ""
    case .last: EditorStrings.onLastDay
    }
}

/// "Every 2 weeks on Mon, Thu, 3 times": the rule in words, its end included. A due-mode rule names the BY parts it
/// takes from the start; a completion-mode one has none ("Every 2 weeks").
nonisolated func ruleDescription(_ rule: Rule, _ start: EpochDay, completion: Bool, _ locale: Locale) -> String {
    let r = completion ? rule : explicit(rule, start)
    let every = r.interval > 1
    let base = every ? EditorStrings.every(unitAmount(r.freq, r.interval)) : freqName(r.freq)
    var text = base
    if r.freq == .weekly, let days = r.byDay {
        if !every && days == workWeek {
            text = EditorStrings.weekdaysShort
        } else {
            let names = days.map { formatWeekday($0.rawValue, locale) }.joined(separator: ", ")
            text = "\(base) \(EditorStrings.onWeekdays(names))"
        }
    } else if r.freq == .monthly {
        if let nth = r.nth {
            text = "\(base) \(EditorStrings.onNthLower(EditorStrings.ordinal(nth.n), weekdayName(nth.weekday, locale)))"
        } else if r.monthDay == -1 {
            text = "\(base) \(EditorStrings.onLastDayLower)"
        } else if let d = r.monthDay {
            text = "\(base) \(EditorStrings.onDayLower(d))"
        }
    } else if r.freq == .yearly, let month = r.month, let monthDay = r.monthDay {
        text = "\(base) \(EditorStrings.onDate(formatDay(epochDayOfCivil(2000, month, monthDay), .date, locale)))"
    }
    if let count = r.count { text += ", " + EditorStrings.times(count) }
    if let until = r.until {
        text += ", " + EditorStrings.until(formatDay(until, .date, locale) + " " + String(yearOfEpochDay(until)))
    }
    return text
}

/// The chip's short label: "Daily", "Weekly", "Every weekday", "Monthly", "Yearly", "Every 2 weeks".
nonisolated func repeatChipText(_ r: Rule) -> String {
    if r.interval > 1 { return EditorStrings.every(unitAmount(r.freq, r.interval)) }
    if r.freq == .weekly && r.byDay == workWeek { return EditorStrings.weekdaysShort }
    return freqName(r.freq)
}
