// Port of apps/android/ui/src/main/kotlin/com/todopia/ui/theme/DopeTheme.kt
// Compose's CompositionLocals become one value in two places: SwiftUI's environment (`\.dope`) and, for UIKit views,
// a custom trait (`traitCollection.dope`). The two are bridged, so a hosting controller shows SwiftUI what the
// UIKit tree sets and the other way round.

import SwiftUI
import UIKit

/// The theme on screen and what it provides: its colours, shapes and type scale (`Dope.colors.brand`,
/// `Dope.shapes.control`, `Dope.type.body` on Android).
public nonisolated struct Dope: Sendable, Hashable {
    public let theme: ThemeID

    public init(_ theme: ThemeID) {
        self.theme = theme
    }

    public var tokens: ThemeTokens { theme.tokens }
    public var colors: DopeColors { tokens.colors }
    public var shapes: DopeShapes { tokens.shapes }
    /// The colours of a control drawn on a cover photo (``DopeColors/overPhoto()``).
    public var onPhoto: DopeColors { tokens.onPhoto }
    public var type: DopeTypography { DopeTypography(theme: theme) }
}

// MARK: SwiftUI

/// The theme id in SwiftUI's environment, bridged to ``ThemeTrait`` so UIKit hosting controllers carry it.
private nonisolated struct ThemeIDKey: UITraitBridgedEnvironmentKey {
    static let defaultValue = ThemeID.light

    static func read(from traitCollection: UITraitCollection) -> ThemeID {
        traitCollection[ThemeTrait.self]
    }

    static func write(to mutableTraits: inout any UIMutableTraits, value: ThemeID) {
        mutableTraits[ThemeTrait.self] = value
    }
}

extension EnvironmentValues {
    /// The theme on screen (set it with ``SwiftUICore/View/dopeTheme(_:)``).
    public var themeID: ThemeID {
        get { self[ThemeIDKey.self] }
        set { self[ThemeIDKey.self] = newValue }
    }

    /// The tokens of the theme on screen.
    public var dope: Dope { Dope(themeID) }
}

extension View {
    /// Provides one theme to the view: the environment's theme and, as the content colour, its foreground. A root view
    /// also takes `preferredColorScheme(theme.scheme.colorScheme)` so system controls follow the theme's scheme.
    public func dopeTheme(_ theme: ThemeID) -> some View {
        environment(\.themeID, theme).foregroundStyle(theme.tokens.colors.foreground.color)
    }

    /// Provides the theme a synced choice resolves to for the system's scheme.
    public func dopeTheme(_ choice: ThemeChoice, colorScheme: ColorScheme) -> some View {
        dopeTheme(resolveTheme(choice, colorScheme: colorScheme))
    }

    /// Animates `value` with one of the theme's motion tokens, or not at all under Reduce Motion.
    public func dopeAnimation<Value: Equatable>(
        _ token: KeyPath<DopeMotion, Animation?> = \.base, value: Value
    ) -> some View {
        modifier(DopeAnimationModifier(token: token, value: value))
    }

    /// Sets the font, line height and tracking of a style of the theme's type scale, scaled with Dynamic Type.
    public func dopeText(_ style: KeyPath<DopeTypography, DopeTextStyle> = \.body) -> some View {
        modifier(DopeTextModifier(style: style))
    }

    /// Colours the foreground with a token of the theme.
    public func dopeInk(_ token: KeyPath<DopeColors, RGBA>) -> some View {
        modifier(DopeInkModifier(token: token))
    }
}

private struct DopeAnimationModifier<Value: Equatable>: ViewModifier {
    let token: KeyPath<DopeMotion, Animation?>
    let value: Value
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    func body(content: Content) -> some View {
        content.animation(DopeMotion(reduceMotion: reduceMotion)[keyPath: token], value: value)
    }
}

private struct DopeTextModifier: ViewModifier {
    let style: KeyPath<DopeTypography, DopeTextStyle>
    @Environment(\.dope) private var dope
    @ScaledMetric private var size: CGFloat

    init(style: KeyPath<DopeTypography, DopeTextStyle>) {
        self.style = style
        // The size and the curve do not depend on the theme; its design and weight do (read in `body`).
        let base = DopeTypography(design: .sans)[keyPath: style]
        _size = ScaledMetric(wrappedValue: base.size, relativeTo: base.category.fontTextStyle)
    }

    func body(content: Content) -> some View {
        let text = dope.type[keyPath: style]
        content
            .font(text.font(pointSize: size))
            .lineSpacing(text.lineSpacing(pointSize: size))
            .tracking(text.tracking * size)
    }
}

private struct DopeInkModifier: ViewModifier {
    let token: KeyPath<DopeColors, RGBA>
    @Environment(\.dope) private var dope

    func body(content: Content) -> some View {
        content.foregroundStyle(dope.colors[keyPath: token].color)
    }
}

// MARK: UIKit

/// The theme id as a trait: set it on a window's or a controller's `traitOverrides`, read it anywhere below
/// (`traitCollection.dope`), and register for its changes (`registerForTraitChanges([ThemeTrait.self])`).
public nonisolated struct ThemeTrait: UITraitDefinition {
    public static let defaultValue = ThemeID.light
    public static let affectsColorAppearance = true
    public static let identifier = "app.todopia.theme"
    public static let name = "Todopia theme"
}

extension UITraitCollection {
    /// The theme in effect (Default Light when none was set).
    public var themeID: ThemeID { self[ThemeTrait.self] }

    /// The tokens of the theme in effect.
    public var dope: Dope { Dope(themeID) }
}

extension UIMutableTraits {
    /// The theme, for `traitOverrides` and `UITraitCollection(mutations:)`.
    public var themeID: ThemeID {
        get { self[ThemeTrait.self] }
        set { self[ThemeTrait.self] = newValue }
    }
}

extension UIColor {
    /// A colour that resolves to a token of whichever theme the view it is used in has (the trait), so UIKit views
    /// follow a theme change without being told. Not for `CGColor` use (a layer's colour resolves it with
    /// `resolvedColor(with:)` on a trait change).
    public static func dope(_ token: KeyPath<DopeColors, RGBA>) -> UIColor {
        UIColor { traits in traits.dope.colors[keyPath: token].uiColor }
    }
}
