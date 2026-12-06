// Port of apps/android/feature/editor/src/main/kotlin/com/todopia/feature/editor/schedule/RepeatRules.kt
// (web/src/lib/widgets/schedule/repeat-rules.ts): the repeat section's rule edits, pure functions from a rule to the rule
// a choice makes. A rule is always the canonical subset of TPModel's recurrence: `formatRule` of a result parses back to
// it. BY parts are optional there; a rule without them takes them from the series' start, which `explicit` writes out.
// Dates are epoch days (Kotlin's `LocalDate`).
import TPCore
import TPModel

/// The presets the repeat menu offers; `custom` is "none of them", `none` "does not repeat".
nonisolated enum PresetKey: Hashable, Sendable, CaseIterable {
    case none, daily, weekly, weekdays, monthlyDay, monthlyNth, monthlyLast, monthlyLastDay, yearly, custom
}

nonisolated struct PanelPreset: Hashable, Sendable {
    let key: PresetKey
    let rule: Rule
}

/// How the end of a rule is chosen (one at a time: a COUNT and an UNTIL exclude each other).
nonisolated enum RuleEnd: Hashable, Sendable {
    case never
    case on(EpochDay)
    case after(Int)
}

/// What a start date says: its weekday, day of the month, month, and how far into the month its weekday falls.
nonisolated struct StartParts: Hashable, Sendable {
    let weekday: Weekday
    let day: Int
    let month: Int
    let ordinal: Int
    let last: Bool
}

nonisolated func startParts(_ start: EpochDay) -> StartParts {
    let c = civilOfEpochDay(start)
    return StartParts(
        weekday: Weekday(epochDay: start),
        day: c.day,
        month: c.month,
        ordinal: (c.day + 6) / 7,
        last: c.day + 7 > daysInMonth(c.year, c.month)
    )
}

nonisolated let workWeek: [Weekday] = [.monday, .tuesday, .wednesday, .thursday, .friday]

nonisolated private let maxInterval = 99
nonisolated private let maxCount = 999
nonisolated private let lastN = -1
nonisolated private let lastDayFrom = 29
nonisolated private let fifth = 5

/// The presets for a start: the palette's, plus the monthly choices the start allows.
nonisolated func panelPresets(_ start: EpochDay) -> [PanelPreset] {
    let s = startParts(start)
    var out = [
        PanelPreset(key: .daily, rule: Rule(.daily)),
        PanelPreset(key: .weekly, rule: Rule(.weekly, byDay: [s.weekday])),
        PanelPreset(key: .weekdays, rule: Rule(.weekly, byDay: workWeek)),
        PanelPreset(key: .monthlyDay, rule: Rule(.monthly, monthDay: s.day)),
    ]
    if s.ordinal < fifth { out.append(PanelPreset(key: .monthlyNth, rule: Rule(.monthly, nth: Nth(s.ordinal, s.weekday)))) }
    if s.last { out.append(PanelPreset(key: .monthlyLast, rule: Rule(.monthly, nth: Nth(lastN, s.weekday)))) }
    if s.day >= lastDayFrom { out.append(PanelPreset(key: .monthlyLastDay, rule: Rule(.monthly, monthDay: lastN))) }
    out.append(PanelPreset(key: .yearly, rule: Rule(.yearly, monthDay: s.day, month: s.month)))
    return out
}

/// The rule with the BY parts a simple one leaves to the start written out: what a due-mode rule carries, and what a
/// comparison needs.
nonisolated func explicit(_ r: Rule, _ start: EpochDay) -> Rule {
    let s = startParts(start)
    var out = r
    switch r.freq {
    case .weekly:
        if r.byDay == nil { out.byDay = [s.weekday] }
    case .monthly:
        if r.nth == nil && r.monthDay == nil { out.monthDay = s.day }
    case .yearly:
        if r.month == nil {
            out.month = s.month
            out.monthDay = s.day
        }
    case .daily:
        break
    }
    return out
}

/// The end dropped: a preset is a cadence, a rule with an end is still on it.
nonisolated private func cadence(_ r: Rule) -> String {
    var c = r
    c.count = nil
    c.until = nil
    return formatRule(c)
}

/// The preset the rule is (its end ignored), `custom` when it is none.
nonisolated func presetKeyOf(_ rule: Rule, _ start: EpochDay) -> PresetKey {
    let own = cadence(explicit(rule, start))
    return panelPresets(start).first { cadence($0.rule) == own }?.key ?? .custom
}

/// Completion mode takes only the interval and the end: the BY parts go.
nonisolated func simplify(_ rule: Rule) -> Rule {
    var r = rule
    r.byDay = nil
    r.nth = nil
    r.monthDay = nil
    r.month = nil
    r.wkst = nil
    return r
}

/// One end at a time; a count stays in 1...999.
nonisolated func withEnd(_ rule: Rule, _ end: RuleEnd) -> Rule {
    var r = rule
    r.count = nil
    r.until = nil
    switch end {
    case .never: break
    case let .on(day): r.until = day
    case let .after(n): r.count = min(max(n, 1), maxCount)
    }
    return r
}

/// The interval (1...99) and, optionally, the unit; another unit drops the parts of the old one (the start gives the new
/// ones).
nonisolated func withInterval(_ rule: Rule, _ n: Int, freq: Freq? = nil) -> Rule {
    let interval = min(max(n, 1), maxInterval)
    if let freq, freq != rule.freq {
        var r = simplify(rule)
        r.freq = freq
        r.interval = interval
        return r
    }
    var r = rule
    r.interval = interval
    return r
}

/// The weekly days (sorted, unique; none keeps the rule). `wkst` is written only where it matters and is not Monday.
nonisolated func withWeekdays(_ rule: Rule, _ days: [Weekday], weekStart: Int) -> Rule {
    let byDay = Array(Set(days)).sorted()
    if byDay.isEmpty { return rule }
    var out = rule
    out.byDay = byDay
    out.wkst = nil
    if rule.interval > 1 && byDay.count >= 2 && weekStart != 1 {
        out.wkst = Weekday(rawValue: min(max(weekStart, 1), 7))
    }
    return out
}

nonisolated enum MonthlyKind: Hashable, Sendable, CaseIterable {
    case day, nth, lastWeekday, last
}

/// The monthly choice from the start: `day` its day of the month, `nth` its weekday's ordinal (the last one for a
/// fifth), `lastWeekday` its weekday's last one, `last` the month's last day.
nonisolated func withMonthly(_ rule: Rule, _ kind: MonthlyKind, _ start: EpochDay) -> Rule {
    let s = startParts(start)
    var r = rule
    r.nth = nil
    r.monthDay = nil
    switch kind {
    case .day: r.monthDay = s.day
    case .nth: r.nth = Nth(s.ordinal < fifth ? s.ordinal : lastN, s.weekday)
    case .lastWeekday: r.nth = Nth(lastN, s.weekday)
    case .last: r.monthDay = lastN
    }
    return r
}

/// One radio of the custom form's monthly choice; `day` / `nth` carry what the label names.
nonisolated struct MonthlyChoice: Hashable, Sendable {
    let kind: MonthlyKind
    let day: Int?
    let nth: Nth?
    let checked: Bool
}

/// The custom form's monthly radios. The chosen one is labelled from the rule (a start the rule moved does not rename
/// it); the others from the start, each offered when the start allows it: the weekday's ordinal up to the fourth, its
/// last one when it is the month's last, the last day.
nonisolated func monthlyChoices(_ rule: Rule, _ start: EpochDay) -> [MonthlyChoice] {
    let s = startParts(start)
    let n = rule.nth?.n
    var out: [MonthlyChoice] = []
    let day = rule.monthDay.flatMap { $0 > 0 ? $0 : nil } ?? s.day
    out.append(MonthlyChoice(kind: .day, day: day, nth: nil, checked: rule.nth == nil && rule.monthDay != lastN))
    if let nth = rule.nth, let n, n > 0 {
        out.append(MonthlyChoice(kind: .nth, day: nil, nth: nth, checked: true))
    } else if s.ordinal < fifth {
        out.append(MonthlyChoice(kind: .nth, day: nil, nth: Nth(s.ordinal, s.weekday), checked: false))
    }
    if n == lastN, let nth = rule.nth {
        out.append(MonthlyChoice(kind: .lastWeekday, day: nil, nth: nth, checked: true))
    } else if s.last {
        out.append(MonthlyChoice(kind: .lastWeekday, day: nil, nth: Nth(lastN, s.weekday), checked: false))
    }
    out.append(MonthlyChoice(kind: .last, day: nil, nth: nil, checked: rule.monthDay == lastN))
    return out
}

/// The string a repeat change writes: a due-mode rule carries every BY part (the start gives them, so a unit switch
/// writes `FREQ=WEEKLY;BYDAY=MO`, not a bare `FREQ=WEEKLY`) and the week start where it matters; a completion-mode rule
/// is the simple form. Nil clears the repeat (`""`).
nonisolated func rruleToWrite(_ next: Rule?, completion: Bool, start: EpochDay, weekStart: Int) -> String {
    guard var out = next else { return "" }
    if !completion {
        out = explicit(out, start)
        if out.freq == .weekly, let days = out.byDay { out = withWeekdays(out, days, weekStart: weekStart) }
    }
    return formatRule(out)
}
