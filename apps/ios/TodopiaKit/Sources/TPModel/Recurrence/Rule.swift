// Port of apps/android/model/src/main/kotlin/com/todopia/model/recurrence/Rule.kt
// web/src/lib/model/recurrence.ts (parseRule, formatRule, isSimple) and server/internal/planner/recurrence/recurrence.go
// (Parse, String, Simple).
public import TPCore

public enum Freq: String, Sendable, CaseIterable {
    case daily = "DAILY"
    case weekly = "WEEKLY"
    case monthly = "MONTHLY"
    case yearly = "YEARLY"

    /// The RRULE token.
    public var token: String { rawValue }
}

/// An ISO weekday (Kotlin's `DayOfWeek`): 1 Monday ... 7 Sunday.
public enum Weekday: Int, Sendable, CaseIterable, Comparable {
    case monday = 1
    case tuesday
    case wednesday
    case thursday
    case friday
    case saturday
    case sunday

    /// The RRULE code: `MO` ... `SU`.
    public var code: String { weekdayCodes[rawValue - 1] }

    /// The weekday of an RRULE code, or nil.
    public init?(code: String) {
        guard let i = weekdayCodes.firstIndex(of: code) else { return nil }
        self.init(rawValue: i + 1)
    }

    /// The weekday of an epoch day.
    public init(epochDay: EpochDay) {
        // weekdayOfEpochDay is 1...7 by construction.
        self = Weekday(rawValue: weekdayOfEpochDay(epochDay)) ?? .monday
    }

    public static func < (a: Weekday, b: Weekday) -> Bool { a.rawValue < b.rawValue }
}

private let weekdayCodes = ["MO", "TU", "WE", "TH", "FR", "SA", "SU"]

/// The n-th weekday of the month: `n` 1-4, or -1 = the last.
public struct Nth: Hashable, Sendable {
    public let n: Int
    public let weekday: Weekday

    public init(_ n: Int, _ weekday: Weekday) {
        self.n = n
        self.weekday = weekday
    }
}

/// A repeat rule of the canonical RRULE subset (ADR 0017). Nil means "absent": a rule without BY parts takes its
/// weekday, day or month from the anchor (RFC 5545's DTSTART).
public struct Rule: Hashable, Sendable {
    public var freq: Freq
    /// 1-99.
    public var interval: Int
    /// Weekly: the weekdays, ascending, unique.
    public var byDay: [Weekday]?
    /// Monthly: the n-th weekday of the month.
    public var nth: Nth?
    /// Monthly or yearly: the day of the month (1-31, or -1 = the last day; yearly 1-31 only).
    public var monthDay: Int?
    /// Yearly: the month (1-12).
    public var month: Int?
    /// Weekly, interval > 1, two or more days: the week start.
    public var wkst: Weekday?
    /// 1-999.
    public var count: Int?
    /// Inclusive (an epoch day).
    public var until: EpochDay?

    public init(
        _ freq: Freq,
        interval: Int = 1,
        byDay: [Weekday]? = nil,
        nth: Nth? = nil,
        monthDay: Int? = nil,
        month: Int? = nil,
        wkst: Weekday? = nil,
        count: Int? = nil,
        until: EpochDay? = nil
    ) {
        self.freq = freq
        self.interval = interval
        self.byDay = byDay
        self.nth = nth
        self.monthDay = monthDay
        self.month = month
        self.wkst = wkst
        self.count = count
        self.until = until
    }

    /// Whether completion mode accepts it: no `byDay` / `nth` / `monthDay` / `month`.
    public var isSimple: Bool { byDay == nil && nth == nil && monthDay == nil && month == nil }

    /// The canonical string. Expects a valid rule: `parseRule` of the result is then the same rule.
    public func format() -> String { formatRule(self) }
}

/// The result of reading a stored rule: the rule, or why it is not in the canonical subset.
public enum RuleParse: Hashable, Sendable {
    case ok(Rule)
    case refused(String)
}

private let parts: Set<Substring> = ["FREQ", "INTERVAL", "BYDAY", "BYMONTHDAY", "BYMONTH", "WKST", "COUNT", "UNTIL"]

/// An integer as written (sign and digits only, up to 4); the canonical check rejects leading zeros.
private func int(_ s: Substring?) -> Int? {
    guard let s, !s.isEmpty, s.utf8.count <= 5 else { return nil }
    let digits = s.utf8.first == UInt8(ascii: "-") ? s.dropFirst() : s
    guard !digits.isEmpty, digits.utf8.count <= 4,
          digits.utf8.allSatisfy({ $0 >= UInt8(ascii: "0") && $0 <= UInt8(ascii: "9") }) else { return nil }
    return Int(s)
}

/// The weekly days as written: sorted and unique.
private func daysOf(_ r: Rule) -> [Weekday] { Array(Set(r.byDay ?? [])).sorted() }

/// WKST is written only where it changes the dates: weekly, interval > 1, two or more days, not Monday.
private func wkstApplies(_ r: Rule) -> Bool {
    (r.wkst ?? .monday) != .monday && r.freq == .weekly && r.interval > 1 && daysOf(r).count >= 2
}

/// The canonical string's rule, or nil: `parseRuleResult` without the reason.
public func parseRule(_ s: String) -> Rule? {
    if case let .ok(rule) = parseRuleResult(s) { return rule }
    return nil
}

/// `^(-1|[1-4])(MO|TU|WE|TH|FR|SA|SU)$` without a regex.
private func nthDay(_ s: Substring) -> Nth? {
    let u = Array(s.utf8)
    let n: Int
    let rest: ArraySlice<UInt8>
    if u.count == 4, u[0] == UInt8(ascii: "-"), u[1] == UInt8(ascii: "1") {
        n = -1
        rest = u[2...]
    } else if u.count == 3, u[0] >= UInt8(ascii: "1"), u[0] <= UInt8(ascii: "4") {
        n = Int(u[0] - UInt8(ascii: "0"))
        rest = u[1...]
    } else {
        return nil
    }
    guard let day = Weekday(code: String(decoding: rest, as: UTF8.self)) else { return nil }
    return Nth(n, day)
}

/// Reads the canonical string (parts in order `FREQ;INTERVAL;BYDAY;BYMONTHDAY;BYMONTH;WKST;COUNT;UNTIL`, upper case, no
/// spaces, no leading zeros, no default written out: no `INTERVAL=1`, no `WKST=MO`). `BY` parts are optional (a simple
/// rule, completion mode); when given, weekly takes weekdays, monthly one of a month day or an ordinal weekday, yearly a
/// month and a month day together (a day the month has in some year: 29 February yes, 30 February no).
public func parseRuleResult(_ s: String) -> RuleParse {
    var p: [Substring: Substring] = [:]
    for part in s.split(separator: ";", omittingEmptySubsequences: false) {
        guard let eq = part.firstIndex(of: "="), eq != part.startIndex else {
            return .refused("part \"\(part)\" is not NAME=VALUE")
        }
        let key = part[..<eq]
        if !parts.contains(key) { return .refused("unknown part \"\(key)\"") }
        if p[key] != nil { return .refused("part \(key) is repeated") }
        p[key] = part[part.index(after: eq)...]
    }
    guard let freqText = p["FREQ"], let freq = Freq(rawValue: String(freqText)) else {
        return .refused("FREQ is missing or unsupported")
    }
    var interval = 1
    if p["INTERVAL"] != nil {
        guard let i = int(p["INTERVAL"]) else { return .refused("INTERVAL is not an integer") }
        if !(1...99).contains(i) { return .refused("INTERVAL must be 1-99") }
        interval = i
    }
    let byDayText = p["BYDAY"]
    var monthDay: Int?
    if p["BYMONTHDAY"] != nil {
        guard let d = int(p["BYMONTHDAY"]) else { return .refused("BYMONTHDAY is not an integer") }
        monthDay = d
    }
    var month: Int?
    if p["BYMONTH"] != nil {
        guard let m = int(p["BYMONTH"]) else { return .refused("BYMONTH is not an integer") }
        month = m
    }
    var byDay: [Weekday]?
    var nth: Nth?
    var ruleMonthDay: Int?
    var ruleMonth: Int?
    switch freq {
    case .daily:
        if byDayText != nil || monthDay != nil || month != nil { return .refused("a daily rule takes no BY parts") }
    case .weekly:
        if monthDay != nil || month != nil { return .refused("a weekly rule takes only BYDAY") }
        if let byDayText {
            var days: [Weekday] = []
            for c in byDayText.split(separator: ",", omittingEmptySubsequences: false) {
                guard let d = Weekday(code: String(c)) else { return .refused("unknown weekday \"\(c)\"") }
                if let last = days.last, d.rawValue <= last.rawValue {
                    return .refused("weekdays must be unique, in MO..SU order")
                }
                days.append(d)
            }
            byDay = days
        }
    case .monthly:
        if month != nil { return .refused("a monthly rule takes no BYMONTH") }
        if byDayText != nil, monthDay != nil { return .refused("BYMONTHDAY or an ordinal BYDAY, not both") }
        if let byDayText {
            guard let n = nthDay(byDayText) else { return .refused("BYDAY needs one ordinal 1-4 or -1") }
            nth = n
        } else if let monthDay {
            if !((1...31).contains(monthDay) || monthDay == -1) { return .refused("BYMONTHDAY must be 1-31 or -1") }
            ruleMonthDay = monthDay
        }
    case .yearly:
        if byDayText != nil { return .refused("a yearly rule takes no BYDAY") }
        if (monthDay == nil) != (month == nil) {
            return .refused("a yearly rule takes BYMONTH and BYMONTHDAY together")
        }
        if let month, let monthDay {
            if !((1...12).contains(month) && monthDay >= 1 && monthDay <= daysInMonth(2000, month)) {
                return .refused("day \(monthDay) of month \(month) never occurs")
            }
            ruleMonth = month
            ruleMonthDay = monthDay
        }
    }
    var wkst: Weekday?
    if let w = p["WKST"] {
        guard let d = Weekday(code: String(w)) else { return .refused("WKST: unknown weekday") }
        wkst = d
    }
    var count: Int?
    if p["COUNT"] != nil {
        guard let c = int(p["COUNT"]) else { return .refused("COUNT is not an integer") }
        if !(1...999).contains(c) { return .refused("COUNT must be 1-999") }
        if p["UNTIL"] != nil { return .refused("COUNT and UNTIL exclude each other") }
        count = c
    }
    var until: EpochDay?
    if let u = p["UNTIL"] {
        let b = Array(u.utf8)
        var day: EpochDay?
        if b.count == 8, b.allSatisfy({ $0 >= UInt8(ascii: "0") && $0 <= UInt8(ascii: "9") }) {
            day = epochDayOfIso("\(u.prefix(4))-\(u.dropFirst(4).prefix(2))-\(u.dropFirst(6))")
        }
        guard let day else { return .refused("UNTIL \"\(u)\" is not a date YYYYMMDD") }
        until = day
    }
    let rule = Rule(
        freq,
        interval: interval,
        byDay: byDay,
        nth: nth,
        monthDay: ruleMonthDay,
        month: ruleMonth,
        wkst: wkst,
        count: count,
        until: until
    )
    let canonical = formatRule(rule)
    return canonical == s ? .ok(rule) : .refused("not canonical (want \"\(canonical)\")")
}

/// The canonical string: weekdays sorted and unique, WKST only where it applies (never Monday). Expects a valid `Rule`
/// (a non-empty `byDay`, fields in range).
public func formatRule(_ r: Rule) -> String {
    var sb = "FREQ=" + r.freq.token
    if r.interval > 1 { sb += ";INTERVAL=\(r.interval)" }
    if r.byDay != nil { sb += ";BYDAY=" + daysOf(r).map(\.code).joined(separator: ",") }
    if let nth = r.nth { sb += ";BYDAY=\(nth.n)\(nth.weekday.code)" }
    if let monthDay = r.monthDay { sb += ";BYMONTHDAY=\(monthDay)" }
    if let month = r.month { sb += ";BYMONTH=\(month)" }
    if wkstApplies(r) { sb += ";WKST=" + (r.wkst ?? .monday).code }
    if let count = r.count { sb += ";COUNT=\(count)" }
    if let until = r.until {
        let c = civilOfEpochDay(until)
        sb += ";UNTIL=" + pad4(c.year) + two(c.month) + two(c.day)
    }
    return sb
}

private func two(_ n: Int) -> String { n < 10 ? "0\(n)" : String(n) }

private func pad4(_ n: Int) -> String {
    let s = String(n)
    return s.count >= 4 ? s : String(repeating: "0", count: 4 - s.count) + s
}
