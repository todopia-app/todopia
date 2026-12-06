// A sample snapshot for the widget gallery, placeholders, previews and tests: a believable day around `now`.
public import Foundation
import TPCore
public import TPDesign
public import TPShared

extension WidgetSnapshot {
    /// Fourteen days from `now`'s day in `zone`, with all-day bars (one across three days), overlapping cards, a done
    /// card, a won't-do card and a repeating task's upcoming occurrence, in the `light` and `dark` themes.
    public nonisolated static func preview(
        now: Date = Date(), zone: TimeZone = .current, light: ThemeID = .light, dark: ThemeID = .dark,
        hour12: Bool = false
    ) -> WidgetSnapshot {
        let wall = wallClock(now, zone)
        let today = wall.day
        // The sample day centres on now, kept inside the day.
        let h = min(max(wall.minute / 60, 1), 18) * 60
        typealias Spec = (title: String, hue: ListHue, state: WidgetItem.State, priority: Int, start: Int, end: Int,
                          column: Int, columns: Int)
        func timed(_ day: Int, _ specs: [Spec], occurrence: Set<Int> = []) -> [WidgetItem] {
            specs.enumerated().map { index, s in
                let occ = occurrence.contains(index) ? isoOfEpochDay(day) : nil
                // A series' occurrences share their task.
                let id = occ == nil ? "preview-\(day - today)-\(index)" : "preview-series-\(s.title)"
                return WidgetItem(
                    id: occ.map { "\(id)@\($0)" } ?? id, taskId: id, occurrence: occ, title: s.title, hue: s.hue.key,
                    state: s.state, priority: s.priority, repeats: occ != nil, startMinute: s.start, endMinute: s.end,
                    column: s.column, columns: s.columns, firstDay: day, lastDay: day
                )
            }
        }
        func bar(_ id: String, _ title: String, hue: ListHue, lane: Int, from: Int, to: Int,
                 state: WidgetItem.State = .open) -> WidgetItem {
            WidgetItem(
                id: id, taskId: id, occurrence: nil, title: title, hue: hue.key, state: state, priority: 0, repeats: false,
                startMinute: 0, endMinute: 1440, column: lane, columns: 1, firstDay: from, lastDay: to
            )
        }
        let trip = (0...2).map { _ in bar("preview-trip", "Trip to Lisbon", hue: .blue, lane: 0, from: today, to: today + 2) }
        var days: [WidgetDay] = []
        for day in today..<(today + 14) {
            var allDay: [WidgetItem] = []
            var cards: [WidgetItem] = []
            switch day - today {
            case 0:
                allDay = [trip[0], bar("preview-rent", "Pay rent", hue: .amber, lane: 1, from: day, to: day, state: .done)]
                cards = timed(day, [
                    ("Plan the week", .green, .done, 2, h - 60, h - 15, 0, 1),
                    ("Team stand-up", .purple, .open, 0, h, h + 30, 0, 2),
                    ("Design review", .blue, .open, 3, h + 15, h + 75, 1, 2),
                    ("Call the bank", .neutral, .wontDo, 0, h + 90, h + 120, 0, 1),
                    ("Lunch with Sam", .orange, .open, 1, h + 150, h + 210, 0, 1),
                    ("Gym", .green, .open, 0, h + 270, h + 330, 0, 1),
                ])
            case 1:
                allDay = [trip[1]]
                cards = timed(day, [
                    ("Run", .green, .open, 0, 7 * 60, 7 * 60 + 45, 0, 1),
                    ("Dentist", .red, .open, 3, 9 * 60, 10 * 60, 0, 1),
                    ("Write the report", .pink, .open, 2, 11 * 60, 13 * 60, 0, 1),
                    ("Groceries", .neutral, .open, 0, 17 * 60 + 30, 18 * 60, 0, 1),
                ], occurrence: [0])
            case 2:
                allDay = [trip[2], bar("preview-birthday", "Mia's birthday", hue: .pink, lane: 1, from: day, to: day)]
                cards = timed(day, [
                    ("Flight home", .blue, .open, 0, 10 * 60, 12 * 60 + 30, 0, 1),
                    ("Unpack", .neutral, .open, 0, 15 * 60, 16 * 60, 0, 1),
                ])
            case 3:
                cards = timed(day, [
                    ("Yoga", .green, .open, 0, 8 * 60, 9 * 60, 0, 1),
                    ("Review the budget", .amber, .open, 2, 10 * 60, 11 * 60, 0, 1),
                ])
            default:
                if (day - today) % 3 == 1 {
                    cards = timed(day, [("Run", .green, .open, 0, 7 * 60, 7 * 60 + 45, 0, 1)], occurrence: [0])
                }
            }
            let counted = (allDay + cards).filter { $0.state != .wontDo }
            days.append(WidgetDay(
                epochDay: day, done: counted.count { $0.state == .done }, total: counted.count, allDay: allDay,
                timed: cards
            ))
        }
        return WidgetSnapshot(
            generatedAt: now, signedIn: true, timeZone: zone.identifier, hour12: hour12, weekStart: 1,
            highlightWeekends: true, lightTheme: WidgetTheme(themeID: light), darkTheme: WidgetTheme(themeID: dark),
            days: days
        )
    }
}
