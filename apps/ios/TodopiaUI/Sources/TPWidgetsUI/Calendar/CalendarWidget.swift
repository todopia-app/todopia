// The Calendar widget (spec §8): the app's time grid on the home screen, paged in place by its ‹ › and Today buttons;
// its days chip picks the number of days, as on Android (the owner's choice over an Edit Widget configuration).
public import SwiftUI
import TPCore
import TPShared
public import WidgetKit

public nonisolated struct CalendarEntry: TimelineEntry {
    public let date: Date
    public let data: WidgetData
    /// 0 Auto, 1–7.
    public let dayOption: Int
    /// Days from today (the paging state of this widget's size).
    public let offset: Int
    /// `systemMedium`, … : the paging state's key and the intents' argument.
    public let family: String
    /// The widget's size (its content margins are off: the grid uses the whole surface).
    public let size: CGSize

    public init(date: Date, data: WidgetData, dayOption: Int, offset: Int, family: String, size: CGSize) {
        self.date = date
        self.data = data
        self.dayOption = dayOption
        self.offset = offset
        self.family = family
        self.size = size
    }
}

nonisolated struct CalendarProvider: TimelineProvider {
    func placeholder(in context: Context) -> CalendarEntry {
        entry(Date(), .ready(.preview()), days: 0, offset: 0, context: context)
    }

    func getSnapshot(in context: Context, completion: @escaping @Sendable (CalendarEntry) -> Void) {
        let now = Date()
        let group = WidgetsAppGroup.current()
        let data = WidgetData.load(from: group).orPreview(context.isPreview, now: now)
        completion(entry(now, data, days: chosenDays(group, context), offset: 0, context: context))
    }

    func getTimeline(in context: Context, completion: @escaping @Sendable (Timeline<CalendarEntry>) -> Void) {
        let now = Date()
        let group = WidgetsAppGroup.current()
        let data = WidgetData.load(from: group)
        let zone = data.zone
        let days = chosenDays(group, context)
        guard data.isReady else {
            let only = entry(now, data, days: days, offset: 0, context: context)
            completion(Timeline(entries: [only], policy: .after(WidgetTimeline.nextMidnight(after: now, zone: zone))))
            return
        }
        let state = group?.widgetStateStore.read() ?? WidgetStateStore.State()
        let key = WidgetActions.calendarPageKey(family: Self.familyName(context.family))
        let dates = WidgetTimeline.entryDates(from: now, zone: zone)
        let entries = dates.map { date in
            // A page expires with the day it was set on.
            let today = localDay(date, zone)
            let offset = state.setOn[key] == today ? state.offsets[key] ?? 0 : 0
            return entry(date, data, days: days, offset: offset, context: context)
        }
        completion(Timeline(entries: entries, policy: .after(dates.last ?? now)))
    }

    /// The days chip's choice for this size (0: Auto, until the chip is first used).
    private func chosenDays(_ group: AppGroup?, _ context: Context) -> Int {
        let key = WidgetActions.calendarPageKey(family: Self.familyName(context.family))
        return group?.widgetStateStore.read().days[key] ?? 0
    }

    private func entry(_ date: Date, _ data: WidgetData, days: Int, offset: Int, context: Context) -> CalendarEntry {
        CalendarEntry(
            date: date, data: data, dayOption: days, offset: offset,
            family: Self.familyName(context.family), size: context.displaySize
        )
    }

    static func familyName(_ family: WidgetFamily) -> String {
        switch family {
        case .systemSmall: "systemSmall"
        case .systemMedium: "systemMedium"
        case .systemLarge: "systemLarge"
        case .systemExtraLarge: "systemExtraLarge"
        default: "other"
        }
    }
}

public struct CalendarWidget: Widget {
    public init() {}

    public var body: some WidgetConfiguration {
        StaticConfiguration(kind: WidgetKinds.calendar, provider: CalendarProvider()) { entry in
            CalendarWidgetView(entry: entry)
        }
        .configurationDisplayName("Calendar")
        .description("Your calendar's time grid, from the hour before now.")
        .supportedFamilies([.systemMedium, .systemLarge, .systemExtraLarge])
        .contentMarginsDisabled()
    }
}
