// The calendar's look as one value (no Kotlin source: Android reads `Dope.colors` / `Dope.shapes` / `Dope.type` inside
// each composable; here the style is the only place a colour, a font or a size comes from, so TPDesign's themes can
// hand one in). The defaults are the Default Light / Dark theme of apps/android/ui/.../theme/ThemeData.kt (generated
// from web/src/lib/ui/tokens.css), as dynamic colours that follow the trait collection.
public import UIKit

/// One list hue in one theme: `surface` fills a card, a bar and the ghost (a theme's card fill, the web's
/// `--pop-<hue>-card`: the chip surface unless the theme lights its cards, Neon), `ink` is its left edge, a bar's time
/// and a lifted outline. The red, amber and blue inks are also the High, Medium and Low priority tones of a checkbox.
public struct CalendarHuePalette: Equatable {
    public var surface: UIColor
    public var ink: UIColor

    public init(surface: UIColor, ink: UIColor) {
        self.surface = surface
        self.ink = ink
    }
}

/// A soft shade behind a covered card's text (the web's `--cover-vignette`): an ellipse centred on the card's top-left
/// corner, its x radius `widthShare` of the card's width and its y radius `height` points, filled by `colors` at
/// `locations` (0...1 along the radius).
public struct CalendarVignette: Equatable {
    public var widthShare: CGFloat
    public var height: CGFloat
    public var colors: [UIColor]
    public var locations: [CGFloat]

    public init(widthShare: CGFloat, height: CGFloat, colors: [UIColor], locations: [CGFloat]) {
        precondition(colors.count == locations.count, "a vignette has a location per colour")
        self.widthShare = widthShare
        self.height = height
        self.colors = colors
        self.locations = locations
    }
}

/// A text shadow on a covered card (the web's `--cover-text-shadow`), in points.
public struct CalendarTextShadow: Equatable {
    public var offsetY: CGFloat
    public var blur: CGFloat
    public var color: UIColor

    public init(offsetY: CGFloat, blur: CGFloat, color: UIColor) {
        self.offsetY = offsetY
        self.blur = blur
        self.color = color
    }
}

/// How a covered card draws over its photo: a dark scrim under white text (every theme), or a clear photo (`lit`, the
/// web's `--cover-lit`) with an optional vignette, text shadow and its own box fill (Neon).
public struct CalendarCoverLook: Equatable {
    /// No scrim over the photo.
    public var lit: Bool
    public var vignette: CalendarVignette?
    public var text: UIColor
    public var time: UIColor
    public var textShadow: CalendarTextShadow?
    /// An open checkbox's fill on the photo (the web's `--cover-input`).
    public var input: UIColor

    public init(
        lit: Bool = false, vignette: CalendarVignette? = nil, text: UIColor = .white,
        time: UIColor = UIColor.white.withAlphaComponent(0.85), textShadow: CalendarTextShadow? = nil,
        input: UIColor = UIColor.black.withAlphaComponent(0.2)
    ) {
        self.lit = lit
        self.vignette = vignette
        self.text = text
        self.time = time
        self.textShadow = textShadow
        self.input = input
    }

    /// The photo under a dark scrim with white ink (every theme but Neon).
    public static let standard = CalendarCoverLook()
}

public struct CalendarStyle: Equatable {
    // ---- Colours ----
    public var background: UIColor
    public var foreground: UIColor
    public var mutedForeground: UIColor
    /// Separators: the date row's and the header's bottom line, day separators (at half strength in the header).
    public var border: UIColor
    /// The time grid's hour lines (quieter than the border).
    public var gridLine: UIColor
    /// Saturday's and Sunday's columns (`highlightWeekends`).
    public var weekendWash: UIColor
    /// The now line's dot and today's date mark.
    public var nowLine: UIColor
    public var brand: UIColor
    public var brandForeground: UIColor
    /// A checked checkbox's fill and its check.
    public var primary: UIColor
    public var primaryForeground: UIColor
    /// An unchecked checkbox's fill.
    public var input: UIColor
    /// A won't-do item's surface.
    public var wontDoTint: UIColor
    /// A card's, bar's and the ghost's title and time on their fill (the web's `--card-text`, `--card-text-muted`): the
    /// foreground and the muted ink unless a theme lights its cards (Neon).
    public var cardText: UIColor
    public var cardTextMuted: UIColor
    /// A checked box on a card or bar (`--card-check`, `--card-check-foreground`): the primary unless the card is lit.
    public var cardCheck: UIColor
    public var cardCheckForeground: UIColor
    /// A bar's time (`--card-accent`), or nil: the list's ink.
    public var cardAccent: UIColor?
    /// A covered card's look.
    public var cover: CalendarCoverLook
    /// A new task's ghost outline.
    public var ring: UIColor
    /// The eight list hues, in `CalendarHue` order.
    public var hues: [CalendarHuePalette]

    // ---- Type (resolved per trait collection: Dynamic Type) ----
    /// A card's or bar's title (600 weight).
    public var cardTitle: CalendarFont
    /// A card's time range, the ghost's text, the corner's "All day".
    public var small: CalendarFont
    public var hourLabel: CalendarFont
    public var weekday: CalendarFont
    public var dayNumber: CalendarFont

    // ---- Shapes and sizes ----
    /// The gutter's minimum width (the hour labels; 48 since they lost their AM / PM, owner 2026-11-30, was 56); the
    /// widest label at the user's text size widens it.
    public var gutter: CGFloat
    /// The date row's height.
    public var dateRowHeight: CGFloat
    /// A calendar card's and a header bar's corner.
    public var cardRadius: CGFloat
    /// The colour edge on a card's left (0: a theme without one).
    public var cardEdge: CGFloat
    /// A checkbox's box and its corner.
    public var checkBox: CGFloat
    public var checkRadius: CGFloat
    /// The today mark's corner (a capsule by default).
    public var controlRadius: CGFloat
    public var metrics: CalendarMetrics

    // ---- Opacities (the web's literals) ----
    public var doneOpacity: Float
    public var occurrenceOpacity: Float
    public var wontDoOpacity: Float
    /// A gesture's source item, dimmed in place.
    public var sourceOpacity: Float

    public init(
        background: UIColor,
        foreground: UIColor,
        mutedForeground: UIColor,
        border: UIColor,
        gridLine: UIColor,
        weekendWash: UIColor,
        nowLine: UIColor,
        brand: UIColor,
        brandForeground: UIColor,
        primary: UIColor,
        primaryForeground: UIColor,
        input: UIColor,
        wontDoTint: UIColor,
        ring: UIColor,
        hues: [CalendarHuePalette],
        cardText: UIColor? = nil,
        cardTextMuted: UIColor? = nil,
        cardCheck: UIColor? = nil,
        cardCheckForeground: UIColor? = nil,
        cardAccent: UIColor? = nil,
        cover: CalendarCoverLook = .standard,
        cardTitle: CalendarFont,
        small: CalendarFont,
        hourLabel: CalendarFont,
        weekday: CalendarFont,
        dayNumber: CalendarFont,
        gutter: CGFloat = 48,
        dateRowHeight: CGFloat = 62,
        cardRadius: CGFloat = 6,
        cardEdge: CGFloat = 3,
        checkBox: CGFloat = 16,
        checkRadius: CGFloat = 5,
        controlRadius: CGFloat = 9999,
        metrics: CalendarMetrics = CalendarMetrics(),
        doneOpacity: Float = 0.55,
        occurrenceOpacity: Float = 0.7,
        wontDoOpacity: Float = 0.4,
        sourceOpacity: Float = 0.4
    ) {
        precondition(hues.count == CalendarHue.allCases.count, "a style has one palette per list hue")
        self.background = background
        self.foreground = foreground
        self.mutedForeground = mutedForeground
        self.border = border
        self.gridLine = gridLine
        self.weekendWash = weekendWash
        self.nowLine = nowLine
        self.brand = brand
        self.brandForeground = brandForeground
        self.primary = primary
        self.primaryForeground = primaryForeground
        self.input = input
        self.wontDoTint = wontDoTint
        self.ring = ring
        self.hues = hues
        self.cardText = cardText ?? foreground
        self.cardTextMuted = cardTextMuted ?? mutedForeground
        self.cardCheck = cardCheck ?? primary
        self.cardCheckForeground = cardCheckForeground ?? primaryForeground
        self.cardAccent = cardAccent
        self.cover = cover
        self.cardTitle = cardTitle
        self.small = small
        self.hourLabel = hourLabel
        self.weekday = weekday
        self.dayNumber = dayNumber
        self.gutter = gutter
        self.dateRowHeight = dateRowHeight
        self.cardRadius = cardRadius
        self.cardEdge = cardEdge
        self.checkBox = checkBox
        self.checkRadius = checkRadius
        self.controlRadius = controlRadius
        self.metrics = metrics
        self.doneOpacity = doneOpacity
        self.occurrenceOpacity = occurrenceOpacity
        self.wontDoOpacity = wontDoOpacity
        self.sourceOpacity = sourceOpacity
    }

    public func hue(_ h: CalendarHue) -> CalendarHuePalette { hues[h.rawValue] }

    /// A checkbox's unchecked border: High red, Medium amber, Low blue, None muted.
    public func priorityTone(_ p: CalendarPriority) -> UIColor {
        switch p {
        case .high: hue(.red).ink
        case .medium: hue(.amber).ink
        case .low: hue(.blue).ink
        case .none: mutedForeground
        }
    }

    /// The opacity of a done, won't-do or upcoming item.
    public func opacity(_ s: ItemState) -> Float {
        if s.wontDo { return wontDoOpacity }
        if s.done { return doneOpacity }
        if s.virtual { return occurrenceOpacity }
        return 1
    }

    /// The default theme, light and dark by the trait collection; text scales with Dynamic Type.
    public static let standard = CalendarStyle(
        background: .dynamic(0xF3F0EB, 0x191512),
        foreground: .dynamic(0x32302D, 0xEEEBE5),
        mutedForeground: .dynamic(0x696660, 0xA7A49E),
        border: .dynamic(0xDFDCD5, 0x3B3732),
        gridLine: .dynamic(0xDFDCD5, 0x3B3732, alpha: 0.7),
        weekendWash: UIColor { t in
            t.userInterfaceStyle == .dark ? UIColor.black.withAlphaComponent(0.22) : UIColor(hex: 0x32302D, alpha: 0.04)
        },
        nowLine: .dynamic(0x3A3733, 0xD3D1CB),
        brand: .dynamic(0x3A3733, 0xD3D1CB),
        brandForeground: .dynamic(0xF7F5F1, 0x1C1A18),
        primary: .dynamic(0x1F1E1C, 0xEFEBE2),
        primaryForeground: .dynamic(0xFBFAF8, 0x1C1A18),
        input: .dynamic(0xFDFCF9, 0x292622),
        wontDoTint: .dynamic(0xF0EEEB, 0x2C2B29),
        ring: .dynamic(0x585550, 0xBAB7B2),
        hues: [
            CalendarHuePalette(surface: .dynamic(0xCAECFF, 0x153048), ink: .dynamic(0x0059AA, 0x83C4FF)),
            CalendarHuePalette(surface: .dynamic(0xCCF4D3, 0x1C3422), ink: .dynamic(0x005820, 0x83DC97)),
            CalendarHuePalette(surface: .dynamic(0xFFDEDA, 0x442321), ink: .dynamic(0xA51E24, 0xFFABA3)),
            CalendarHuePalette(surface: .dynamic(0xFFE1C6, 0x412714), ink: .dynamic(0x9F4500, 0xFFB57C)),
            CalendarHuePalette(surface: .dynamic(0xEAE1FF, 0x302844), ink: .dynamic(0x5E3BA3, 0xC6B3FF)),
            CalendarHuePalette(surface: .dynamic(0xFFDDFB, 0x3D2438), ink: .dynamic(0x902880, 0xF1A9E0)),
            CalendarHuePalette(surface: .dynamic(0xFCEABE, 0x372C11), ink: .dynamic(0x7C4C00, 0xEEC96C)),
            CalendarHuePalette(surface: .dynamic(0xF0EEEB, 0x2C2B29), ink: .dynamic(0x585550, 0xBAB7B2)),
        ],
        cardTitle: CalendarFont(15, .semibold, .body),
        small: CalendarFont(12, .regular, .footnote),
        hourLabel: CalendarFont(12, .regular, .caption1, tabular: true),
        weekday: CalendarFont(12, .medium, .caption1),
        dayNumber: CalendarFont(20, .regular, .title3, tabular: true)
    )
}

extension UIColor {
    convenience init(hex: UInt32, alpha: CGFloat = 1) {
        self.init(
            red: CGFloat((hex >> 16) & 0xFF) / 255,
            green: CGFloat((hex >> 8) & 0xFF) / 255,
            blue: CGFloat(hex & 0xFF) / 255,
            alpha: alpha
        )
    }

    /// A colour of a light and a dark value, resolved by the trait collection.
    static func dynamic(_ light: UInt32, _ dark: UInt32, alpha: CGFloat = 1) -> UIColor {
        let l = UIColor(hex: light, alpha: alpha)
        let d = UIColor(hex: dark, alpha: alpha)
        return UIColor { $0.userInterfaceStyle == .dark ? d : l }
    }
}

/// A font of the calendar: a base size and weight that scales with Dynamic Type as `textStyle` does, up to `maxScale`
/// times its base (a calendar of AX sizes keeps its density: owner's density bar, an iOS decision).
public struct CalendarFont: Equatable {
    public var base: UIFont
    public var textStyle: UIFont.TextStyle
    public var maxScale: CGFloat

    public init(_ size: CGFloat, _ weight: UIFont.Weight, _ textStyle: UIFont.TextStyle, tabular: Bool = false, maxScale: CGFloat = 1.5) {
        var font = UIFont.systemFont(ofSize: size, weight: weight)
        if tabular {
            let d = font.fontDescriptor.addingAttributes([
                .featureSettings: [[
                    UIFontDescriptor.FeatureKey.type: kNumberSpacingType,
                    UIFontDescriptor.FeatureKey.selector: kMonospacedNumbersSelector,
                ]],
            ])
            font = UIFont(descriptor: d, size: size)
        }
        self.init(base: font, textStyle: textStyle, maxScale: maxScale)
    }

    public init(base: UIFont, textStyle: UIFont.TextStyle, maxScale: CGFloat = 1.5) {
        self.base = base
        self.textStyle = textStyle
        self.maxScale = maxScale
    }

    /// The font for a trait collection's content size category.
    public func resolved(_ traits: UITraitCollection) -> UIFont {
        UIFontMetrics(forTextStyle: textStyle)
            .scaledFont(for: base, maximumPointSize: base.pointSize * maxScale, compatibleWith: traits)
    }
}
