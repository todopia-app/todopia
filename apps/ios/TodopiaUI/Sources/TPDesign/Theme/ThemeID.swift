// Port of apps/android/ui/src/main/kotlin/com/todopia/ui/theme/ThemeId.kt

import SwiftUI
import UIKit

/// Whether a theme is light or dark.
public nonisolated enum ThemeScheme: String, Sendable {
    case light, dark

    /// SwiftUI's colour scheme, for `preferredColorScheme` at the root.
    public var colorScheme: ColorScheme {
        self == .dark ? .dark : .light
    }

    /// UIKit's interface style, for a window's or a controller's `overrideUserInterfaceStyle`.
    public var userInterfaceStyle: UIUserInterfaceStyle {
        self == .dark ? .dark : .light
    }
}

/// The catalog of themes, in the web's order (`web/src/lib/ui/themes/catalog.ts`). `id` is the synced value
/// (`user_settings.theme / theme_light / theme_dark`): 1-32 characters of a-z, 0-9 and -; Sakura keeps the id `blossom`.
/// The raw value is the id, so it is also what a trait or an environment carries.
public nonisolated enum ThemeID: String, CaseIterable, Sendable, Hashable {
    case light
    case dark
    case paper
    case blossom
    case mint
    case lavender
    case nordic
    case ann
    case espresso
    case christmas
    case halloween
    case olive
    case forest
    case oled
    case neon
    case midnight

    /// The synced value.
    public var id: String { rawValue }

    /// The theme with a synced id, or nil (empty or unknown).
    public init?(id: String) {
        self.init(rawValue: id)
    }

    /// The name shown to the user.
    public var title: String {
        switch self {
        case .light: "Default Light"
        case .dark: "Default Dark"
        case .paper: "Paper"
        case .blossom: "Sakura"
        case .mint: "Mint"
        case .lavender: "Lavender"
        case .nordic: "Nordic"
        case .ann: "Ann"
        case .espresso: "Espresso"
        case .christmas: "Christmas"
        case .halloween: "Halloween"
        case .olive: "Olive"
        case .forest: "Forest"
        case .oled: "OLED"
        case .neon: "Neon"
        case .midnight: "Midnight"
        }
    }

    public var scheme: ThemeScheme {
        switch self {
        case .light, .paper, .blossom, .mint, .lavender, .nordic, .ann: .light
        case .dark, .espresso, .christmas, .halloween, .olive, .forest, .oled, .neon, .midnight: .dark
        }
    }

    /// The theme's typeface: the web's family and its bundled files (the theme CSS's `@font-face` rules, ADR 0048), and
    /// the system design that stands in should the files fail to read (``ThemeFont``).
    public var font: ThemeFont {
        switch self {
        case .light, .dark: ThemeFont("Inter", faces: .variable(stem: "inter"), design: .sans)
        case .paper: ThemeFont("Literata", faces: .variable(stem: "literata"), design: .serif)
        case .blossom: ThemeFont("Rubik", faces: .variable(stem: "rubik"), design: .rounded)
        case .mint: ThemeFont("Nunito Sans", faces: .variable(stem: "nunito-sans"), design: .sans)
        case .lavender: ThemeFont("Lora", faces: .variable(stem: "lora"), design: .serif)
        case .nordic: ThemeFont("IBM Plex Sans", faces: .variable(stem: "ibm-plex-sans"), design: .sans)
        case .ann: ThemeFont("Shantell Sans", faces: .variable(stem: "shantell-sans"), design: .rounded)
        case .espresso: ThemeFont("Source Serif 4", faces: .variable(stem: "source-serif-4"), design: .serif)
        case .christmas: ThemeFont("Merriweather", faces: .variable(stem: "merriweather"), design: .serif)
        case .halloween:
            ThemeFont("Philosopher", weights: [400, 700], faces: .fixed(stem: "philosopher"), design: .sans)
        case .olive: ThemeFont("Fira Sans", faces: .fixed(stem: "fira-sans"), design: .sans)
        case .forest:
            ThemeFont("Alegreya Sans", weights: [400, 500, 700], faces: .fixed(stem: "alegreya-sans"), design: .sans)
        case .oled, .neon: ThemeFont("Geist", faces: .variable(stem: "geist"), design: .sans)
        case .midnight: ThemeFont("Commissioner", faces: .variable(stem: "commissioner"), design: .sans)
        }
    }
}

/// A theme's data: what every component reads. `titleWeight` is the weight of a task's title on the calendar's cards
/// and bars (web `--weight-title`): each theme's font has its own (600 drew too bold in some).
public nonisolated struct ThemeTokens: Sendable, Hashable {
    public let colors: DopeColors
    public let shapes: DopeShapes
    public let titleWeight: Int
    /// `colors` as a control on a cover photo sees them (``DopeColors/overPhoto()``), made once per theme.
    public let onPhoto: DopeColors
    /// `colors` as a checkbox on a calendar card without a cover sees them (``DopeColors/overCard()``: a checked box in
    /// `cardCheck`), made once per theme; equal to `colors` in every theme but Neon.
    public let onCard: DopeColors

    init(colors: DopeColors, shapes: DopeShapes, titleWeight: Int) {
        self.colors = colors
        self.shapes = shapes
        self.titleWeight = titleWeight
        self.onPhoto = colors.overPhoto()
        self.onCard = colors.overCard()
    }
}

/// The three synced values, raw.
public nonisolated struct ThemeChoice: Sendable, Hashable {
    /// The Single theme's id; `""` = Match system.
    public var theme: String
    /// Match system's light-mode pick; `""` = Default Light.
    public var light: String
    /// Match system's dark-mode pick; `""` = Default Dark.
    public var dark: String

    public init(theme: String = "", light: String = "", dark: String = "") {
        self.theme = theme
        self.light = light
        self.dark = dark
    }
}

/// The theme on screen (port of `resolveTheme`, web/src/lib/ui/themes/catalog.ts): the Single theme when one is set (an
/// unknown id: the Default of the system's scheme), else Match system's pick for the system's scheme (an empty or
/// unknown pick: that slot's Default).
public nonisolated func resolveTheme(_ choice: ThemeChoice, systemDark: Bool) -> ThemeID {
    let fallback: ThemeID = systemDark ? .dark : .light
    if !choice.theme.isEmpty { return ThemeID(id: choice.theme) ?? fallback }
    return ThemeID(id: systemDark ? choice.dark : choice.light) ?? fallback
}

/// The theme on screen for the system's appearance (`traitCollection.userInterfaceStyle` or the environment's scheme).
public nonisolated func resolveTheme(_ choice: ThemeChoice, systemStyle: UIUserInterfaceStyle) -> ThemeID {
    resolveTheme(choice, systemDark: systemStyle == .dark)
}

/// The theme on screen for SwiftUI's colour scheme.
public nonisolated func resolveTheme(_ choice: ThemeChoice, colorScheme: ColorScheme) -> ThemeID {
    resolveTheme(choice, systemDark: colorScheme == .dark)
}
