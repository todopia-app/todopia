// The Calendar widget's content as a pure function of the snapshot (spec §8; the iOS twin of
// apps/android/feature/appwidget/src/main/kotlin/com/todopia/feature/appwidget/CalendarModel.kt and HourBands.kt). A
// SwiftUI widget can place anything anywhere, so the grid is one fixed window of whole hours instead of Android's
// scrolling hour bands: it starts at the hour before now when today is shown, else at the first card's hour but no later
// than 8:00, and holds as many hours as fit the widget's height.
public import CoreGraphics
public import Foundation
import TPCore
public import TPShared

/// The sizes of the grid, in points at the default text size (`scale` 1); text-bound sizes grow with Dynamic Type.
public nonisolated struct CalendarMetrics: Sendable, Equatable {
    public let scale: CGFloat
    public var top: CGFloat { 11 }
    public var leading: CGFloat { 12 }
    public var trailing: CGFloat { 12 }
    public var bottom: CGFloat { 6 }
    public var headerHeight: CGFloat { (22 * scale).rounded() }
    public var dateRowHeight: CGFloat { (20 * scale).rounded() }
    public var laneHeight: CGFloat { (16 * scale).rounded() }
    public var laneGap: CGFloat { 2 }
    /// Room above the first hour line for its label.
    public var gridTopInset: CGFloat { (6 * scale).rounded() }
    /// The hour height the window aims at; the hour count is the nearest whole number that fills the grid.
    public var targetHourHeight: CGFloat { 30 * scale }

    public init(scale: CGFloat = 1) { self.scale = scale }

    /// The hour gutter: wide enough for "13:00" or "11 AM" at the label's size.
    public func gutter(hour12: Bool) -> CGFloat { ((hour12 ? 35 : 34) * scale).rounded() }
}

/// How much of a card's text its height holds (the web's "short cards fit their line or show none").
public nonisolated enum CardFit: Sendable, Equatable {
    /// A coloured sliver only.
    case none
    case title
    /// The title on up to `titleLines` lines, the time range under it.
    case titleAndTime(titleLines: Int)

    /// The fit of a card `height` points tall.
    public static func of(height: CGFloat, scale: CGFloat = 1) -> CardFit {
        let titleLine = 13 * scale
        let timeLine = 12 * scale
        let padding: CGFloat = 3
        if height < 11 * scale { return .none }
        if height < padding + titleLine + timeLine { return .title }
        return .titleAndTime(titleLines: min(3, max(1, Int((height - padding - timeLine) / titleLine))))
    }
}

/// The Calendar widget's laid-out content: everything the view draws, in points from the content's top-left.
public nonisolated struct CalendarContent: Sendable, Equatable {
    public struct Column: Sendable, Equatable {
        public let day: Int
        public let weekday: String
        public let number: String
        public let isToday: Bool
        public let isWeekend: Bool
        /// The cards in drawing order (later cascade columns on top).
        public let cards: [PlacedCard]
        /// Open cards below the window (a "+N" at the column's foot).
        public let later: Int
        /// VoiceOver's name of the day ("Fri 27 Nov").
        public let label: String
    }

    public struct PlacedCard: Sendable, Equatable, Identifiable {
        public let item: WidgetItem
        public let title: String
        /// "9:00–10:30", or "9–10:30 AM" on a 12-hour clock.
        public let time: String
        /// In the column's grid space (0 is the grid's top).
        public let frame: CGRect
        public let fit: CardFit
        public var id: String { item.id }
    }

    public let metrics: CalendarMetrics
    /// The month span of the shown days ("November 2026", "November – December 2026").
    public let title: String
    public let firstDay: Int
    public let dayCount: Int
    /// Days from today the widget is paged (0: it starts today).
    public let offset: Int
    public let hour12: Bool
    public let columns: [Column]
    public let lanes: LaneLayout
    /// The whole hours shown, the first at the grid's top.
    public let hours: Range<Int>
    public let hourLabels: [String]
    public let hourHeight: CGFloat
    /// The now line's distance from the grid's top in today's column (nil: today is not shown or now is outside).
    public let nowY: CGFloat?
    public let todayColumn: Int?

    // Geometry, in points from the content's top-left (the widget minus the metrics' padding).
    public let contentSize: CGSize
    public let gutter: CGFloat
    public let columnWidth: CGFloat
    public let lanesTop: CGFloat
    public let gridTop: CGFloat
    public let gridHeight: CGFloat
}

/// Header bars placed in lanes over the shown days, with the "+N" of what does not fit (Android's `lanesOf`).
public nonisolated struct LaneLayout: Sendable, Equatable {
    public struct Bar: Sendable, Equatable, Identifiable {
        public let item: WidgetItem
        public let lane: Int
        public let startColumn: Int
        public let span: Int
        public var id: String { item.id }
    }

    public struct More: Sendable, Equatable {
        public let column: Int
        public let count: Int
    }

    public let bars: [Bar]
    /// Columns whose hidden bars are counted, in the last shown lane.
    public let more: [More]
    /// The lanes shown (0 when the shown days have no bars).
    public let laneCount: Int

    public static let empty = LaneLayout(bars: [], more: [], laneCount: 0)
}

public nonisolated enum CalendarLayout {
    /// A day column is at least this wide when the day count follows the width (Auto).
    public static let minColumnWidth: CGFloat = 80
    public static let maxDays = 7
    /// Where a day that is not today starts when its first card is later (Android's `DEFAULT_START_HOUR`).
    public static let defaultStartHour = 8
    /// A card is never drawn shorter than this many minutes (the calendar's `MIN_PACK_MIN`).
    public static let minPackMinutes = 15

    // MARK: Days

    /// The days chip's counts, as on Android (`CalendarModel.CYCLE`).
    public static let dayCycle = [1, 2, 3, 5, 7]

    /// The chip's next day count after `shown`: the next of `dayCycle`, back to the first after the last.
    public static func nextDays(after shown: Int) -> Int {
        dayCycle.first { $0 > shown } ?? dayCycle[0]
    }

    /// The days shown: `option` 1–7, or 0 (Auto) for as many 80-point columns as the width holds.
    public static func dayCount(option: Int, width: CGFloat, hour12: Bool, metrics: CalendarMetrics = .init()) -> Int {
        if (1...maxDays).contains(option) { return option }
        let room = width - metrics.leading - metrics.trailing - metrics.gutter(hour12: hour12)
        guard room.isFinite, room > 0 else { return 1 }
        return min(maxDays, max(1, Int(room / minColumnWidth)))
    }

    /// The page offsets the snapshot's window allows for `dayCount` days: from its first day to the last start that
    /// still shows its last day (today when there is no snapshot).
    public static func offsetRange(today: Int, dayCount: Int, snapshot: WidgetSnapshot?) -> ClosedRange<Int> {
        guard let first = snapshot?.days.first?.epochDay, let last = snapshot?.days.last?.epochDay else { return 0...0 }
        let low = min(0, first - today)
        let high = max(low, last - dayCount + 1 - today)
        return low...max(high, 0)
    }

    /// The offset after a page: `step` days on (back when negative), or today for 0; kept inside `range`.
    public static func pagedOffset(current: Int, step: Int, range: ClosedRange<Int>) -> Int {
        let next = step == 0 ? 0 : current + step
        return min(range.upperBound, max(range.lowerBound, next))
    }

    // MARK: Hours

    /// The first hour shown: the hour before now when today is shown (`nowMinute`); else the first card's hour, but no
    /// later than 8:00 (Android's `startHour` without the "Earlier" row).
    public static func startHour(nowMinute: Int?, cardStarts: [Int]) -> Int {
        if let nowMinute { return max(0, min(23, nowMinute / 60 - 1)) }
        let first = cardStarts.min().map { max(0, min(23, $0 / 60)) } ?? defaultStartHour
        return min(defaultStartHour, first)
    }

    /// The whole hours that fill a grid `height` points tall at about `target` points an hour (at least 2).
    public static func visibleHours(gridHeight height: CGFloat, target: CGFloat) -> Int {
        guard height.isFinite, target > 0, height > 0 else { return 2 }
        return min(24, max(2, Int((height / target).rounded())))
    }

    /// `count` hours from `start`, moved earlier so the window ends by midnight.
    public static func hourWindow(start: Int, count: Int) -> Range<Int> {
        let count = min(24, max(1, count))
        let lower = max(0, min(start, 24 - count))
        return lower..<(lower + count)
    }

    /// The lanes a widget `height` points tall shows: one on a medium widget, two on a large, three on a taller one.
    public static func maxLanes(height: CGFloat) -> Int {
        height < 250 ? 1 : height < 450 ? 2 : 3
    }

    // MARK: Cards

    /// A card's end for the grid: at least `minPackMinutes` after its start, at most midnight.
    public static func packedEnd(start: Int, end: Int) -> Int {
        min(1440, max(end, start + minPackMinutes))
    }

    /// Where a card of `start`–`end` minutes (cascade `column` of `columns`) lies in a day column `width` points wide
    /// whose grid shows `hours` at `hourHeight` points from `topInset`: nil when it lies outside the hours. Column `c`
    /// of `k` starts at `c / k` and runs to the right edge (the calendar's cascade: later columns draw on top).
    public static func cardFrame(
        start: Int, end: Int, column: Int, columns: Int, hours: Range<Int>, hourHeight: CGFloat, topInset: CGFloat,
        width: CGFloat
    ) -> CGRect? {
        let start = min(1440, max(0, start))
        let end = packedEnd(start: start, end: min(1440, max(start, end)))
        let from = hours.lowerBound * 60
        let to = hours.upperBound * 60
        guard end > from, start < to else { return nil }
        let perMinute = hourHeight / 60
        let top = topInset + CGFloat(max(start, from) - from) * perMinute
        let bottom = topInset + CGFloat(min(end, to) - from) * perMinute
        let columns = max(1, columns)
        let column = min(columns - 1, max(0, column))
        let left = width * CGFloat(column) / CGFloat(columns)
        // A hairline between stacked cards and a gap before the next day.
        let height = max(1, bottom - top - 1)
        return CGRect(x: left, y: top, width: max(4, width - left - 2), height: height)
    }

    // MARK: Lanes

    /// The header bars of `days` (the snapshot's days shown, in order; nil for a day the snapshot lacks) in at most
    /// `maxLanes` lanes. A bar covers the columns it appears in. Bars keep the app's lane order (`column`), packed into
    /// the lowest free lane over the shown days; what lands at or past the last lane folds into a "+N" per column, which
    /// also folds the last lane's bars over those columns (a hidden week-long bar is counted on every day it covers).
    public static func lanes(days: [WidgetDay?], maxLanes: Int) -> LaneLayout {
        var order: [String] = []
        var found: [String: (item: WidgetItem, first: Int, last: Int)] = [:]
        for (col, day) in days.enumerated() {
            for item in day?.allDay ?? [] {
                if let seen = found[item.id] {
                    found[item.id] = (seen.item, seen.first, col)
                } else {
                    found[item.id] = (item, col, col)
                    order.append(item.id)
                }
            }
        }
        guard !order.isEmpty, maxLanes > 0 else { return .empty }
        let sorted = order.compactMap { found[$0] }.sorted {
            ($0.item.column, $0.first, -($0.last - $0.first), $0.item.id) < ($1.item.column, $1.first, -($1.last - $1.first), $1.item.id)
        }
        var occupied: [[Bool]] = []
        var placed: [(item: WidgetItem, lane: Int, first: Int, last: Int)] = []
        for bar in sorted {
            var lane = 0
            while lane < occupied.count, (bar.first...bar.last).contains(where: { occupied[lane][$0] }) { lane += 1 }
            if lane == occupied.count { occupied.append(Array(repeating: false, count: days.count)) }
            for col in bar.first...bar.last { occupied[lane][col] = true }
            placed.append((bar.item, lane, bar.first, bar.last))
        }
        let laneCount = occupied.count
        if laneCount <= maxLanes {
            return LaneLayout(
                bars: placed.map { LaneLayout.Bar(item: $0.item, lane: $0.lane, startColumn: $0.first, span: $0.last - $0.first + 1) },
                more: [], laneCount: laneCount
            )
        }
        let last = maxLanes - 1
        var folded = Set(placed.indices.filter { placed[$0].lane >= maxLanes })
        var moreColumns = Set(folded.flatMap { placed[$0].first...placed[$0].last })
        var changed = true
        while changed {
            changed = false
            for index in placed.indices where placed[index].lane == last && !folded.contains(index) {
                let bar = placed[index]
                if (bar.first...bar.last).contains(where: moreColumns.contains) {
                    folded.insert(index)
                    moreColumns.formUnion(bar.first...bar.last)
                    changed = true
                }
            }
        }
        let bars = placed.indices.filter { !folded.contains($0) }.map { index in
            let bar = placed[index]
            return LaneLayout.Bar(item: bar.item, lane: bar.lane, startColumn: bar.first, span: bar.last - bar.first + 1)
        }
        let more = moreColumns.sorted().map { col in
            LaneLayout.More(column: col, count: folded.count { (placed[$0].first...placed[$0].last).contains(col) })
        }
        return LaneLayout(bars: bars, more: more, laneCount: maxLanes)
    }

    // MARK: Content

    /// The widget's content for `size` (the widget's own), `dayOption` (0 Auto, 1–7) and `offset` days from today.
    public static func content(
        snapshot: WidgetSnapshot, now: Date, size: CGSize, dayOption: Int, offset: Int, locale: Locale,
        scale: CGFloat = 1
    ) -> CalendarContent {
        let metrics = CalendarMetrics(scale: scale)
        let zone = Zones.zone(named: snapshot.timeZone) ?? TimeZone.current
        let wall = wallClock(now, zone)
        let today = wall.day
        let hour12 = snapshot.hour12
        let dayCount = dayCount(option: dayOption, width: size.width, hour12: hour12, metrics: metrics)
        // A page set before the snapshot's window moved is kept inside it.
        let range = offsetRange(today: today, dayCount: dayCount, snapshot: snapshot)
        let offset = min(range.upperBound, max(range.lowerBound, offset))
        let firstDay = today + offset
        let span = firstDay..<(firstDay + dayCount)
        let days = span.map { snapshot.day($0) }

        let contentSize = CGSize(
            width: max(0, size.width - metrics.leading - metrics.trailing),
            height: max(0, size.height - metrics.top - metrics.bottom)
        )
        let lanes = lanes(days: days, maxLanes: maxLanes(height: size.height))
        let lanesTop = metrics.headerHeight + metrics.dateRowHeight
        let gridTop = lanesTop + CGFloat(lanes.laneCount) * (metrics.laneHeight + metrics.laneGap)
            + (lanes.laneCount > 0 ? metrics.laneGap : 0)
        let gridHeight = max(0, contentSize.height - gridTop)
        let gutter = metrics.gutter(hour12: hour12)
        let columnWidth = max(1, (contentSize.width - gutter) / CGFloat(dayCount))

        let nowMinute = span.contains(today) ? wall.minute : nil
        let starts = days.flatMap { $0?.timed.map(\.startMinute) ?? [] }
        let count = visibleHours(gridHeight: gridHeight - metrics.gridTopInset, target: metrics.targetHourHeight)
        let hours = hourWindow(start: startHour(nowMinute: nowMinute, cardStarts: starts), count: count)
        let hourHeight = max(1, (gridHeight - metrics.gridTopInset) / CGFloat(hours.count))

        let columns = zip(span, days).map { day, snapshotDay in
            column(
                day: day, snapshotDay: snapshotDay, today: today, snapshot: snapshot, hours: hours,
                hourHeight: hourHeight, metrics: metrics, width: columnWidth, locale: locale
            )
        }
        var nowY: CGFloat?
        if let nowMinute, hours.contains(nowMinute / 60) {
            nowY = metrics.gridTopInset + CGFloat(nowMinute - hours.lowerBound * 60) * hourHeight / 60
        }
        return CalendarContent(
            metrics: metrics, title: formatMonthSpan(span.lowerBound, span.upperBound - 1, locale),
            firstDay: firstDay, dayCount: dayCount, offset: offset, hour12: hour12, columns: columns, lanes: lanes,
            hours: hours, hourLabels: hours.map { formatHour($0, hour12: hour12) }, hourHeight: hourHeight,
            nowY: nowY, todayColumn: span.contains(today) ? today - firstDay : nil,
            contentSize: contentSize, gutter: gutter, columnWidth: columnWidth, lanesTop: lanesTop, gridTop: gridTop,
            gridHeight: gridHeight
        )
    }

    private static func column(
        day: Int, snapshotDay: WidgetDay?, today: Int, snapshot: WidgetSnapshot, hours: Range<Int>,
        hourHeight: CGFloat, metrics: CalendarMetrics, width: CGFloat, locale: Locale
    ) -> CalendarContent.Column {
        let weekday = weekdayOfEpochDay(day)
        var cards: [CalendarContent.PlacedCard] = []
        var later = 0
        for item in snapshotDay?.timed ?? [] {
            guard let frame = cardFrame(
                start: item.startMinute, end: item.endMinute, column: item.column, columns: item.columns, hours: hours,
                hourHeight: hourHeight, topInset: metrics.gridTopInset, width: width
            ) else {
                if item.startMinute >= hours.upperBound * 60, item.state == .open { later += 1 }
                continue
            }
            cards.append(CalendarContent.PlacedCard(
                item: item, title: WidgetText.title(item.title),
                time: WidgetText.timeRange(item.startMinute, item.endMinute, hour12: snapshot.hour12),
                frame: frame, fit: CardFit.of(height: frame.height, scale: metrics.scale)
            ))
        }
        cards.sort { ($0.item.column, $0.item.startMinute, $0.item.id) < ($1.item.column, $1.item.startMinute, $1.item.id) }
        return CalendarContent.Column(
            day: day, weekday: formatWeekday(weekday, locale), number: String(civilOfEpochDay(day).day),
            isToday: day == today, isWeekend: snapshot.highlightWeekends && weekday >= 6, cards: cards, later: later,
            label: formatDay(day, .chip, locale)
        )
    }
}

/// Text rules shared by the widgets.
public nonisolated enum WidgetText {
    /// A task's title as a widget shows it (an empty one is "Untitled").
    public static func title(_ raw: String) -> String {
        let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        return trimmed.isEmpty ? String(localized: "Untitled") : trimmed
    }

    /// A timed item's range ("9:00–10:30"), minutes clamped to the day (a malformed snapshot never traps).
    public static func timeRange(_ start: Int, _ end: Int, hour12: Bool) -> String {
        let from = min(1440, max(0, start))
        let to = min(1440, max(from, end))
        let range = formatTimeRange(from, to, hour12: hour12)
        return range.start + "–" + range.end
    }
}
