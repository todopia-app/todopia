// Port of apps/android/core/src/main/kotlin/com/todopia/core/Wall.kt (web/src/lib/core/time.ts: atWallTime,
// localDay, minuteOfDay, wallClock, isZoneName; server/internal/planner/series/wall.go: AtWall).
public import Foundation

/// Zones by IANA name as the server accepts them (Go's `time.LoadLocation` knows the name): never "Local", an offset
/// such as "+01:00", "Z", a `UTC+1` form or an empty id, and a region this device's tzdata knows. Cached by name: the
/// calendar and the reminders ask for a zone per timed task per revision, and the tzdata does not change while the
/// process runs.
public enum Zones {
    private static let lock = NSLock()
    nonisolated(unsafe) private static var cache: [String: TimeZone?] = [:]
    private static let cacheMax = 512
    private static let known: Set<String> = Set(TimeZone.knownTimeZoneIdentifiers)

    /// The zone a stored `tz` / `user_settings.timezone` names, or nil.
    public static func zone(named name: String) -> TimeZone? {
        if let hit = lock.withLock({ cache[name] }) { return hit }
        let zone = resolve(name)
        lock.withLock {
            // Names come from synced rows (a handful of zones): a flood of garbage names only starts the cache over.
            if cache.count >= cacheMax { cache.removeAll(keepingCapacity: true) }
            cache[name] = .some(zone)
        }
        return zone
    }

    /// Whether `name` is a zone the server accepts for `user_settings.timezone`.
    public static func isZoneName(_ name: String) -> Bool { zone(named: name) != nil }

    /// The tzdata's zone names without a `/` (its `backward` links and the old POSIX-style zones), which Go and Java
    /// accept and Foundation's list mostly lacks. Abbreviations that are not tzdata names (`PST`, `CEST`) are not here.
    static let slashFree: Set<String> = [
        "CET", "CST6CDT", "Cuba", "EET", "EST", "EST5EDT", "Egypt", "Eire", "GB", "GB-Eire", "GMT", "GMT+0", "GMT-0",
        "GMT0", "Greenwich", "HST", "Hongkong", "Iceland", "Iran", "Israel", "Jamaica", "Japan", "Kwajalein", "Libya",
        "MET", "MST", "MST7MDT", "NZ", "NZ-CHAT", "Navajo", "PRC", "PST8PDT", "Poland", "Portugal", "ROC", "ROK",
        "Singapore", "Turkey", "UCT", "UTC", "Universal", "W-SU", "WET", "Zulu",
    ]

    /// Foundation's `knownTimeZoneIdentifiers` lists some zones by their legacy names only (`Asia/Calcutta`, not
    /// `Asia/Kolkata`), while `TimeZone(identifier:)` also takes abbreviations (`PST`) and offsets (`GMT+1`) that the
    /// server refuses. A name is a zone when the list has it, when it is one of the tzdata's slash-free names, or when it
    /// is a region name (with a `/`) that Foundation resolves under the same spelling.
    private static func resolve(_ name: String) -> TimeZone? {
        guard name != "Local", matchesIanaGrammar(name), let zone = TimeZone(identifier: name) else { return nil }
        if known.contains(name) || slashFree.contains(name) { return zone }
        return name.contains("/") && zone.identifier == name ? zone : nil
    }

    private static func matchesIanaGrammar(_ s: String) -> Bool {
        let u = Array(s.utf8)
        guard let first = u.first, isLetter(first) else { return false }
        var segmentStart = 0
        for (i, c) in u.enumerated() {
            if c == UInt8(ascii: "/") {
                if i == segmentStart || i == u.count - 1 { return false }
                segmentStart = i + 1
            } else if !(isLetter(c) || (UInt8(ascii: "0")...UInt8(ascii: "9")).contains(c)
                || c == UInt8(ascii: "_") || c == UInt8(ascii: "+") || c == UInt8(ascii: "-")) {
                return false
            }
        }
        return true
    }

    private static func isLetter(_ c: UInt8) -> Bool {
        (UInt8(ascii: "A")...UInt8(ascii: "Z")).contains(c) || (UInt8(ascii: "a")...UInt8(ascii: "z")).contains(c)
    }
}

/// The wall clock of a zone at an instant: the epoch day and the minute of that day (0-1439).
public struct WallClock: Hashable, Sendable {
    public let day: EpochDay
    public let minute: Int

    public init(day: EpochDay, minute: Int) {
        self.day = day
        self.minute = minute
    }
}

@inline(__always) private func floorDivSeconds(_ a: Int, _ b: Int) -> Int {
    let q = a / b
    return (a % b != 0 && (a < 0) != (b < 0)) ? q - 1 : q
}

/// The wall clock of `zone` at `instant`.
public func wallClock(_ instant: Date, _ zone: TimeZone) -> WallClock {
    let utc = Int((instant.timeIntervalSince1970).rounded(.down))
    let local = utc + zone.secondsFromGMT(for: instant)
    let day = floorDivSeconds(local, 86_400)
    let second = local - day * 86_400
    return WallClock(day: day, minute: second / 60)
}

/// The calendar day of an instant on the wall clock of `zone`.
public func localDay(_ instant: Date, _ zone: TimeZone) -> EpochDay { wallClock(instant, zone).day }

/// Minutes since local midnight on the wall clock of `zone`, 0-1439.
public func minuteOfDay(_ instant: Date, _ zone: TimeZone) -> Int { wallClock(instant, zone).minute }

/// The instant at which the wall clock of `zone` shows `minute` (0-1440) on `day`. A time in a spring-forward gap
/// moves forward by the gap's length, a repeated one takes the earlier instant (Temporal's `"compatible"`,
/// `ZonedDateTime.ofLocal` without a preferred offset).
public func atWallTime(_ day: EpochDay, _ minute: Int, _ zone: TimeZone) -> Date {
    let wall = day * 86_400 + minute * 60 // the wall time read as if it were UTC
    let offsetBefore = zone.secondsFromGMT(for: Date(timeIntervalSince1970: TimeInterval(wall - 86_400)))
    let offsetAfter = zone.secondsFromGMT(for: Date(timeIntervalSince1970: TimeInterval(wall + 86_400)))
    func valid(_ t: Int) -> Bool { t + zone.secondsFromGMT(for: Date(timeIntervalSince1970: TimeInterval(t))) == wall }
    let early = wall - max(offsetBefore, offsetAfter)
    let late = wall - min(offsetBefore, offsetAfter)
    let candidates = [early, late].filter(valid)
    if let first = candidates.min() { return Date(timeIntervalSince1970: TimeInterval(first)) }
    // Unless a transition sits within a day on either side, one of the two offsets is the answer; with no candidate the
    // wall time is in a gap: the instant read with the offset before the gap (the wall clock then shows the time
    // moved forward by the gap's length).
    if offsetBefore == offsetAfter {
        // Two transitions within the two days around the time (rare): search the offsets at the hour marks.
        for probe in stride(from: -86_400, through: 86_400, by: 3600) {
            let o = zone.secondsFromGMT(for: Date(timeIntervalSince1970: TimeInterval(wall + probe)))
            if valid(wall - o) { return Date(timeIntervalSince1970: TimeInterval(wall - o)) }
        }
    }
    return Date(timeIntervalSince1970: TimeInterval(wall - offsetBefore))
}
