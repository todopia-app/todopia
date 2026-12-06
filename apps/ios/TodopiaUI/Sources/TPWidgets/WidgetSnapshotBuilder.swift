// Port of apps/android/feature/appwidget/src/main/kotlin/com/todopia/feature/appwidget/WidgetWindow.kt (the window of
// items every widget of an update reads: dayItems and the virtual occurrences, own first) and of the item half of
// WidgetModel.kt (title, hue, priority, state, the day's ring). Android builds RemoteViews from the store; iOS widgets
// read only TPShared's `WidgetSnapshot` (ADR 0047 §8), so the app lays the window out once here: the cascade by the
// model's `layoutDay`, the lanes by `layoutHeader` over the window (the widget repacks them over the days it shows,
// keeping this order), the ring by `dayProgress`.
public import Foundation
import TPCore
public import TPDesign
public import TPModel
import TPProto
public import TPShared

public enum WidgetSnapshotBuilder {
    /// The days a snapshot holds from today: two weeks (the Calendar widget pages within them; a widget's day after the
    /// last waits for the app's next write, which a new day triggers).
    public static let windowDays = 14

    /// The snapshot of `reader` for the `days` days from `now`'s day in the device `zone`. `theme` is a TPDesign
    /// theme as the widgets carry it (TPWidgetsUI's `WidgetTheme(themeID:)`, the one mapping the previews use too);
    /// the snapshot holds the theme a light and a dark appearance resolve to (the same one under a Single theme).
    /// `untitled` is the title of a task without one.
    public static func build(
        _ reader: any PlannerReader,
        now: Date,
        zone: TimeZone,
        locale: Locale,
        days: Int = windowDays,
        untitled: String = "Untitled task",
        theme: (ThemeID) -> WidgetTheme
    ) -> WidgetSnapshot {
        let prefs = preferences(reader, locale)
        let today = wallClock(now, zone).day
        let from = today
        let to = today + max(1, days) - 1
        let own = dayItems(reader, from: from, to: to, zone: zone)
        let virtual = occurrenceItems(calendarSeries(reader), from: from, to: to, zone: zone) { localDay(now, $0) }
        let grid = own.grid + virtual.grid
        let header = mergeHeader([own.header, virtual.header])
        let lanes = Dictionary(
            layoutHeader(DayRange(from, to), header).lanes.map { ($0.id, $0.lane) }, uniquingKeysWith: { a, _ in a }
        )
        var looks = Looks(reader: reader, untitled: untitled)
        var cardsByDay: [EpochDay: [GridCard]] = [:]
        for card in grid { cardsByDay[card.day, default: []].append(card) }

        var out: [WidgetDay] = []
        out.reserveCapacity(to - from + 1)
        for day in from...to {
            let cards = cardsByDay[day] ?? []
            let columns = layoutDay(cards)
            let timed = cards.map { card -> WidgetItem in
                let place = columns[card.id] ?? ColumnPlacement(column: 0, columns: 1)
                return looks.item(
                    card.id, task: card.task, occ: card.occ, done: card.done, wontDo: card.wontDo,
                    start: card.startMin, end: card.endMin, column: place.column, columns: place.columns,
                    first: day, last: day
                )
            }.sorted(by: timedOrder)
            let allDay = header.filter { $0.from <= day && day <= $0.to }.map { bar in
                looks.item(
                    bar.id, task: bar.task, occ: bar.occ, done: bar.done, wontDo: bar.wontDo,
                    start: bar.from == day ? bar.startMin ?? 0 : 0, end: endOfDay, column: lanes[bar.id] ?? 0,
                    columns: 1, first: bar.from, last: bar.to
                )
            }.sorted { $0.column != $1.column ? $0.column < $1.column : SortKeys.compareCodeUnits($0.id, $1.id) < 0 }
            let progress = dayProgress(day, grid: cards, header: header)
            out.append(WidgetDay(
                epochDay: day, done: progress.done, total: progress.total, allDay: allDay, timed: timed
            ))
        }
        let choice = TPDesign.ThemeChoice(theme: prefs.theme.theme, light: prefs.theme.light, dark: prefs.theme.dark)
        return WidgetSnapshot(
            generatedAt: now,
            signedIn: true,
            timeZone: zone.identifier,
            hour12: prefs.hour12,
            weekStart: prefs.weekStart,
            highlightWeekends: prefs.highlightWeekends,
            lightTheme: theme(resolveTheme(choice, systemDark: false)),
            darkTheme: theme(resolveTheme(choice, systemDark: true)),
            days: out
        )
    }

    /// By start, longer first, then key (the calendar's order within a column; Kotlin's `TimedOrder`).
    static func timedOrder(_ a: WidgetItem, _ b: WidgetItem) -> Bool {
        if a.startMinute != b.startMinute { return a.startMinute < b.startMinute }
        if a.endMinute != b.endMinute { return a.endMinute > b.endMinute }
        return SortKeys.compareCodeUnits(a.id, b.id) < 0
    }

    /// A task's widget look, read once per task of a build.
    struct Looks {
        let reader: any PlannerReader
        let untitled: String
        private var cache: [String: Look] = [:]

        struct Look {
            let title: String
            let hue: String
            let priority: Int
            let repeats: Bool
        }

        init(reader: any PlannerReader, untitled: String) {
            self.reader = reader
            self.untitled = untitled
        }

        mutating func item(
            _ id: String, task: String, occ: String?, done: Bool, wontDo: Bool, start: Int, end: Int, column: Int,
            columns: Int, first: EpochDay, last: EpochDay
        ) -> WidgetItem {
            let look = look(task)
            return WidgetItem(
                id: id, taskId: task, occurrence: occ, title: look.title, hue: look.hue,
                state: wontDo ? .wontDo : done ? .done : .open, priority: look.priority, repeats: look.repeats,
                startMinute: start, endMinute: end, column: column, columns: columns, firstDay: first, lastDay: last
            )
        }

        private mutating func look(_ id: String) -> Look {
            if let hit = cache[id] { return hit }
            let t = reader.tasks[id]
            let raw = t?.title ?? ""
            // As Android's widgets: the title as typed (the synced Title case is the calendar's and the rows').
            let title = raw.allSatisfy(\.isWhitespace) ? untitled : raw
            let list = t.flatMap { reader.lists[$0.listID] }
            let made = Look(
                title: title,
                hue: hueOf(list?.color ?? "").id,
                priority: min(max(Int(t?.priority ?? 0), 0), 3),
                repeats: t.map { !$0.rrule.isEmpty && Series.of($0) != nil } ?? false
            )
            cache[id] = made
            return made
        }
    }
}
