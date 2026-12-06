// Port of apps/android/model/src/main/kotlin/com/todopia/model/calendar/Placement.kt
// web/src/lib/model/calendar.ts (boundsOf, placeTimed, startMsOf, endMsOf). The file is named TimedPlacement: the
// target already holds Placement/Placement.swift (a module's file names must be unique).
//
// Timed placement works in epoch milliseconds and the minutes of the shown zone's wall clock. A day is 24 h unless a
// DST change falls in it (`flat`): then the wall clock is not the elapsed time since local midnight and the zone
// answers.
import Foundation
import TPCore

let msPerMinute: Int64 = 60_000

/// The card's minimum height in minutes: layout packs a shorter task as this long (and the card is drawn so).
public let minPackMin = 15

/// One local day of a zone: its first and its end millisecond, and whether it is 24 h long (no DST change).
struct DayBounds {
    let start: Int64
    let end: Int64
    let flat: Bool
}

/// `DayBounds` of the days of one zone, made once per day of a window.
struct BoundsCache {
    let zone: TimeZone
    private var days: [EpochDay: DayBounds] = [:]

    init(_ zone: TimeZone) { self.zone = zone }

    mutating func of(_ day: EpochDay) -> DayBounds {
        if let hit = days[day] { return hit }
        let start = Instants.millis(atWallTime(day, 0, zone))
        let end = Instants.millis(atWallTime(day + 1, 0, zone))
        let b = DayBounds(start: start, end: end, flat: end - start == 24 * 60 * msPerMinute)
        days[day] = b
        return b
    }
}

/// Where a timed `[start, end)` sits on a day.
enum Placed: Equatable {
    /// A card inside the day, in wall minutes.
    case card(startMin: Int, endMin: Int)

    /// A bar: the task crosses a local midnight (the wall days of its first and last millisecond).
    case bar(from: EpochDay, to: EpochDay, startMin: Int)
}

/// Whole milliseconds, rounded down; the instants of a task are minute-aligned in practice.
func startMsOf(_ i: Date) -> Int64 { Instants.millis(i) }

/// Whole milliseconds, rounded up, so an end 1 µs past midnight is not an end at midnight; never before `startMs`.
func endMsOf(_ i: Date?, _ startMs: Int64) -> Int64 {
    guard let i else { return startMs }
    let us = Instants.micros(i)
    let ms = us >= 0 ? (us + 999) / 1000 : -((-us) / 1000)
    return max(startMs, ms)
}

@inline(__always)
private func wall(_ ms: Int64, _ zone: TimeZone) -> WallClock {
    wallClock(Instants.date(micros: ms * 1000), zone)
}

@inline(__always)
private func floorDiv64(_ a: Int64, _ b: Int64) -> Int64 {
    let q = a / b
    return (a % b != 0 && (a < 0) != (b < 0)) ? q - 1 : q
}

/// Where a timed `[start, end)` (ms) sits on the day `b` of `zone`: a card inside the day (wall minutes), a bar when it
/// crosses a local midnight, or nil when it does not meet the day (a zero-length one counts as one millisecond long).
func placeTimed(_ start: Int64, _ end: Int64, _ b: DayBounds, _ zone: TimeZone) -> Placed? {
    if start >= b.end || max(end, start + 1) <= b.start { return nil }
    if start >= b.start && end <= b.end {
        let startMin = b.flat ? Int(floorDiv64(start - b.start, msPerMinute)) : wall(start, zone).minute
        let endMin: Int
        if end <= start {
            endMin = startMin
        } else {
            let raw = b.flat ? -Int(floorDiv64(-(end - b.start), msPerMinute)) : wall(end - 1, zone).minute + 1
            endMin = max(startMin, raw)
        }
        return .card(startMin: startMin, endMin: endMin)
    }
    let first = wall(start, zone)
    let last = end > start ? wall(end - 1, zone) : first
    return .bar(from: first.day, to: max(first.day, last.day), startMin: first.minute)
}

/// Places `[startMs, endMs)` on the days `from`...`to` of `zone` it meets, handing each placement to `out`: one card on
/// the one day it sits in, or one bar (the same on every day it covers) on the first day of the window it meets.
func placeAcross(
    _ startMs: Int64,
    _ endMs: Int64,
    _ from: EpochDay,
    _ to: EpochDay,
    _ zone: TimeZone,
    _ bounds: inout BoundsCache,
    _ out: (EpochDay, Placed) -> Void
) {
    let firstDay = wall(startMs, zone).day
    let lastDay = wall(max(endMs, startMs + 1) - 1, zone).day
    var d = max(firstDay, from)
    let last = min(lastDay, to)
    while d <= last {
        if let p = placeTimed(startMs, endMs, bounds.of(d), zone) {
            out(d, p)
            if case .bar = p { return }
        }
        d += 1
    }
}
