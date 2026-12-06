// The calendar's style from a TPDesign theme (no Kotlin twin: Android's composables read `Dope.colors` / `Dope.shapes`
// / `Dope.type` themselves; here `CalendarStyle` is the renderer's only source, so the feature fills it once per theme).
// The renderer's built-in `CalendarStyle.standard` is Default Light / Dark as dynamic colours; a theme is one scheme,
// so its colours are fixed and the shell sets the window's interface style to the theme's (`ThemeScheme`).
public import TPDesign
import UIKit

extension CalendarStyle {
    /// The calendar in `theme`: its colours (the cards' fill and inks, `HuePalette.card` and `cardText`…), its covered
    /// cards' look, its card and checkbox shapes, its won't-do fade, its bundled font (the system design standing in
    /// should the files fail to read, ADR 0048) and its title weight (`ThemeTokens.titleWeight`).
    public init(theme: ThemeID) {
        let tokens = theme.tokens
        let c = tokens.colors
        let s = tokens.shapes
        let family = theme.font
        let design = family.design.systemDesign
        func font(_ size: CGFloat, _ weight: Int, _ style: UIFont.TextStyle, tabular: Bool = false) -> CalendarFont {
            if let themed = ThemeFonts.font(family, weight: weight, size: size, tabular: tabular) {
                return CalendarFont(base: themed.uiFont, textStyle: style)
            }
            var d = UIFont.systemFont(ofSize: size, weight: FontWeights.ui(weight)).fontDescriptor
            d = d.withDesign(design) ?? d
            if tabular {
                d = d.addingAttributes([
                    .featureSettings: [[
                        UIFontDescriptor.FeatureKey.type: kNumberSpacingType,
                        UIFontDescriptor.FeatureKey.selector: kMonospacedNumbersSelector,
                    ]],
                ])
            }
            return CalendarFont(base: UIFont(descriptor: d, size: size), textStyle: style)
        }
        let base = CalendarStyle.standard
        self.init(
            background: c.background.uiColor,
            foreground: c.foreground.uiColor,
            mutedForeground: c.mutedForeground.uiColor,
            border: c.border.uiColor,
            gridLine: c.border.withAlpha(c.border.alpha * 0.7).uiColor,
            // Android's `weekendWash`: black over a dark theme, a breath of ink over a light one (the widgets' too).
            weekendWash: (c.isDark ? RGBA.black.withAlpha(0.22) : c.foreground.withAlpha(0.04)).uiColor,
            nowLine: c.brand.uiColor,
            brand: c.brand.uiColor,
            brandForeground: c.brandForeground.uiColor,
            primary: c.primary.uiColor,
            primaryForeground: c.primaryForeground.uiColor,
            input: c.input.uiColor,
            wontDoTint: c.wontDoTint.uiColor,
            ring: c.ring.uiColor,
            hues: CalendarHue.allCases.map { hue in
                let p = c.hue(ListHue(hue))
                return CalendarHuePalette(surface: p.card.uiColor, ink: p.ink.uiColor)
            },
            cardText: c.cardText.uiColor,
            cardTextMuted: c.cardTextMuted.uiColor,
            cardCheck: c.cardCheck.uiColor,
            cardCheckForeground: c.cardCheckForeground.uiColor,
            cardAccent: c.cardAccent?.uiColor,
            cover: CalendarCoverLook(theme: tokens),
            cardTitle: font(15, tokens.titleWeight, .body),
            small: font(12, 400, .footnote),
            hourLabel: font(12, 400, .caption1, tabular: true),
            weekday: font(12, 500, .caption1),
            dayNumber: font(20, 400, .title3, tabular: true),
            gutter: base.gutter,
            dateRowHeight: base.dateRowHeight,
            cardRadius: s.radiusCalendarCard,
            cardEdge: s.cardEdge,
            checkBox: base.checkBox,
            checkRadius: s.radiusCheck,
            controlRadius: s.radiusControl,
            metrics: base.metrics,
            doneOpacity: base.doneOpacity,
            occurrenceOpacity: base.occurrenceOpacity,
            wontDoOpacity: Float(s.wontDoOpacity),
            sourceOpacity: base.sourceOpacity
        )
    }
}

extension CalendarCoverLook {
    /// A theme's covered card: the standard scrim and white ink, unless the theme's covers are clear (`coverLit`) or it
    /// sets its own cover inks and vignette (Neon).
    init(theme tokens: ThemeTokens) {
        let ink = tokens.colors.coverInks
        let base = CalendarCoverLook.standard
        self.init(
            lit: tokens.shapes.coverLit,
            vignette: tokens.shapes.coverVignette.map { v in
                CalendarVignette(
                    widthShare: v.widthShare, height: v.height,
                    colors: v.stops.map(\.color.uiColor), locations: v.stops.map(\.location)
                )
            },
            text: ink.text?.uiColor ?? base.text,
            time: ink.time?.uiColor ?? base.time,
            textShadow: ink.textShadow.map { CalendarTextShadow(offsetY: $0.offsetY, blur: $0.blur, color: $0.color.uiColor) },
            input: ink.input?.uiColor ?? base.input
        )
    }
}

extension ListHue {
    /// TPDesign's hue of the renderer's (the same eight, by name).
    init(_ hue: CalendarHue) {
        switch hue {
        case .blue: self = .blue
        case .green: self = .green
        case .red: self = .red
        case .orange: self = .orange
        case .purple: self = .purple
        case .pink: self = .pink
        case .amber: self = .amber
        case .neutral: self = .neutral
        }
    }
}
