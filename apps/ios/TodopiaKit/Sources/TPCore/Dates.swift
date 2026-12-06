// Port of apps/android/core/src/main/kotlin/com/todopia/core/Dates.kt (web/src/lib/core/time.ts, the civil-date
// helpers). Days from civil and its inverse are integer arithmetic of the proleptic Gregorian calendar (H. Hinnant's
// algorithms), so a conversion allocates nothing: the calendar layout converts per task per frame and the recurrence
// expands rules on them. Epoch days are `Int` (days since 1970-01-01), as the web's numbers.

/// Days since 1970-01-01.
public typealias EpochDay = Int

/// A civil date; `month` 1-12.
public struct Civil: Hashable, Sendable {
    public let year: Int
    public let month: Int
    public let day: Int

    public init(year: Int, month: Int, day: Int) {
        self.year = year
        self.month = month
        self.day = day
    }
}

@inline(__always) private func floorDiv(_ a: Int, _ b: Int) -> Int {
    let q = a / b
    return (a % b != 0 && (a < 0) != (b < 0)) ? q - 1 : q
}

@inline(__always) private func floorMod(_ a: Int, _ b: Int) -> Int {
    let r = a % b
    return (r != 0 && (r < 0) != (b < 0)) ? r + b : r
}

/// The epoch day of a civil date. No validation: the day is linear, so day 0 is the last day of the previous month
/// and day 32 runs into the next one.
public func epochDayOfCivil(_ year: Int, _ month: Int, _ day: Int) -> EpochDay {
    let y = month <= 2 ? year - 1 : year
    let era = floorDiv(y, 400)
    let yoe = y - era * 400
    let doy = (153 * (month + (month > 2 ? -3 : 9)) + 2) / 5 + day - 1
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy
    return era * 146_097 + doe - 719_468
}

/// The civil date of an epoch day.
public func civilOfEpochDay(_ n: EpochDay) -> Civil {
    let z = n + 719_468
    let era = floorDiv(z, 146_097)
    let doe = z - era * 146_097
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146_096) / 365
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100)
    let mp = (5 * doy + 2) / 153
    let day = doy - (153 * mp + 2) / 5 + 1
    let month = mp < 10 ? mp + 3 : mp - 9
    return Civil(year: yoe + era * 400 + (month <= 2 ? 1 : 0), month: month, day: day)
}

/// The year of an epoch day.
public func yearOfEpochDay(_ n: EpochDay) -> Int { civilOfEpochDay(n).year }

/// The ISO weekday (1 Monday ... 7 Sunday) of an epoch day; 1970-01-01 is a Thursday (4).
public func weekdayOfEpochDay(_ n: EpochDay) -> Int { floorMod(n + 3, 7) + 1 }

private let monthDays = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]

/// The number of days of a month (1-12) of the proleptic Gregorian calendar.
public func daysInMonth(_ year: Int, _ month: Int) -> Int {
    if month != 2 { return monthDays[month - 1] }
    return (year % 4 == 0 && (year % 100 != 0 || year % 400 == 0)) ? 29 : 28
}

@inline(__always) private func appendTwo(_ out: inout [UInt8], _ n: Int) {
    out.append(UInt8(ascii: "0") + UInt8(n / 10))
    out.append(UInt8(ascii: "0") + UInt8(n % 10))
}

/// `YYYY-MM-DD` of an epoch day (years 0-9999; another year keeps all its digits, as the Kotlin and web do).
public func isoOfEpochDay(_ n: EpochDay) -> String {
    let c = civilOfEpochDay(n)
    var out = [UInt8]()
    out.reserveCapacity(10)
    if (0...9999).contains(c.year) {
        appendTwo(&out, c.year / 100)
        appendTwo(&out, c.year % 100)
    } else {
        out.append(contentsOf: Array(String(c.year).utf8))
    }
    out.append(UInt8(ascii: "-"))
    appendTwo(&out, c.month)
    out.append(UInt8(ascii: "-"))
    appendTwo(&out, c.day)
    return String(decoding: out, as: UTF8.self)
}

/// The epoch day of a real `YYYY-MM-DD` date; nil when `s` is not one (`2026-02-31` is not March 3rd).
public func epochDayOfIso(_ s: String) -> EpochDay? {
    let u = Array(s.utf8)
    guard u.count == 10, u[4] == UInt8(ascii: "-"), u[7] == UInt8(ascii: "-") else { return nil }
    func digits(_ from: Int, _ to: Int) -> Int {
        var v = 0
        for i in from..<to {
            let d = Int(u[i]) - Int(UInt8(ascii: "0"))
            guard (0...9).contains(d) else { return -1 }
            v = v * 10 + d
        }
        return v
    }
    let year = digits(0, 4)
    let month = digits(5, 7)
    let day = digits(8, 10)
    guard year >= 0, month >= 1, month <= 12, day >= 1 else { return nil }
    let n = epochDayOfCivil(year, month, day)
    let c = civilOfEpochDay(n)
    return (c.year == year && c.month == month && c.day == day) ? n : nil
}

/// `epochDayOfIso` or an error (the web's `parseIsoDate` throws `RangeError`).
public func requireEpochDayOfIso(_ s: String) throws(DateError) -> EpochDay {
    guard let n = epochDayOfIso(s) else { throw .invalidIsoDate(s) }
    return n
}

/// A malformed civil date.
public enum DateError: Error, Equatable, Sendable {
    case invalidIsoDate(String)
}
