// Port of apps/android/model/src/main/kotlin/com/todopia/model/settings/AppIcons.kt (`appIconName`,
// docs/specs/2026-11-29-app-icons-design.md §3; the web's `ui/app-icon.ts` and Android's twins are bound by the same
// corpus, proto/testdata/app-icons/cases.json): which of the 29 app icons the settings row asks for, and the names of
// the asset catalog's sets that hold it (iOS only: the icon set, and the small picture Settings shows).

/// The 14 themes' icons (the art's names); a theme id not here and not in `themeIcons` wears `default`.
public let appIconThemes: [String] = [
    "default", "paper", "sakura", "mint", "lavender", "nordic", "ann", "espresso", "christmas", "halloween", "olive",
    "forest", "neon", "midnight",
]

/// Theme ids whose icon has another name: both Defaults share one, Sakura's id is `blossom`, OLED wears Neon's.
private let themeIcons: [String: String] = [
    "light": "default",
    "dark": "default",
    "blossom": "sakura",
    "oled": "neon",
]

/// The Standard icon's name: the green brand mark, whatever the theme.
public let standardAppIcon = "standard"

/// Every icon's name, `standard` first, then `plastic-<icon>` and `real-<icon>` in `appIconThemes`' order.
public let appIconNames: [String] =
    [standardAppIcon] + appIconThemes.map { "plastic-\($0)" } + appIconThemes.map { "real-\($0)" }

/// The icon for a `style` and the theme choice: Standard is the brand mark; Plastic and Realistic wear the chosen theme's
/// icon: the Single `theme`, or under Match system (`theme == ""`) the light pick `themeLight` (`""` = Default Light).
/// The dark pick never matters, so the icon does not flip with the system's scheme.
public func appIconName(style: AppIconChoice, theme: String, themeLight: String) -> String {
    if style == .standard { return standardAppIcon }
    let id = !theme.isEmpty ? theme : !themeLight.isEmpty ? themeLight : "light"
    let icon = themeIcons[id] ?? (appIconThemes.contains(id) ? id : "default")
    return "\(style == .realistic ? "real" : "plastic")-\(icon)"
}

/// The icon the app's primary icon set (`AppIcon`) wears: what a new install shows before its first launch.
public let primaryAppIcon = "plastic-default"

/// The alternate icon set that wears `name` (`AppIcon-<name>` in App/Assets.xcassets), the value
/// `UIApplication.setAlternateIconName` takes; nil for the primary icon.
public func alternateIconName(_ name: String) -> String? {
    name == primaryAppIcon ? nil : "AppIcon-\(name)"
}

/// The image set of `name`'s small picture (`AppIconPreviews/AppIconPreview-<name>` in App/Assets.xcassets): what
/// Settings -> Appearance shows, since an app icon set cannot be read as an image.
public func appIconPreviewName(_ name: String) -> String { "AppIconPreview-\(name)" }
