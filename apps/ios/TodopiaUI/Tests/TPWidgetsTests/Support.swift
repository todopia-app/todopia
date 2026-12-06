import Foundation
import TPCore
import TPShared
@testable import TPWidgetsUI

/// A fresh App Group directory, removed by `cleanUp`.
struct TempGroup {
    let directory: URL
    var group: AppGroup { AppGroup(directory: directory) }

    init() {
        directory = FileManager.default.temporaryDirectory
            .appendingPathComponent("tp-widgets-\(UUID().uuidString)", isDirectory: true)
    }

    func cleanUp() {
        try? FileManager.default.removeItem(at: directory)
    }
}

enum Fixture {
    static let zone = TimeZone(identifier: "Europe/Berlin") ?? .gmt
    /// Friday 27 November 2026, 10:20 in Berlin.
    static let now = atWallTime(epochDayOfCivil(2026, 11, 27), 10 * 60 + 20, zone)
    static var today: Int { localDay(now, zone) }

    static func snapshot(hour12: Bool = false) -> WidgetSnapshot {
        WidgetSnapshot.preview(now: now, zone: zone, hour12: hour12)
    }

    static func item(
        _ id: String, start: Int = 0, end: Int = 60, column: Int = 0, columns: Int = 1, state: WidgetItem.State = .open,
        day: Int = 0, hue: String = "blue"
    ) -> WidgetItem {
        WidgetItem(
            id: id, taskId: id, occurrence: nil, title: id, hue: hue, state: state, priority: 0, repeats: false,
            startMinute: start, endMinute: end, column: column, columns: columns, firstDay: day, lastDay: day
        )
    }

    static func day(_ epochDay: Int, allDay: [WidgetItem] = [], timed: [WidgetItem] = []) -> WidgetDay {
        WidgetDay(epochDay: epochDay, done: 0, total: allDay.count + timed.count, allDay: allDay, timed: timed)
    }
}
