// Port of apps/android/app/src/main/kotlin/com/todopia/app/wiring/ThemeState.kt: the synced theme choice as the app
// applies it, mirrored on the device so the first frame of a cold start (before the store hydrates, while signed out,
// the capture screen) paints the last theme, as the web's boot script and Android's mirror do.
public import Foundation
public import Observation
public import TPDesign
public import TPProto
import UIKit

/// The theme on screen: the synced choice (`user_settings.theme / theme_light / theme_dark`) resolved with the system's
/// appearance (`resolveTheme`). Main actor.
@Observable
@MainActor
public final class ThemeState {
    public private(set) var choice: ThemeChoice
    /// The system's appearance (the scene's own traits, which a window's override does not change).
    public private(set) var systemDark: Bool

    @ObservationIgnored private let defaults: UserDefaults

    /// The theme the whole UI shows.
    public var resolved: ThemeID { resolveTheme(choice, systemDark: systemDark) }

    /// Reads the device's mirror of the last synced choice (empty on a fresh install: Match system with the Defaults).
    public init(defaults: UserDefaults, systemDark: Bool) {
        self.defaults = defaults
        self.systemDark = systemDark
        choice = ThemeChoice(
            theme: defaults.string(forKey: Keys.theme) ?? "",
            light: defaults.string(forKey: Keys.light) ?? "",
            dark: defaults.string(forKey: Keys.dark) ?? ""
        )
        Self.prepareFonts(of: choice)
    }

    /// Reads the fonts the choice draws in (its light and its dark pick) off the main actor, so the first frame of a
    /// themed screen finds them loaded (ADR 0048); a font asked for sooner loads on first use instead.
    private static func prepareFonts(of choice: ThemeChoice) {
        let fonts = Set([false, true].map { resolveTheme(choice, systemDark: $0).font })
        Task.detached(priority: .userInitiated) {
            for font in fonts { ThemeFonts.prepare(font) }
        }
    }

    /// The settings row changed (or the store hydrated). nil — no row yet (before the first bootstrap) — keeps the
    /// mirror's choice, so a fresh session does not flash the Defaults.
    public func update(from settings: PbUserSettings?) {
        guard let settings else { return }
        let next = ThemeChoice(theme: settings.theme, light: settings.themeLight, dark: settings.themeDark)
        guard next != choice else { return }
        choice = next
        Self.prepareFonts(of: next)
        defaults.set(next.theme, forKey: Keys.theme)
        defaults.set(next.light, forKey: Keys.light)
        defaults.set(next.dark, forKey: Keys.dark)
    }

    /// The system's appearance changed (a scene's trait change).
    public func systemAppearance(dark: Bool) {
        if systemDark != dark { systemDark = dark }
    }

    /// The UIKit side of the theme for every window of `scenes`: the theme trait (UIKit views read
    /// `traitCollection.dope`), the interface style (system sheets, menus, the keyboard) and the tint.
    public func apply(to scenes: some Sequence<UIScene>) {
        let theme = resolved
        for case let scene as UIWindowScene in scenes {
            for window in scene.windows { Self.apply(theme, to: window) }
        }
    }

    static func apply(_ theme: ThemeID, to window: UIWindow) {
        // Reading an override that was never set raises: ask first.
        let overrides = window.traitOverrides
        if !overrides.contains(ThemeTrait.self) || overrides.themeID != theme { window.traitOverrides.themeID = theme }
        let style = theme.scheme.userInterfaceStyle
        if window.overrideUserInterfaceStyle != style { window.overrideUserInterfaceStyle = style }
        window.tintColor = theme.tokens.colors.brand.uiColor
    }

    enum Keys {
        static let theme = "tp.theme"
        static let light = "tp.theme_light"
        static let dark = "tp.theme_dark"
    }
}
