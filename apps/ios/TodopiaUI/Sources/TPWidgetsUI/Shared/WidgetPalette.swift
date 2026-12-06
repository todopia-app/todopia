// The snapshot's theme (hex strings, TPShared) as colours a widget draws with, parsed once per timeline.
public import TPDesign
public import TPShared

/// `#RRGGBB` / `#RRGGBBAA` (the `#` optional) to and from TPDesign's colour value.
public nonisolated enum HexColor {
    /// The colour, or nil for anything that is not 6 or 8 hex digits.
    public static func parse(_ hex: String) -> RGBA? {
        var digits = Substring(hex)
        if digits.first == "#" { digits = digits.dropFirst() }
        guard digits.count == 6 || digits.count == 8, let value = UInt32(digits, radix: 16) else { return nil }
        let rgba = digits.count == 6 ? (value << 8) | 0xFF : value
        return RGBA(
            red: Float((rgba >> 24) & 0xFF) / 255,
            green: Float((rgba >> 16) & 0xFF) / 255,
            blue: Float((rgba >> 8) & 0xFF) / 255,
            alpha: Float(rgba & 0xFF) / 255
        )
    }

    /// `#RRGGBB`, or `#RRGGBBAA` when the colour is not opaque.
    public static func format(_ color: RGBA) -> String {
        func byte(_ channel: Float) -> String {
            let value = Int((min(1, max(0, channel)) * 255).rounded())
            let text = String(value, radix: 16, uppercase: true)
            return value < 16 ? "0" + text : text
        }
        let rgb = "#" + byte(color.red) + byte(color.green) + byte(color.blue)
        return color.alpha >= 1 ? rgb : rgb + byte(color.alpha)
    }
}

extension WidgetTheme {
    /// A TPDesign theme as a snapshot carries it: the previews', the placeholders' and the producer's one mapping.
    public nonisolated init(themeID: ThemeID) {
        let tokens = themeID.tokens
        let c = tokens.colors
        func hex(_ color: RGBA) -> String { HexColor.format(color) }
        self.init(
            id: themeID.id, dark: themeID.scheme == .dark,
            background: hex(c.background), surface: hex(c.card), ink: hex(c.foreground),
            inkMuted: hex(c.mutedForeground), line: hex(c.border), brand: hex(c.brand),
            onBrand: hex(c.brandForeground), nowLine: hex(c.brand),
            // The calendar's weekend wash (Android's `weekendWash`): black over a dark theme, a breath of ink over a light one.
            weekend: hex(c.isDark ? RGBA.black.withAlpha(0.22) : c.foreground.withAlpha(0.04)),
            hues: Dictionary(uniqueKeysWithValues: ListHue.allCases.map { hue in
                (hue.key, WidgetHue(surface: hex(c.hue(hue).surface), ink: hex(c.hue(hue).ink), card: hex(c.hue(hue).card)))
            }),
            priorityHigh: hex(c.priorityTone(.high)), priorityMedium: hex(c.priorityTone(.medium)),
            priorityLow: hex(c.priorityTone(.low)),
            cardRadius: Double(tokens.shapes.radiusCalendarCard), wontDoOpacity: Double(tokens.shapes.wontDoOpacity),
            cardInk: hex(c.cardText), cardInkMuted: hex(c.cardTextMuted), wontDo: hex(c.wontDoTint)
        )
    }
}

/// A snapshot theme parsed: every colour a value, every value present. A malformed colour (a newer or broken writer)
/// takes the matching colour of the Default theme of the same scheme, so a widget never draws a hole.
public nonisolated struct WidgetPalette: Sendable, Equatable {
    public struct Hue: Sendable, Equatable {
        public let surface: RGBA
        public let ink: RGBA
        /// A card's or bar's fill (the theme's `--pop-<hue>-card`: the surface unless the theme lights its cards).
        public let card: RGBA
    }

    /// The TPDesign theme of the same id (its shapes: checkbox corner, card edge, title weight); the Default of the
    /// scheme for an id this build does not know.
    public let themeID: ThemeID
    public let dark: Bool
    public let background: RGBA
    public let surface: RGBA
    public let ink: RGBA
    public let inkMuted: RGBA
    public let line: RGBA
    public let brand: RGBA
    public let onBrand: RGBA
    public let nowLine: RGBA
    public let weekend: RGBA
    /// The eight list hues by key (`ListHue`, the snapshot's `WidgetItem.hue`).
    public let hues: [ListHue: Hue]
    public let priorityHigh: RGBA
    public let priorityMedium: RGBA
    public let priorityLow: RGBA
    public let cardRadius: Double
    public let wontDoOpacity: Double
    /// A card's and bar's title and time on its fill (`--card-text`, `--card-text-muted`) and a won't-do card's fill.
    public let cardInk: RGBA
    public let cardInkMuted: RGBA
    public let wontDo: RGBA

    public init(_ theme: WidgetTheme) {
        let fallbackID: ThemeID = theme.dark ? .dark : .light
        themeID = ThemeID(id: theme.id) ?? fallbackID
        dark = theme.dark
        let base = theme.id == fallbackID.id ? nil : Self.base(fallbackID)
        func color(_ hex: String, _ key: KeyPath<WidgetPalette, RGBA>) -> RGBA {
            HexColor.parse(hex) ?? base?[keyPath: key] ?? .black
        }
        background = color(theme.background, \.background)
        surface = color(theme.surface, \.surface)
        ink = color(theme.ink, \.ink)
        inkMuted = color(theme.inkMuted, \.inkMuted)
        line = color(theme.line, \.line)
        brand = color(theme.brand, \.brand)
        onBrand = color(theme.onBrand, \.onBrand)
        nowLine = color(theme.nowLine, \.nowLine)
        weekend = color(theme.weekend, \.weekend)
        var hues: [ListHue: Hue] = [:]
        for hue in ListHue.allCases {
            let given = theme.hues[hue.key]
            let fallback = base?.hues[hue] ?? Hue(surface: .white, ink: .black, card: .white)
            let surface = given.flatMap { HexColor.parse($0.surface) } ?? fallback.surface
            hues[hue] = Hue(
                surface: surface,
                ink: given.flatMap { HexColor.parse($0.ink) } ?? fallback.ink,
                // An older snapshot has no card fill: the surface, as before.
                card: given.flatMap { $0.card.flatMap(HexColor.parse) } ?? surface
            )
        }
        self.hues = hues
        priorityHigh = color(theme.priorityHigh, \.priorityHigh)
        priorityMedium = color(theme.priorityMedium, \.priorityMedium)
        priorityLow = color(theme.priorityLow, \.priorityLow)
        cardRadius = theme.cardRadius.isFinite ? min(max(theme.cardRadius, 0), 12) : 3
        wontDoOpacity = theme.wontDoOpacity.isFinite ? min(max(theme.wontDoOpacity, 0.1), 1) : 0.4
        // An older snapshot has no card inks: the ink, the muted ink and the neutral surface, as before.
        cardInk = theme.cardInk.flatMap(HexColor.parse) ?? ink
        cardInkMuted = theme.cardInkMuted.flatMap(HexColor.parse) ?? inkMuted
        wontDo = theme.wontDo.flatMap(HexColor.parse) ?? hues[.neutral]?.surface ?? surface
    }

    /// The Default palettes, made once.
    private static let defaults: [ThemeID: WidgetPalette] = [
        .light: WidgetPalette(WidgetTheme(themeID: .light)),
        .dark: WidgetPalette(WidgetTheme(themeID: .dark)),
    ]

    private static func base(_ id: ThemeID) -> WidgetPalette? { defaults[id] }

    /// A list's hue by its key; an empty or unknown key is the neutral hue (Inbox's), as TPDesign's `ListHue(key:)`.
    public func hue(_ key: String) -> Hue {
        hues[ListHue(key: key)] ?? Hue(surface: surface, ink: inkMuted, card: surface)
    }

    /// The neutral hue (Inbox).
    public var neutral: Hue { hue(ListHue.neutral.key) }

    /// The unchecked box's border for a priority (0 none … 3 high).
    public func priorityTone(_ priority: Int) -> RGBA {
        switch priority {
        case 3: priorityHigh
        case 2: priorityMedium
        case 1: priorityLow
        default: inkMuted
        }
    }

    /// The TPDesign shapes of the theme (the checkbox's corner, the card edge, the title weight).
    public var tokens: ThemeTokens { themeID.tokens }
}
