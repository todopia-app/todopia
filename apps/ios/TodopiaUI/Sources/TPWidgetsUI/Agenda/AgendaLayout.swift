// The Agenda widget's content as a pure function of the snapshot (spec §8; the iOS twin of the Day / Days widgets of
// apps/android/feature/appwidget/src/main/kotlin/com/todopia/feature/appwidget/WidgetModel.kt): today on a small and a
// medium widget, today and the next days on a large one; all-day items first, then timed ones by start.
public import CoreGraphics
public import Foundation
import TPCore
public import TPShared

/// The three sizes of the Agenda widget.
public nonisolated enum AgendaSize: String, Sendable, CaseIterable {
    case small, medium, large
}

public nonisolated struct AgendaContent: Sendable, Equatable {
    public struct Row: Sendable, Equatable, Identifiable {
        public let item: WidgetItem
        public let day: Int
        public let title: String
        /// The time range of a timed item; nil for an all-day one.
        public let time: String?
        public var id: String { "\(day)|\(item.id)" }
    }

    public struct Section: Sendable, Equatable, Identifiable {
        public let day: Int
        /// "Today", "Tomorrow", or "Sun 29 Nov".
        public let title: String
        /// "Fri 27 Nov".
        public let date: String
        /// "FRI" and "27" for the date block.
        public let weekday: String
        public let number: String
        public let done: Int
        public let total: Int
        public let rows: [Row]
        /// Rows that did not fit ("+N more").
        public let hidden: Int
        public var id: Int { day }
    }

    public let size: AgendaSize
    public let today: Int
    /// Today first (always, empty or not), then the next days that have items, as many as fit.
    public let sections: [Section]

    /// Nothing at all today: "Nothing planned" and the ＋.
    public var isEmpty: Bool { sections.first?.rows.isEmpty ?? true }
}

public nonisolated enum AgendaLayout {
    /// The days a large widget looks ahead, today included.
    public static let largeDays = 7

    /// A day's items as the agenda lists them: the header bars in lane order, then the timed cards by start, longer
    /// first, then id (Android's `WidgetWindow.entries`).
    public static func items(of day: WidgetDay) -> [WidgetItem] {
        let timed = day.timed.sorted {
            ($0.startMinute, -$0.endMinute, $0.id) < ($1.startMinute, -$1.endMinute, $1.id)
        }
        return day.allDay.sorted { ($0.column, $0.id) < ($1.column, $1.id) } + timed
    }

    /// A row's height at the default text size: two lines (title, time) on a small widget, one elsewhere. A later
    /// day's title line and the "+N more" line take one row each.
    public static func rowHeight(_ size: AgendaSize) -> CGFloat {
        size == .small ? 30 : 20
    }

    /// The header above the rows: the date block on a small widget, the title row on a large one (a medium widget
    /// keeps its date beside the list).
    public static func headerHeight(_ size: AgendaSize) -> CGFloat {
        switch size {
        case .small: 40
        case .medium: 0
        case .large: 46
        }
    }

    /// The system's content margins of a widget, top and bottom together.
    static let verticalMargins: CGFloat = 32

    /// The rows a widget of `size`, `height` points tall, holds below its header (one is a "+N more" when needed).
    public static func capacity(size: AgendaSize, height: CGFloat, scale: CGFloat = 1) -> Int {
        let room = height - verticalMargins - headerHeight(size) * scale
        let row = rowHeight(size) * scale
        guard room.isFinite, row > 0, room > 0 else { return 1 }
        return max(1, Int(room / row))
    }

    public static func content(
        snapshot: WidgetSnapshot, now: Date, size: AgendaSize, height: CGFloat, locale: Locale, scale: CGFloat = 1
    ) -> AgendaContent {
        let zone = Zones.zone(named: snapshot.timeZone) ?? TimeZone.current
        let today = localDay(now, zone)
        var budget = capacity(size: size, height: height, scale: scale)
        var sections: [AgendaContent.Section] = []
        let days = size == .large ? largeDays : 1
        for day in today..<(today + days) {
            let source = snapshot.day(day)
            let items = source.map(items(of:)) ?? []
            if day != today {
                // A later day costs its title line, and an empty one is left out.
                guard !items.isEmpty, budget >= 2 else { continue }
                budget -= 1
            }
            let fits = items.count <= budget ? items.count : max(0, budget - 1)
            let rows = items.prefix(fits).map { item in
                AgendaContent.Row(
                    item: item, day: day, title: WidgetText.title(item.title),
                    time: source?.timed.contains(where: { $0.id == item.id }) == true
                        ? WidgetText.timeRange(item.startMinute, item.endMinute, hour12: snapshot.hour12) : nil
                )
            }
            let hidden = items.count - rows.count
            budget -= rows.count + (hidden > 0 ? 1 : 0)
            sections.append(AgendaContent.Section(
                day: day, title: dayTitle(day, today: today, locale: locale), date: formatDay(day, .chip, locale),
                weekday: formatWeekday(weekdayOfEpochDay(day), locale).uppercased(with: locale),
                number: String(civilOfEpochDay(day).day), done: source?.done ?? 0, total: source?.total ?? 0,
                rows: Array(rows), hidden: hidden
            ))
            if hidden > 0 || budget <= 0 { break }
        }
        return AgendaContent(size: size, today: today, sections: sections)
    }

    /// "Today", "Tomorrow", or the day as a chip ("Sun 29 Nov").
    public static func dayTitle(_ day: Int, today: Int, locale: Locale) -> String {
        switch day - today {
        case 0: String(localized: "Today")
        case 1: String(localized: "Tomorrow")
        default: formatDay(day, .chip, locale)
        }
    }
}
