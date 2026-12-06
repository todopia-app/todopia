// Port of apps/android/feature/account/src/main/kotlin/com/todopia/feature/account/SettingsAppearance.kt
// (web/src/lib/widgets/ThemePicker.svelte, features/account/AppearanceSection.svelte): Single theme or Match system, and
// a tile for every theme of the catalogue drawn in its own colours. A choice runs a settings command (a preference: no
// undo step). The web's try-on while hovering has no phone counterpart. Then the App icon row (app icons spec 2026-11-29
// §4; Android's SettingsAppIcon.kt, web AppIconPicker.svelte): the chosen theme's icon in each style.
import SwiftUI
import TPDesign
import TPModel
import UIKit

/// Appearance: the mode control, and the tiles in two groups (Light, Dark), each marking what is chosen.
struct AppearanceSection: View {
    @Environment(\.dope) private var dope
    let model: SettingsModel

    var body: some View {
        SettingsGroup(SettingsStrings.appearance) {
            SettingsRow(SettingsStrings.themeMode, fill: true) {
                SegmentedChoice(
                    label: SettingsStrings.themeMode,
                    options: [
                        ChoiceOption(value: ThemeMode.matchSystem, title: SettingsStrings.themeMatch),
                        ChoiceOption(value: ThemeMode.single, title: SettingsStrings.themeSingle),
                    ],
                    selection: model.themeMode,
                    select: model.setThemeMode
                )
            }
            RowDivider()
            VStack(alignment: .leading, spacing: 16) {
                if model.themeMode == .matchSystem {
                    Text(verbatim: SettingsStrings.themeMatchHint)
                        .dopeText(\.small)
                        .dopeInk(\.mutedForeground)
                        .fixedSize(horizontal: false, vertical: true)
                }
                themes(.light, title: SettingsStrings.themeLight)
                themes(.dark, title: SettingsStrings.themeDark)
            }
            .padding(.horizontal, 16)
            .padding(.top, 12)
            .padding(.bottom, 16)
            RowDivider()
            SettingsRow(SettingsStrings.appIcon, hint: SettingsStrings.appIconHint, fill: true) {
                HStack(alignment: .top, spacing: 12) {
                    ForEach(model.appIconTiles) { tile in
                        AppIconSwatch(tile: tile) { model.setAppIcon(tile.style) }
                    }
                }
                .padding(.bottom, 8)
            }
        }
    }

    private func themes(_ scheme: TPDesign.ThemeScheme, title: String) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(verbatim: title)
                .dopeText(\.small)
                .dopeInk(\.mutedForeground)
                .accessibilityAddTraits(.isHeader)
            LazyVGrid(columns: [GridItem(.adaptive(minimum: 100), spacing: 12, alignment: .top)], spacing: 12) {
                ForEach(model.themeTiles(scheme)) { tile in
                    ThemeSwatch(tile: tile) { model.chooseTheme(tile.theme) }
                }
            }
        }
    }
}

/// A theme's tile (web `ThemePicker` + `themes/tiles.ts`): the theme's page colour with its card in the corner, a bar in
/// its highlight and the pink, blue and green list dots, in the theme's own tokens (not the current theme's). The
/// marked tile has the web's ring (the current theme's highlight with a gap of its ground inside) and a check by its
/// name; announced as a selected button named by the theme's title.
struct ThemeSwatch: View {
    @Environment(\.dope) private var dope
    let tile: ThemeTile
    let action: () -> Void

    private static let ratio: CGFloat = 1.45
    private static let ring: CGFloat = 2
    private static let gap: CGFloat = 2

    var body: some View {
        let ours = dope.colors
        let theirs = tile.theme.tokens
        let radius = min(theirs.shapes.radiusMd, 16)
        let outer = radius + Self.ring + Self.gap
        Button(action: action) {
            VStack(alignment: .leading, spacing: 6) {
                swatch(theirs, radius: radius)
                    .padding(Self.ring + Self.gap)
                    .overlay {
                        if tile.isMarked {
                            RoundedRectangle(cornerRadius: outer).strokeBorder(ours.brand.color, lineWidth: Self.ring)
                        }
                    }
                HStack(spacing: 4) {
                    Text(verbatim: tile.title)
                        .dopeText(\.small)
                        .fontWeight(tile.isMarked ? .medium : .regular)
                        .foregroundStyle((tile.isMarked ? ours.foreground : ours.mutedForeground).color)
                        .lineLimit(1)
                    if tile.isMarked {
                        Icon(.check, size: 14).foregroundStyle(ours.brand.color)
                    }
                }
                .padding(.leading, Self.ring + Self.gap)
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(Text(verbatim: tile.title))
        .accessibilityAddTraits(tile.isMarked ? [.isButton, .isSelected] : .isButton)
    }

    private func swatch(_ theirs: ThemeTokens, radius: CGFloat) -> some View {
        let c = theirs.colors
        let shape = RoundedRectangle(cornerRadius: radius)
        return ZStack(alignment: .bottomTrailing) {
            VStack(alignment: .leading, spacing: 8) {
                Capsule().fill(c.brand.color).frame(maxWidth: .infinity).frame(height: 6).scaleEffect(x: 0.6, anchor: .leading)
                HStack(spacing: 4) {
                    Circle().fill(c.hues.pink.ink.color).frame(width: 8, height: 8)
                    Circle().fill(c.hues.blue.ink.color).frame(width: 8, height: 8)
                    Circle().fill(c.hues.green.ink.color).frame(width: 8, height: 8)
                }
            }
            .padding(8)
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
            .background(c.card.color, in: UnevenRoundedRectangle(topLeadingRadius: min(theirs.shapes.radiusSm, 12)))
            .padding(.top, 12)
            .padding(.leading, 18)
        }
        .aspectRatio(Self.ratio, contentMode: .fit)
        .frame(maxWidth: .infinity)
        .background(c.background.color)
        .clipShape(shape)
        .overlay { if !tile.isMarked { shape.strokeBorder(dope.colors.border.color, lineWidth: 1) } }
    }
}

/// One style of the App icon row: the icon as the Home Screen draws it (the system's rounded square) on the theme's
/// ground, the chosen one in the theme tiles' ring with a check by its name; announced as a selected button named by
/// the style. The picture is the asset catalog's small copy (`appIconPreviewName`): an app icon set cannot be read as an
/// image. Without it (a test host has no app catalog) the tile shows the ground only.
struct AppIconSwatch: View {
    @Environment(\.dope) private var dope
    let tile: AppIconTile
    let action: () -> Void

    private static let size: CGFloat = 56
    private static let pad: CGFloat = 6
    private static let ring: CGFloat = 2
    /// The Home Screen's continuous corner, in proportion to the icon (22.37 % of its side).
    private static let iconCorner: CGFloat = size * 0.2237

    var body: some View {
        let colors = dope.colors
        let frame = RoundedRectangle(cornerRadius: min(dope.shapes.radiusLg, 20))
        let icon = RoundedRectangle(cornerRadius: Self.iconCorner, style: .continuous)
        Button(action: action) {
            VStack(spacing: 6) {
                Group {
                    if let image = UIImage(named: appIconPreviewName(tile.icon)) {
                        Image(uiImage: image).resizable().interpolation(.high)
                    } else {
                        icon.fill(colors.muted.color)
                    }
                }
                .frame(width: Self.size, height: Self.size)
                .clipShape(icon)
                .padding(Self.pad)
                .background(colors.background.color, in: frame)
                .overlay {
                    if tile.isMarked {
                        frame.strokeBorder(colors.brand.color, lineWidth: Self.ring)
                    } else {
                        frame.strokeBorder(colors.border.color, lineWidth: 1)
                    }
                }
                HStack(spacing: 4) {
                    Text(verbatim: tile.title)
                        .dopeText(\.small)
                        .fontWeight(tile.isMarked ? .medium : .regular)
                        .foregroundStyle((tile.isMarked ? colors.foreground : colors.mutedForeground).color)
                        .lineLimit(1)
                    if tile.isMarked {
                        Icon(.check, size: 14).foregroundStyle(colors.brand.color)
                    }
                }
            }
            .frame(maxWidth: .infinity)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(Text(verbatim: tile.title))
        .accessibilityAddTraits(tile.isMarked ? [.isButton, .isSelected] : .isButton)
    }
}
