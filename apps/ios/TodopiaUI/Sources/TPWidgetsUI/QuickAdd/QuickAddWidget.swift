// The Quick add widget and the New task control (spec §8–9): a ＋ that opens the capture screen, on the home screen,
// the lock screen, Control Center and the Action button. Capture surfaces read no user data: the widget takes only the
// snapshot's theme colours (an appearance setting), never its days.
public import AppIntents
public import SwiftUI
import TPDesign
public import TPShared
public import WidgetKit

public nonisolated struct QuickAddEntry: TimelineEntry {
    public let date: Date
    public let lightTheme: WidgetTheme?
    public let darkTheme: WidgetTheme?

    public init(date: Date, lightTheme: WidgetTheme?, darkTheme: WidgetTheme?) {
        self.date = date
        self.lightTheme = lightTheme
        self.darkTheme = darkTheme
    }
}

nonisolated struct QuickAddProvider: TimelineProvider {
    func placeholder(in context: Context) -> QuickAddEntry { QuickAddEntry(date: Date(), lightTheme: nil, darkTheme: nil) }

    func getSnapshot(in context: Context, completion: @escaping @Sendable (QuickAddEntry) -> Void) {
        completion(load(context))
    }

    func getTimeline(in context: Context, completion: @escaping @Sendable (Timeline<QuickAddEntry>) -> Void) {
        // Nothing changes with time; the app reloads every widget when the theme changes.
        completion(Timeline(entries: [load(context)], policy: .never))
    }

    private func load(_ context: Context) -> QuickAddEntry {
        // The lock screen draws in one tint: no theme to read there.
        guard context.family == .systemSmall else { return QuickAddEntry(date: Date(), lightTheme: nil, darkTheme: nil) }
        let snapshot = WidgetData.load().snapshot
        return QuickAddEntry(date: Date(), lightTheme: snapshot?.lightTheme, darkTheme: snapshot?.darkTheme)
    }
}

public struct QuickAddWidget: Widget {
    public init() {}

    public var body: some WidgetConfiguration {
        StaticConfiguration(kind: WidgetKinds.quickAdd, provider: QuickAddProvider()) { entry in
            QuickAddView(entry: entry)
        }
        .configurationDisplayName("Quick add")
        .description("Write down a task in a moment.")
        .supportedFamilies([.systemSmall, .accessoryCircular, .accessoryRectangular, .accessoryInline])
    }
}

public struct QuickAddView: View {
    public let entry: QuickAddEntry
    public let family: WidgetFamily?

    @Environment(\.widgetFamily) private var environmentFamily
    @Environment(\.colorScheme) private var colorScheme
    @Environment(\.widgetRenderingMode) private var renderingMode
    @Environment(\.dynamicTypeSize) private var typeSize

    /// `family` overrides the environment's (previews and tests render outside a widget host).
    public init(entry: QuickAddEntry, family: WidgetFamily? = nil) {
        self.entry = entry
        self.family = family
    }

    public var body: some View {
        let theme = colorScheme == .dark ? entry.darkTheme : entry.lightTheme
        let palette = theme.map(WidgetPalette.init) ?? (colorScheme == .dark ? .defaultDark : .defaultLight)
        let style = WidgetStyle(palette: palette, renderingMode: renderingMode)
        let s = min(WidgetTypeScale.factor(typeSize), 1.12)
        content(family ?? environmentFamily, style: style, scale: s)
            .widgetURL(WidgetLinks.capture)
            .containerBackground(for: .widget) {
                // The accessories draw their own backdrop (the circular one's disc); the lock screen gives them none.
                switch family ?? environmentFamily {
                case .systemSmall: style.background
                default: Color.clear
                }
            }
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(Text("New task"))
            .accessibilityAddTraits(.isButton)
    }

    @ViewBuilder
    private func content(_ family: WidgetFamily, style: WidgetStyle, scale s: CGFloat) -> some View {
        switch family {
        case .accessoryCircular:
            // The mark's add form on the system's disc: "todopia, add".
            ZStack {
                AccessoryWidgetBackground()
                TodopiaMark(plus: true)
                    .fill(style: FillStyle(eoFill: true))
                    .frame(width: 40, height: 40)
                    .widgetAccentable()
            }
        case .accessoryRectangular:
            // The lock screen's own anatomy: a header with the app's mark and name, the line below, the action at the
            // trailing edge.
            HStack(spacing: 8) {
                VStack(alignment: .leading, spacing: 1) {
                    HStack(spacing: 4) {
                        TodopiaMark()
                            .fill(style: FillStyle(eoFill: true))
                            .frame(width: 15, height: 15)
                        Text(verbatim: "todopia")
                            .font(.headline)
                    }
                    .widgetAccentable()
                    Text("Add a task…")
                        .font(.body)
                        .foregroundStyle(.secondary)
                        .lineLimit(1)
                        .minimumScaleFactor(0.8)
                }
                Spacer(minLength: 0)
                ZStack {
                    AccessoryWidgetBackground()
                        .clipShape(Circle())
                    Image(systemName: "plus")
                        .font(.system(size: 18, weight: .semibold))
                }
                .frame(width: 40, height: 40)
                .widgetAccentable()
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
        case .accessoryInline:
            // The mark's add form as a symbol (the extension's asset catalog): inline text takes only symbol images.
            Label {
                Text("Add a task")
            } icon: {
                Image("todopia.add")
            }
        default:
            VStack(alignment: .leading, spacing: 0) {
                Icon(.plus, size: 30 * s)
                    .foregroundStyle(style.onBrand)
                    .frame(width: 58 * s, height: 58 * s)
                    .background(Circle().fill(style.brand))
                    .widgetAccentable()
                Spacer(minLength: 0)
                Text("New task")
                    .font(style.font(17 * s, 600))
                    .foregroundStyle(style.ink)
                Text("Add a task…")
                    .font(style.font(13 * s))
                    .foregroundStyle(style.muted)
                    .lineLimit(1)
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        }
    }
}

/// The New task control (iOS 18): Control Center, the lock screen and the Action button open the capture screen.
@available(iOS 18.0, *)
public struct NewTaskControl: ControlWidget {
    public init() {}

    public var body: some ControlWidgetConfiguration {
        StaticControlConfiguration(kind: WidgetKinds.newTaskControl) {
            ControlWidgetButton(action: OpenCaptureIntent()) {
                // The mark's add form (Widgets/Assets.xcassets): the lock screen and Control Center show only it.
                Label("New task", image: "todopia.add")
            }
        }
        .displayName("New task")
        .description("Write down a task in todopia.")
    }
}

