// The Agenda widget (spec §8): today (and the next days on a large widget) as a list with checkboxes that complete a
// task in place.
public import SwiftUI
import TPCore
import TPDesign
import TPShared
public import WidgetKit

public nonisolated struct AgendaEntry: TimelineEntry {
    public let date: Date
    public let data: WidgetData
    public let size: AgendaSize
    /// The widget's size (rows are counted from its height).
    public let displaySize: CGSize

    public init(date: Date, data: WidgetData, size: AgendaSize, displaySize: CGSize) {
        self.date = date
        self.data = data
        self.size = size
        self.displaySize = displaySize
    }
}

nonisolated struct AgendaProvider: TimelineProvider {
    func placeholder(in context: Context) -> AgendaEntry {
        entry(Date(), .ready(.preview()), context: context)
    }

    func getSnapshot(in context: Context, completion: @escaping @Sendable (AgendaEntry) -> Void) {
        let now = Date()
        completion(entry(now, WidgetData.load().orPreview(context.isPreview, now: now), context: context))
    }

    func getTimeline(in context: Context, completion: @escaping @Sendable (Timeline<AgendaEntry>) -> Void) {
        let now = Date()
        let data = WidgetData.load()
        let zone = data.zone
        guard data.isReady else {
            let next = WidgetTimeline.nextMidnight(after: now, zone: zone)
            completion(Timeline(entries: [entry(now, data, context: context)], policy: .after(next)))
            return
        }
        // Hourly entries keep "today" right across midnight; the list itself changes only with the snapshot.
        let dates = WidgetTimeline.entryDates(from: now, zone: zone)
        completion(Timeline(entries: dates.map { entry($0, data, context: context) }, policy: .after(dates.last ?? now)))
    }

    private func entry(_ date: Date, _ data: WidgetData, context: Context) -> AgendaEntry {
        let size: AgendaSize = switch context.family {
        case .systemSmall: .small
        case .systemMedium: .medium
        default: .large
        }
        return AgendaEntry(date: date, data: data, size: size, displaySize: context.displaySize)
    }
}

public struct AgendaWidget: Widget {
    public init() {}

    public var body: some WidgetConfiguration {
        StaticConfiguration(kind: WidgetKinds.agenda, provider: AgendaProvider()) { entry in
            AgendaWidgetView(entry: entry)
        }
        .configurationDisplayName("Agenda")
        .description("Today's plan; tick tasks off right here.")
        .supportedFamilies([.systemSmall, .systemMedium, .systemLarge])
    }
}

public struct AgendaWidgetView: View {
    public let entry: AgendaEntry

    @Environment(\.colorScheme) private var colorScheme
    @Environment(\.widgetRenderingMode) private var renderingMode
    @Environment(\.dynamicTypeSize) private var typeSize

    public init(entry: AgendaEntry) {
        self.entry = entry
    }

    public var body: some View {
        let palette = WidgetStyle.palette(for: entry.data.snapshot, colorScheme: colorScheme)
        let style = WidgetStyle(palette: palette, renderingMode: renderingMode)
        Group {
            switch entry.data {
            case .missing:
                WidgetNotice(title: "Open todopia", detail: "Your plan appears here.", style: style)
                    .widgetURL(WidgetLinks.app)
            case .signedOut:
                WidgetNotice(title: "Sign in to todopia", detail: "Your plan appears here.", style: style)
                    .widgetURL(WidgetLinks.app)
            case let .ready(snapshot):
                let scale = WidgetTypeScale.factor(typeSize)
                let content = AgendaLayout.content(
                    snapshot: snapshot, now: entry.date, size: entry.size, height: entry.displaySize.height,
                    locale: .current, scale: scale
                )
                AgendaList(content: content, style: style, scale: scale)
                    .widgetURL(content.isEmpty && entry.size == .small ? WidgetLinks.capture : WidgetLinks.day(content.today))
            }
        }
        .environment(\.themeID, palette.themeID)
        .containerBackground(for: .widget) { style.background }
    }
}

struct AgendaList: View {
    let content: AgendaContent
    let style: WidgetStyle
    let scale: CGFloat

    private var s: CGFloat { scale }

    var body: some View {
        switch content.size {
        case .small: small
        case .medium: medium
        case .large: large
        }
    }

    // MARK: Sizes

    private var small: some View {
        VStack(alignment: .leading, spacing: 0) {
            if let today = content.sections.first {
                HStack(alignment: .top) {
                    dateBlock(today, numberSize: 24)
                    Spacer(minLength: 0)
                    ring(today, size: 18)
                }
                .frame(height: AgendaLayout.headerHeight(.small) * s, alignment: .top)
                if today.rows.isEmpty {
                    empty(compact: true)
                } else {
                    VStack(alignment: .leading, spacing: 0) {
                        ForEach(today.rows) { row in
                            AgendaRow(row: row, style: style, scale: s, twoLines: true, linked: false)
                        }
                    }
                    more(today.hidden)
                }
            }
            Spacer(minLength: 0)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    }

    private var medium: some View {
        HStack(alignment: .top, spacing: 12) {
            if let today = content.sections.first {
                VStack(alignment: .leading, spacing: 6 * s) {
                    dateBlock(today, numberSize: 30)
                    Spacer(minLength: 0)
                    if today.total > 0 {
                        HStack(spacing: 6) {
                            ring(today, size: 18)
                            Text("\(today.done) of \(today.total)")
                                .font(style.font(11 * s, 500).monospacedDigit())
                                .foregroundStyle(style.muted)
                        }
                    }
                }
                .frame(width: 78 * s, alignment: .leading)
                .frame(maxHeight: .infinity, alignment: .topLeading)
                VStack(alignment: .leading, spacing: 0) {
                    if today.rows.isEmpty {
                        empty(compact: false)
                    } else {
                        ForEach(today.rows) { row in
                            AgendaRow(row: row, style: style, scale: s, twoLines: false, linked: true)
                        }
                        more(today.hidden)
                    }
                    Spacer(minLength: 0)
                }
                .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
            }
        }
    }

    private var large: some View {
        VStack(alignment: .leading, spacing: 0) {
            if let today = content.sections.first {
                HStack(alignment: .center, spacing: 8) {
                    VStack(alignment: .leading, spacing: 0) {
                        Text(verbatim: today.date.uppercased())
                            .font(style.font(11 * s, 600))
                            .tracking(0.5)
                            .foregroundStyle(style.brand)
                            .widgetAccentable()
                        Text(verbatim: today.title)
                            .font(style.font(20 * s, 600))
                            .foregroundStyle(style.ink)
                    }
                    Spacer(minLength: 0)
                    if today.total > 0 {
                        Text("\(today.done) of \(today.total)")
                            .font(style.font(11 * s, 500).monospacedDigit())
                            .foregroundStyle(style.muted)
                    }
                    ring(today, size: 22)
                }
                .frame(height: AgendaLayout.headerHeight(.large) * s, alignment: .top)
                .accessibilityElement(children: .combine)
            }
            ForEach(content.sections) { section in
                if section.day != content.today {
                    Text(verbatim: section.title)
                        .font(style.font(11 * s, 600))
                        .foregroundStyle(style.muted)
                        .frame(height: AgendaLayout.rowHeight(.large) * s, alignment: .bottom)
                }
                if section.rows.isEmpty {
                    empty(compact: false)
                } else {
                    ForEach(section.rows) { row in
                        AgendaRow(row: row, style: style, scale: s, twoLines: false, linked: true)
                    }
                    more(section.hidden)
                }
            }
            Spacer(minLength: 0)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    }

    // MARK: Parts

    private func dateBlock(_ section: AgendaContent.Section, numberSize: CGFloat) -> some View {
        VStack(alignment: .leading, spacing: -2 * s) {
            Text(verbatim: section.weekday)
                .font(style.font(11 * s, 600))
                .tracking(0.5)
                .foregroundStyle(style.brand)
                .widgetAccentable()
            Text(verbatim: section.number)
                .font(style.font(numberSize * s, 600).monospacedDigit())
                .foregroundStyle(style.ink)
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(Text(verbatim: section.title))
    }

    @ViewBuilder
    private func ring(_ section: AgendaContent.Section, size: CGFloat) -> some View {
        if section.total > 0 {
            ProgressRing(
                done: section.done, total: section.total, label: String(localized: "Day progress"), size: size * s
            )
            .widgetAccentable()
        }
    }

    @ViewBuilder
    private func more(_ hidden: Int) -> some View {
        if hidden > 0 {
            Text("+\(hidden) more")
                .font(style.font(11 * s, 500))
                .foregroundStyle(style.muted)
                .padding(.leading, 26 * s)
                .frame(height: AgendaLayout.rowHeight(content.size == .small ? .medium : content.size) * s)
        }
    }

    @ViewBuilder
    private func empty(compact: Bool) -> some View {
        let label = HStack(spacing: 8) {
            Text("Nothing planned")
                .font(style.font(13 * s))
                .foregroundStyle(style.muted)
            Spacer(minLength: 0)
            Icon(.plus, size: 14 * s)
                .foregroundStyle(style.onBrand)
                .frame(width: 26 * s, height: 26 * s)
                .background(Circle().fill(style.brand))
                .widgetAccentable()
        }
        .padding(.top, 4 * s)
        if compact {
            // A small widget opens only its one URL: the capture screen, set by the view.
            label.accessibilityElement(children: .combine).accessibilityLabel(Text("Nothing planned. New task"))
        } else {
            Link(destination: WidgetLinks.capture) { label }
                .accessibilityLabel(Text("Nothing planned. New task"))
        }
    }
}

/// One item: the checkbox (an intent), the list's colour edge, the title, the time range.
struct AgendaRow: View {
    let row: AgendaContent.Row
    let style: WidgetStyle
    let scale: CGFloat
    /// The time under the title (a small widget) instead of after it.
    let twoLines: Bool
    /// The row opens its task (a small widget has only its one URL).
    let linked: Bool

    var body: some View {
        HStack(alignment: twoLines ? .top : .center, spacing: 4 * scale) {
            WidgetCheckbox(item: row.item, title: row.title, style: style, side: 14 * scale)
                .padding(.horizontal, -4)
                .padding(.vertical, twoLines ? -3 : -4)
            if linked {
                Link(destination: WidgetLinks.task(row.item.taskId, occurrence: row.item.occurrence)) { label }
            } else {
                label
            }
        }
        .frame(height: AgendaLayout.rowHeight(twoLines ? .small : .medium) * scale)
        .opacity(style.opacity(row.item))
    }

    private var label: some View {
        HStack(alignment: .center, spacing: 6 * scale) {
            RoundedRectangle(cornerRadius: 1.5)
                .fill(style.edge(row.item))
                .frame(width: 3, height: (twoLines ? 26 : 16) * scale)
                .widgetAccentable()
            if twoLines {
                VStack(alignment: .leading, spacing: 0) {
                    title
                    if let time = row.time { timeText(time) } else { allDay }
                }
            } else {
                title
                Spacer(minLength: 4)
                if let time = row.time { timeText(time) }
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .contentShape(Rectangle())
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(Text(verbatim: [row.title, row.time].compactMap(\.self).joined(separator: ", ")
            + CalendarGrid.stateSuffix(row.item)))
    }

    private var title: some View {
        Text(verbatim: row.title)
            .font(style.font(13 * scale, 500))
            .foregroundStyle(style.ink)
            .lineLimit(1)
    }

    private func timeText(_ time: String) -> some View {
        Text(verbatim: time)
            .font(style.font(11 * scale).monospacedDigit())
            .foregroundStyle(style.muted)
            .lineLimit(1)
            .fixedSize()
    }

    private var allDay: some View {
        Text("All day")
            .font(style.font(11 * scale))
            .foregroundStyle(style.muted)
            .lineLimit(1)
    }
}
