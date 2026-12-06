// Port of apps/android/model/src/main/kotlin/com/todopia/model/recurrence/Expand.kt
// web/src/lib/model/recurrence.ts (matches, nextDate, addInterval) and server/internal/planner/recurrence/expand.go
// (Matches, Next, AddInterval).
//
// Epoch days (Int, days since 1970-01-01 on the series' wall clock) in and out, integer arithmetic over TPCore's civil
// helpers, so the calendar expands every series without a date object. Both sides (web, server) are bound by
// proto/testdata/recurrence/expand.json, as is this port.
public import TPCore

/// Give up after this many periods (only 29 Feb with a large interval or a far UNTIL gets near it).
public let maxPeriods = 1000

// A rule without its BY parts takes them from the anchor, as RFC 5545 takes them from DTSTART: weekly on the anchor's
// weekday, monthly on its day, yearly on its month and day.

extension Rule {
    fileprivate var wkstValue: Int { wkst?.rawValue ?? 1 }

    /// The rule's date in a month (epoch day of the 1st, its length), nil when the month has none.
    fileprivate func dayInMonth(_ first: EpochDay, _ dim: Int, _ anchorDay: Int) -> EpochDay? {
        if let nth {
            let weekday = nth.weekday.rawValue
            if nth.n > 0 { return first + floorMod(weekday - weekdayOfEpochDay(first), 7) + (nth.n - 1) * 7 }
            let last = first + dim - 1
            return last - floorMod(weekdayOfEpochDay(last) - weekday, 7)
        }
        let md = monthDay ?? anchorDay
        if md == -1 { return first + dim - 1 }
        return md <= dim ? first + md - 1 : nil
    }
}

/// The epoch day of the first day of `n`'s week, weeks starting on `wkst`.
private func weekStart(_ n: EpochDay, _ wkst: Int) -> EpochDay { n - floorMod(weekdayOfEpochDay(n) - wkst, 7) }

/// Whether `day` is a date of the rule whose phase is anchored at `anchor` (COUNT / UNTIL / exdates ignored).
public func matches(_ r: Rule, anchor: EpochDay, day: EpochDay) -> Bool {
    switch r.freq {
    case .daily:
        return floorMod(day - anchor, r.interval) == 0
    case .weekly:
        let wd = weekdayOfEpochDay(day)
        let ok = r.byDay.map { days in days.contains { $0.rawValue == wd } } ?? (wd == weekdayOfEpochDay(anchor))
        return ok && floorMod((weekStart(day, r.wkstValue) - weekStart(anchor, r.wkstValue)) / 7, r.interval) == 0
    case .monthly:
        let c = civilOfEpochDay(day)
        let a = civilOfEpochDay(anchor)
        return floorMod(c.year * 12 + c.month - (a.year * 12 + a.month), r.interval) == 0
            && r.dayInMonth(day - c.day + 1, daysInMonth(c.year, c.month), a.day) == day
    case .yearly:
        let c = civilOfEpochDay(day)
        let a = civilOfEpochDay(anchor)
        return floorMod(c.year - a.year, r.interval) == 0 && c.month == (r.month ?? a.month)
            && c.day == (r.monthDay ?? a.day)
    }
}

/// The first rule date strictly after `after` (phase anchored at `anchor`, UNTIL applied, COUNT and exdates ignored);
/// nil when none. Steps by periods (days, weeks, months, years by the interval), checking each period's candidates;
/// gives up after `maxPeriods` periods.
public func nextDate(_ r: Rule, anchor: EpochDay, after: EpochDay) -> EpochDay? {
    let until = r.until ?? Int.max
    let iv = r.interval
    func within(_ d: EpochDay) -> EpochDay? { d <= until ? d : nil }
    switch r.freq {
    case .daily:
        return within(after + 1 + floorMod(anchor - after - 1, iv))
    case .weekly:
        let wkst = r.wkstValue
        // Offsets from the week's first day, as a bit set, scanned in week order.
        var offsets = 0
        if let byDay = r.byDay {
            for d in byDay { offsets |= 1 << floorMod(d.rawValue - wkst, 7) }
        } else {
            offsets = 1 << floorMod(weekdayOfEpochDay(anchor) - wkst, 7)
        }
        var w = weekStart(after + 1, wkst)
        w += floorMod(weekStart(anchor, wkst) - w, 7 * iv)
        var i = 0
        while i < maxPeriods && w <= until {
            for o in 0..<7 where offsets & (1 << o) != 0 && w + o > after { return within(w + o) }
            i += 1
            w += 7 * iv
        }
        return nil
    case .monthly:
        let a = civilOfEpochDay(anchor)
        let c = civilOfEpochDay(after)
        var mi = c.year * 12 + c.month - 1
        mi += floorMod(a.year * 12 + a.month - 1 - mi, iv)
        for _ in 0..<maxPeriods {
            let year = floorDiv(mi, 12)
            let month = mi - year * 12 + 1
            let first = epochDayOfCivil(year, month, 1)
            if first > until { return nil }
            if let d = r.dayInMonth(first, daysInMonth(year, month), a.day), d > after { return within(d) }
            mi += iv
        }
        return nil
    case .yearly:
        let a = civilOfEpochDay(anchor)
        let month = r.month ?? a.month
        let md = r.monthDay ?? a.day
        // Years are compared with UNTIL's year, so a period that has no date costs no epoch day.
        let untilYear = r.until.map { civilOfEpochDay($0).year } ?? Int.max
        var year = civilOfEpochDay(after).year
        year += floorMod(a.year - year, iv)
        var i = 0
        while i < maxPeriods && year <= untilYear {
            if md <= daysInMonth(year, month) { // 29 February in a common year has no date
                let d = epochDayOfCivil(year, month, md)
                if d > after { return within(d) }
            }
            i += 1
            year += iv
        }
        return nil
    }
}

/// The completion-mode next start: `day` plus the interval, months / years clamped to the month's end.
public func addInterval(_ r: Rule, _ day: EpochDay) -> EpochDay {
    switch r.freq {
    case .daily:
        return day + r.interval
    case .weekly:
        return day + 7 * r.interval
    case .monthly, .yearly:
        let c = civilOfEpochDay(day)
        let mi = c.year * 12 + c.month - 1 + (r.freq == .monthly ? r.interval : 12 * r.interval)
        let year = floorDiv(mi, 12)
        let month = mi - year * 12 + 1
        return epochDayOfCivil(year, month, min(c.day, daysInMonth(year, month)))
    }
}
