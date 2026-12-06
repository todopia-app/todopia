// How a widget draws: the snapshot theme of the system's appearance, adapted to WidgetKit's rendering mode (full colour;
// accented — the tinted home screen —; vibrant on the lock screen), and the text scale clamped for a fixed-size surface.
public import SwiftUI
import TPDesign
public import TPShared
public import WidgetKit

/// The text scale of a Dynamic Type size, clamped: a widget's grid has a fixed size, so the largest sizes grow its text
/// by a fifth at most (the accessibility sizes are the app's job).
public nonisolated enum WidgetTypeScale {
    public static func factor(_ size: DynamicTypeSize) -> CGFloat {
        switch size {
        case .xSmall: 0.88
        case .small: 0.94
        case .medium: 0.97
        case .large: 1
        case .xLarge: 1.06
        case .xxLarge: 1.12
        default: size > .xxLarge ? 1.18 : 1
        }
    }
}

/// The colours a widget view draws with. In full colour they are the snapshot theme's; when the system tints or
/// desaturates the widget (accented, vibrant) they become levels of the primary colour, and the accent goes to what is
/// marked `widgetAccentable()`.
public struct WidgetStyle {
    public let palette: WidgetPalette
    public let fullColor: Bool

    public init(palette: WidgetPalette, renderingMode: WidgetRenderingMode) {
        self.palette = palette
        fullColor = renderingMode == .fullColor
    }

    /// The theme of the system's appearance.
    public static func palette(for snapshot: WidgetSnapshot?, colorScheme: ColorScheme) -> WidgetPalette {
        guard let snapshot else { return colorScheme == .dark ? .defaultDark : .defaultLight }
        return WidgetPalette(colorScheme == .dark ? snapshot.darkTheme : snapshot.lightTheme)
    }

    public var background: Color { palette.background.color }
    public var ink: Color { fullColor ? palette.ink.color : .primary }
    public var muted: Color { fullColor ? palette.inkMuted.color : .secondary }
    public var line: Color { fullColor ? palette.line.color : Color.primary.opacity(0.18) }
    public var faintLine: Color { fullColor ? palette.line.color.opacity(0.6) : Color.primary.opacity(0.1) }
    public var brand: Color { fullColor ? palette.brand.color : .primary }
    public var onBrand: Color { fullColor ? palette.onBrand.color : Color.black.opacity(0.85) }
    public var nowLine: Color { fullColor ? palette.nowLine.color : .primary }
    public var weekend: Color { fullColor ? palette.weekend.color : Color.primary.opacity(0.05) }

    /// A card's or bar's fill: the list's card fill (`--pop-<hue>-card`), the theme's won't-do tint for won't do.
    public func cardFill(_ item: WidgetItem) -> Color {
        guard fullColor else { return Color.primary.opacity(0.14) }
        return item.state == .wontDo ? palette.wontDo.color : palette.hue(item.hue).card.color
    }

    /// A card's or bar's title and time on its fill (Neon's lit cards take near-black ones).
    public var cardInk: Color { fullColor ? palette.cardInk.color : .primary }
    public var cardMuted: Color { fullColor ? palette.cardInkMuted.color : .secondary }

    public func edge(_ item: WidgetItem) -> Color {
        fullColor ? palette.hue(item.hue).ink.color : .primary
    }

    public func priorityTone(_ priority: Int) -> Color {
        fullColor ? palette.priorityTone(priority).color : .secondary
    }

    /// A card's or row's opacity: done fades (keeping its colour), won't do more, an upcoming occurrence a little.
    public func opacity(_ item: WidgetItem) -> Double {
        switch item.state {
        case .done: Double(DopeShapes.doneOpacity)
        case .wontDo: palette.wontDoOpacity
        case .open: item.occurrence == nil ? 1 : Double(DopeShapes.occurrenceOpacity)
        }
    }

    /// The theme's system stand-in (its family's closest design: SF, New York, SF Rounded) at `size` and a CSS `weight`.
    /// Never the bundled family (ADR 0048): the system draws a widget in its own process, which knows only the fonts the
    /// extension registers by name, so a font the extension made from data drew nothing — the widget stayed on its grey
    /// placeholder on the owner's iPhone (iOS 26.6) while every in-process render looked right. `make check-ios` refuses
    /// any call into ThemeFonts from TPWidgetsUI.
    public func font(_ size: CGFloat, _ weight: Int = 400) -> Font {
        .system(size: size, weight: FontWeights.font(weight), design: palette.themeID.font.design.fontDesign)
    }

    /// The CSS weight of a card's title (the theme's `--weight-title`).
    public var titleWeight: Int { palette.tokens.titleWeight }
}

extension WidgetPalette {
    nonisolated public static let defaultLight = WidgetPalette(WidgetTheme(themeID: .light))
    nonisolated public static let defaultDark = WidgetPalette(WidgetTheme(themeID: .dark))
}

/// A widget's checkbox: TPDesign's box drawn statically (a widget cannot animate) inside a `Button(intent:)`, a 44-point
/// target where the layout has room, the toggle intent's label for VoiceOver.
struct WidgetCheckbox: View {
    let item: WidgetItem
    let title: String
    let style: WidgetStyle
    var side: CGFloat = 14

    var body: some View {
        let closed = item.state != .open
        Button(intent: ToggleTaskIntent(item: item, complete: !closed)) {
            CheckboxGlyph(state: item.state, priority: item.priority, style: style, side: side)
                .padding(4)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(closed ? Text("Reopen \(title)") : Text("Complete \(title)"))
        .accessibilityAddTraits(.isToggle)
    }
}

/// The box itself: open (a border toned by priority), done (filled, a check), won't do (a muted cross).
struct CheckboxGlyph: View {
    let state: WidgetItem.State
    let priority: Int
    let style: WidgetStyle
    let side: CGFloat

    var body: some View {
        let radius = DopeShapes.clamped(style.palette.tokens.shapes.radiusCheck * side / 18, side: side)
        let box = RoundedRectangle(cornerRadius: radius)
        let line = max(1.2, side / 12)
        ZStack {
            switch state {
            case .open:
                box.strokeBorder(style.priorityTone(priority), lineWidth: line)
            case .done:
                box.fill(style.ink)
                CheckPath().stroke(style.background, style: StrokeStyle(lineWidth: line, lineCap: .round, lineJoin: .round))
                    .padding(side * 0.2)
            case .wontDo:
                box.strokeBorder(style.muted, lineWidth: line)
                CrossPath().stroke(style.muted, style: StrokeStyle(lineWidth: line, lineCap: .round))
                    .padding(side * 0.28)
            }
        }
        .frame(width: side, height: side)
        .widgetAccentable()
    }
}

private struct CheckPath: Shape {
    nonisolated func path(in rect: CGRect) -> Path {
        var path = Path()
        path.move(to: CGPoint(x: rect.minX + rect.width * 0.08, y: rect.minY + rect.height * 0.55))
        path.addLine(to: CGPoint(x: rect.minX + rect.width * 0.38, y: rect.minY + rect.height * 0.84))
        path.addLine(to: CGPoint(x: rect.maxX - rect.width * 0.04, y: rect.minY + rect.height * 0.18))
        return path
    }
}

private struct CrossPath: Shape {
    nonisolated func path(in rect: CGRect) -> Path {
        var path = Path()
        path.move(to: CGPoint(x: rect.minX, y: rect.minY))
        path.addLine(to: CGPoint(x: rect.maxX, y: rect.maxY))
        path.move(to: CGPoint(x: rect.maxX, y: rect.minY))
        path.addLine(to: CGPoint(x: rect.minX, y: rect.maxY))
        return path
    }
}

/// What a data widget shows when it has nothing to draw: no snapshot yet, or signed out.
struct WidgetNotice: View {
    let title: LocalizedStringKey
    let detail: LocalizedStringKey?
    let style: WidgetStyle

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            Icon(.calendar, size: 18)
                .foregroundStyle(style.brand)
                .widgetAccentable()
            Spacer(minLength: 0)
            Text(title)
                .font(style.font(15, 600))
                .foregroundStyle(style.ink)
            if let detail {
                Text(detail)
                    .font(style.font(12))
                    .foregroundStyle(style.muted)
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .accessibilityElement(children: .combine)
    }
}
