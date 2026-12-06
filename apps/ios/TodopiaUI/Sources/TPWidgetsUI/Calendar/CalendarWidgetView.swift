// The Calendar widget's view: CalendarLayout's content drawn at fixed positions (no GeometryReader: the provider passes
// the widget's size). The anatomy is Android's (spec 2026-11-25 §3.1): a header with the month and the paging buttons,
// the date row, the all-day lanes, the hour gutter and the day columns with the cascade and the now line.
public import SwiftUI
import TPCore
import TPDesign
import TPShared
import WidgetKit

public struct CalendarWidgetView: View {
    public let entry: CalendarEntry

    @Environment(\.colorScheme) private var colorScheme
    @Environment(\.widgetRenderingMode) private var renderingMode
    @Environment(\.dynamicTypeSize) private var typeSize

    public init(entry: CalendarEntry) {
        self.entry = entry
    }

    public var body: some View {
        let palette = WidgetStyle.palette(for: entry.data.snapshot, colorScheme: colorScheme)
        let style = WidgetStyle(palette: palette, renderingMode: renderingMode)
        Group {
            switch entry.data {
            case .missing:
                WidgetNotice(title: "Open todopia", detail: "Your calendar appears here.", style: style)
                    .padding(16)
                    .widgetURL(WidgetLinks.app)
            case .signedOut:
                WidgetNotice(title: "Sign in to todopia", detail: "Your calendar appears here.", style: style)
                    .padding(16)
                    .widgetURL(WidgetLinks.app)
            case let .ready(snapshot):
                let content = CalendarLayout.content(
                    snapshot: snapshot, now: entry.date, size: entry.size, dayOption: entry.dayOption,
                    offset: entry.offset, locale: .current, scale: WidgetTypeScale.factor(typeSize)
                )
                CalendarGrid(content: content, style: style, family: entry.family)
                    .widgetURL(WidgetLinks.day(content.firstDay))
            }
        }
        .environment(\.themeID, palette.themeID)
        .containerBackground(for: .widget) { style.background }
    }
}

/// The grid itself, every element placed by the content's geometry.
struct CalendarGrid: View {
    let content: CalendarContent
    let style: WidgetStyle
    let family: String

    private var m: CalendarMetrics { content.metrics }
    private var s: CGFloat { m.scale }

    var body: some View {
        ZStack(alignment: .topLeading) {
            weekendWash
            header
            dateRow
            lanes
            gridLines
            columnLinks
            cards
            nowLine
            laterBadges
        }
        .frame(width: content.contentSize.width, height: content.contentSize.height, alignment: .topLeading)
        .clipped()
        .padding(.top, m.top)
        .padding(.leading, m.leading)
        .padding(.trailing, m.trailing)
        .padding(.bottom, m.bottom)
    }

    private func columnX(_ index: Int) -> CGFloat { content.gutter + CGFloat(index) * content.columnWidth }

    // MARK: Header

    private var header: some View {
        HStack(spacing: 2) {
            Link(destination: WidgetLinks.day(content.firstDay)) {
                Text(verbatim: content.title)
                    .font(style.font(13 * s, 600))
                    .foregroundStyle(style.ink)
                    .lineLimit(1)
                    .minimumScaleFactor(0.8)
            }
            .accessibilityLabel(Text(verbatim: content.title))
            Spacer(minLength: 4)
            if content.offset != 0 {
                Button(intent: PageCalendarIntent(family: family, step: 0, dayCount: content.dayCount)) {
                    Text("Today")
                        .font(style.font(11 * s, 500))
                        .foregroundStyle(style.ink)
                        .padding(.horizontal, 8)
                        .frame(height: 20 * s)
                        .background(Capsule().strokeBorder(style.line, lineWidth: 1))
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel(Text("Today"))
            }
            daysChip
            pageButton(.chevronLeft, step: -content.dayCount, label: Text("Previous days"))
            pageButton(.chevronRight, step: content.dayCount, label: Text("Next days"))
        }
        .frame(width: content.contentSize.width, height: m.headerHeight, alignment: .center)
        .offset(y: -2)
    }

    /// The days chip (Android's): the shown count, a tap moves to the next of `CalendarLayout.dayCycle`.
    private var daysChip: some View {
        Button(intent: SetCalendarDaysIntent(family: family, days: CalendarLayout.nextDays(after: content.dayCount))) {
            Text(verbatim: "\(content.dayCount)d")
                .font(style.font(11 * s, 500))
                .monospacedDigit()
                .foregroundStyle(style.ink)
                .padding(.horizontal, 8)
                .frame(height: 20 * s)
                .background(Capsule().fill(style.line))
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(Text("Number of days: \(content.dayCount)"))
    }

    private func pageButton(_ icon: DopeIcon, step: Int, label: Text) -> some View {
        Button(intent: PageCalendarIntent(family: family, step: step, dayCount: content.dayCount)) {
            Icon(icon, size: 15 * s)
                .foregroundStyle(style.muted)
                .frame(width: 28 * s, height: 22 * s)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(label)
    }

    // MARK: Date row

    private var dateRow: some View {
        ForEach(Array(content.columns.enumerated()), id: \.element.day) { index, column in
            HStack(spacing: 3 * s) {
                Text(verbatim: column.weekday.uppercased())
                    .font(style.font(10 * s, 500))
                    .tracking(0.4)
                    .foregroundStyle(column.isToday ? style.brand : style.muted)
                    .widgetAccentable(column.isToday)
                Text(verbatim: column.number)
                    .font(style.font(12 * s, 600).monospacedDigit())
                    .foregroundStyle(column.isToday ? style.onBrand : style.ink)
                    .padding(.horizontal, column.isToday ? 5 * s : 0)
                    .frame(minWidth: column.isToday ? 20 * s : 0, minHeight: 17 * s)
                    .background {
                        if column.isToday { Capsule().fill(style.brand).widgetAccentable() }
                    }
            }
            .lineLimit(1)
            .frame(width: content.columnWidth, height: m.dateRowHeight)
            .offset(x: columnX(index), y: m.headerHeight)
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(Text(verbatim: column.label))
        }
    }

    // MARK: All-day lanes

    private var lanes: some View {
        ZStack(alignment: .topLeading) {
            ForEach(content.lanes.bars) { bar in
                let title = WidgetText.title(bar.item.title)
                Link(destination: WidgetLinks.task(bar.item.taskId, occurrence: bar.item.occurrence)) {
                    CardShape(item: bar.item, style: style) {
                        Text(verbatim: title)
                            .font(style.font(10.5 * s, style.titleWeight))
                            .foregroundStyle(style.cardInk)
                            .lineLimit(1)
                            .frame(maxHeight: .infinity, alignment: .center)
                    }
                }
                .frame(width: max(4, CGFloat(bar.span) * content.columnWidth - 2), height: m.laneHeight)
                .offset(
                    x: columnX(bar.startColumn) + 1,
                    y: content.lanesTop + CGFloat(bar.lane) * (m.laneHeight + m.laneGap)
                )
                .accessibilityLabel(Text(verbatim: title + Self.stateSuffix(bar.item)))
            }
            ForEach(content.lanes.more, id: \.column) { more in
                Link(destination: WidgetLinks.day(content.firstDay + more.column)) {
                    Text(verbatim: "+\(more.count)")
                        .font(style.font(10 * s, 600).monospacedDigit())
                        .foregroundStyle(style.muted)
                        .frame(maxWidth: .infinity, maxHeight: .infinity)
                        .background(RoundedRectangle(cornerRadius: 3).fill(style.faintLine.opacity(0.5)))
                }
                .frame(width: max(4, content.columnWidth - 2), height: m.laneHeight)
                .offset(
                    x: columnX(more.column) + 1,
                    y: content.lanesTop + CGFloat(content.lanes.laneCount - 1) * (m.laneHeight + m.laneGap)
                )
                .accessibilityLabel(Text("\(more.count) more"))
            }
        }
    }

    // MARK: Grid

    private var weekendWash: some View {
        ForEach(Array(content.columns.enumerated()), id: \.element.day) { index, column in
            if column.isWeekend {
                Rectangle()
                    .fill(style.weekend)
                    .frame(width: content.columnWidth, height: content.contentSize.height - m.headerHeight)
                    .offset(x: columnX(index), y: m.headerHeight)
            }
        }
    }

    private var gridLines: some View {
        ZStack(alignment: .topLeading) {
            ForEach(Array(content.hourLabels.enumerated()), id: \.offset) { index, label in
                let y = content.gridTop + m.gridTopInset + CGFloat(index) * content.hourHeight
                Rectangle()
                    .fill(style.faintLine)
                    .frame(width: content.contentSize.width - content.gutter, height: 0.5)
                    .offset(x: content.gutter, y: y)
                Text(verbatim: label)
                    .font(style.font(9 * s).monospacedDigit())
                    .foregroundStyle(style.muted)
                    .lineLimit(1)
                    .fixedSize()
                    .frame(width: content.gutter - 4, height: 12 * s, alignment: .trailing)
                    .offset(y: y - 6 * s)
            }
            // The day separators, from the date row down.
            ForEach(1..<max(1, content.columns.count), id: \.self) { index in
                Rectangle()
                    .fill(style.faintLine)
                    .frame(width: 0.5, height: content.contentSize.height - content.lanesTop)
                    .offset(x: columnX(index), y: content.lanesTop)
            }
        }
        .accessibilityHidden(true)
    }

    /// Each day column below the date row opens that day in the app.
    private var columnLinks: some View {
        ForEach(Array(content.columns.enumerated()), id: \.element.day) { index, column in
            Link(destination: WidgetLinks.day(column.day)) {
                Rectangle().fill(Color.clear).contentShape(Rectangle())
            }
            .frame(width: content.columnWidth, height: content.contentSize.height - m.headerHeight)
            .offset(x: columnX(index), y: m.headerHeight)
            .accessibilityLabel(Text("Open \(column.label)"))
        }
    }

    private var cards: some View {
        ForEach(Array(content.columns.enumerated()), id: \.element.day) { index, column in
            ForEach(column.cards) { card in
                Link(destination: WidgetLinks.task(card.item.taskId, occurrence: card.item.occurrence)) {
                    CardShape(item: card.item, style: style) {
                        cardText(card)
                    }
                }
                .frame(width: card.frame.width, height: card.frame.height)
                .offset(x: columnX(index) + card.frame.minX + 1, y: content.gridTop + card.frame.minY)
                .accessibilityLabel(Text(verbatim: card.title + ", " + card.time + Self.stateSuffix(card.item)))
            }
        }
    }

    @ViewBuilder
    private func cardText(_ card: CalendarContent.PlacedCard) -> some View {
        switch card.fit {
        case .none:
            EmptyView()
        case .title:
            Text(verbatim: card.title)
                .font(style.font(10.5 * s, style.titleWeight))
                .foregroundStyle(style.cardInk)
                .lineLimit(1)
                .frame(maxHeight: .infinity, alignment: .center)
        case let .titleAndTime(lines):
            VStack(alignment: .leading, spacing: 0) {
                Text(verbatim: card.title)
                    .font(style.font(10.5 * s, style.titleWeight))
                    .foregroundStyle(style.cardInk)
                    .lineLimit(lines)
                Text(verbatim: card.time)
                    .font(style.font(9.5 * s).monospacedDigit())
                    .foregroundStyle(style.cardMuted)
                    .lineLimit(1)
            }
            .padding(.top, 1.5)
            .frame(maxHeight: .infinity, alignment: .top)
        }
    }

    @ViewBuilder
    private var nowLine: some View {
        if let column = content.todayColumn, let y = content.nowY {
            let top = content.gridTop + y
            ZStack(alignment: .leading) {
                Rectangle()
                    .fill(style.nowLine)
                    .frame(width: content.columnWidth, height: 1.5)
                Circle()
                    .fill(style.nowLine)
                    .frame(width: 7, height: 7)
                    .offset(x: -3.5)
            }
            .frame(width: content.columnWidth, height: 7)
            .offset(x: columnX(column), y: top - 3.5)
            .widgetAccentable()
            .accessibilityHidden(true)
        }
    }

    private var laterBadges: some View {
        ForEach(Array(content.columns.enumerated()), id: \.element.day) { index, column in
            if column.later > 0 {
                Text(verbatim: "+\(column.later)")
                    .font(style.font(9.5 * s, 600).monospacedDigit())
                    .foregroundStyle(style.muted)
                    .padding(.horizontal, 5)
                    .frame(height: 14 * s)
                    .background(Capsule().fill(style.background.opacity(style.fullColor ? 0.92 : 0)))
                    .background(Capsule().strokeBorder(style.line, lineWidth: 0.5))
                    .frame(width: content.columnWidth - 4, height: 16 * s, alignment: .bottomTrailing)
                    .offset(x: columnX(index), y: content.contentSize.height - 16 * s - 1)
                    .accessibilityLabel(Text("\(column.later) more later"))
            }
        }
    }

    static func stateSuffix(_ item: WidgetItem) -> String {
        switch item.state {
        case .open: ""
        case .done: ", " + String(localized: "Done")
        case .wontDo: ", " + String(localized: "Won't do")
        }
    }
}

/// A card or a bar: the list's card fill (`--pop-<hue>-card`), its edge in the list's ink (none in a theme without it), the theme's corner,
/// the done / won't-do / occurrence fade.
struct CardShape<Content: View>: View {
    let item: WidgetItem
    let style: WidgetStyle
    @ViewBuilder let content: Content

    var body: some View {
        let shapes = style.palette.tokens.shapes
        let edge = shapes.cardEdge > 0 ? min(shapes.cardEdge, 3) : 0
        let shape = RoundedRectangle(cornerRadius: style.palette.cardRadius)
        HStack(spacing: 0) {
            if edge > 0 {
                Rectangle().fill(style.edge(item)).frame(width: edge).widgetAccentable()
            }
            content
                .padding(.leading, edge > 0 ? 3 : 4)
                .padding(.trailing, 2)
                .frame(maxWidth: .infinity, alignment: .leading)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
        .background(shape.fill(style.cardFill(item)))
        .clipShape(shape)
        .opacity(style.opacity(item))
    }
}
