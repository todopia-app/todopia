// When a widget's timeline has entries (spec §8): on every hour of the snapshot's zone and at its midnight, so the now
// line and "from the hour before now" stay right while the app is not running.
public import Foundation
import TPCore

public nonisolated enum WidgetTimeline {
    /// How far ahead a timeline reaches; WidgetKit asks for the next one after its last entry.
    public static let horizonHours = 24

    /// `now`, then every whole hour of `zone`'s wall clock for `hours` hours (midnight included: it is the hour 0). A
    /// wall hour skipped by a daylight-saving gap lands on the instant after the gap; a repeated one is listed once.
    public static func entryDates(from now: Date, zone: TimeZone, hours: Int = horizonHours) -> [Date] {
        let wall = wallClock(now, zone)
        let hourStart = wall.minute / 60 * 60
        var dates = [now]
        for step in 1...max(1, hours) {
            let total = hourStart + step * 60
            let day = wall.day + total / 1440
            let date = atWallTime(day, total % 1440, zone)
            if let last = dates.last, date > last { dates.append(date) }
        }
        return dates
    }

    /// The next local midnight of `zone` after `now` (when the day's content changes).
    public static func nextMidnight(after now: Date, zone: TimeZone) -> Date {
        atWallTime(localDay(now, zone) + 1, 0, zone)
    }
}
