// Port of apps/android/model/src/main/kotlin/com/todopia/model/calendar/DayProgress.kt
// web/src/lib/features/calendar/DayProgress.svelte (the counting and the quiet rule).
public import TPCore

/// A day's progress (UX polish 2026-11-19): the share of the day's tasks (cards and bars, virtual occurrences included)
/// that are done. A won't-do task counts in neither number; a day with no counted task has no ring; a day whose every
/// counted task is done is closed.
public struct DayProgress: Hashable, Sendable {
    public let done: Int
    public let total: Int

    public init(done: Int, total: Int) {
        self.done = done
        self.total = total
    }

    /// A ring is drawn at all.
    public var present: Bool { total > 0 }

    public var closed: Bool { total > 0 && done == total }

    /// The ring is hidden but mounted: nothing done yet (at 0 it read as a checkbox), or, with `todayOnly` on (the
    /// synced `day_progress_today_only`), a day that is not `isToday` and not yet closed.
    public func quiet(isToday: Bool, todayOnly: Bool) -> Bool { done == 0 || (todayOnly && !isToday && done < total) }
}

/// The progress of `day` over the items of a window: its cards and the bars covering it.
public func dayProgress(_ day: EpochDay, grid: [GridCard], header: [HeaderItem]) -> DayProgress {
    var done = 0
    var total = 0
    for i in grid where i.day == day && !i.wontDo {
        total += 1
        if i.done { done += 1 }
    }
    for i in header where day >= i.from && day <= i.to && !i.wontDo {
        total += 1
        if i.done { done += 1 }
    }
    return DayProgress(done: done, total: total)
}

/// `dayProgress` of every day of `range` in one pass, indexed from `range.from`.
public func dayProgresses(_ range: DayRange, grid: [GridCard], header: [HeaderItem]) -> [DayProgress] {
    let width = max(0, range.width)
    var done = [Int](repeating: 0, count: width)
    var total = [Int](repeating: 0, count: width)
    for i in grid where !i.wontDo && i.day >= range.from && i.day <= range.to {
        total[i.day - range.from] += 1
        if i.done { done[i.day - range.from] += 1 }
    }
    for i in header where !i.wontDo {
        let a = max(i.from, range.from)
        let b = min(i.to, range.to)
        if a > b { continue }
        for d in a...b {
            total[d - range.from] += 1
            if i.done { done[d - range.from] += 1 }
        }
    }
    return (0..<width).map { DayProgress(done: done[$0], total: total[$0]) }
}
