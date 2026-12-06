// Port of apps/android/ui/src/main/kotlin/com/todopia/ui/theme/DopeColors.kt
import CoreGraphics

/// The eight list hues (the web's `--pop-<hue>-*`). `neutral` is the Inbox and every list without a colour; a list's
/// stored hue key is `blue … neutral`, an empty or unknown key is neutral (``init(key:)``).
public nonisolated enum ListHue: String, CaseIterable, Sendable {
    case blue, green, red, orange, purple, pink, amber, neutral

    /// The stored key of the hue.
    public var key: String { rawValue }

    /// The hue named by a list's stored key; `""` and any unknown key are `neutral`.
    public init(key: String) {
        self = ListHue(rawValue: key) ?? .neutral
    }
}

/// One hue in one theme: `surface` fills a chip, a tag or a row's dot ring, `card` fills the calendar's cards, header bars
/// and ghost and the widgets' cards (the web's `--pop-<hue>-card`: the surface unless a theme lights its cards, Neon),
/// `ink` is a card's left edge, a bar's time and the list dot, `border` is the web's `--pop-<hue>-border` (barely used
/// there). The red, amber and blue inks are also the High, Medium and Low priority tones of a checkbox.
public nonisolated struct HuePalette: Sendable, Hashable {
    public let surface: RGBA
    public let border: RGBA
    public let ink: RGBA
    public let card: RGBA
}

/// A text shadow (the web's `--cover-text-shadow`, `0 <offsetY> <blur> <color>`), in points.
public nonisolated struct TextShadow: Sendable, Hashable {
    public let offsetY: CGFloat
    public let blur: CGFloat
    public let color: RGBA
}

/// A theme's own inks on a covered card or bar (the web's optional `--cover-text`, `--cover-time`, `--cover-input`,
/// `--cover-tone`, `--cover-primary`, `--cover-primary-foreground`, `--cover-text-shadow`): nil is the photo's white ink
/// every other theme uses (the calendar's and ``DopeColors/overPhoto()``'s defaults). Neon sets white text with a soft
/// dark shadow and a dark box on its clear photos.
public nonisolated struct CoverInks: Sendable, Hashable {
    public let text: RGBA?
    public let time: RGBA?
    public let input: RGBA?
    public let tone: RGBA?
    public let primary: RGBA?
    public let primaryForeground: RGBA?
    public let textShadow: TextShadow?

    init(
        text: RGBA? = nil, time: RGBA? = nil, input: RGBA? = nil, tone: RGBA? = nil, primary: RGBA? = nil,
        primaryForeground: RGBA? = nil, textShadow: TextShadow? = nil
    ) {
        self.text = text
        self.time = time
        self.input = input
        self.tone = tone
        self.primary = primary
        self.primaryForeground = primaryForeground
        self.textShadow = textShadow
    }
}

/// All eight hues of a theme.
public nonisolated struct ListHues: Sendable, Hashable {
    public let blue: HuePalette
    public let green: HuePalette
    public let red: HuePalette
    public let orange: HuePalette
    public let purple: HuePalette
    public let pink: HuePalette
    public let amber: HuePalette
    public let neutral: HuePalette

    public subscript(hue: ListHue) -> HuePalette {
        switch hue {
        case .blue: blue
        case .green: green
        case .red: red
        case .orange: orange
        case .purple: purple
        case .pink: pink
        case .amber: amber
        case .neutral: neutral
        }
    }
}

/// A task's priority, as the checkbox shows it.
public nonisolated enum Priority: Int, CaseIterable, Sendable {
    case none, low, medium, high
}

/// A theme's core colours: the web's tokens of the same names (`--card-foreground` is `cardForeground`, and so on).
public nonisolated struct DopeColors: Sendable, Hashable {
    public let isDark: Bool
    public let background: RGBA
    public let foreground: RGBA
    public let card: RGBA
    public let cardForeground: RGBA
    public let popover: RGBA
    public let popoverForeground: RGBA
    public let primary: RGBA
    public let primaryForeground: RGBA
    public let secondary: RGBA
    public let secondaryForeground: RGBA
    public let muted: RGBA
    public let mutedForeground: RGBA
    public let accent: RGBA
    public let accentForeground: RGBA
    public let destructive: RGBA
    public let destructiveForeground: RGBA
    public let border: RGBA
    public let input: RGBA
    public let ring: RGBA
    public let selectionRing: RGBA
    public let sidebar: RGBA
    public let sidebarForeground: RGBA
    public let sidebarAccent: RGBA
    public let sidebarBorder: RGBA
    /// The highlight: today's date pill, the day rings, the now line, the completion burst.
    public let brand: RGBA
    public let brandForeground: RGBA
    public let brandLine: RGBA
    public let scrim: RGBA
    public let hues: ListHues
    /// The title on a calendar card's fill (`HuePalette.card`): the foreground unless a theme lights its cards (Neon).
    public let cardText: RGBA
    /// A card's time and its ghost's text (`--card-text-muted`).
    public let cardTextMuted: RGBA
    /// A checked box on a card (`--card-check`, `--card-check-foreground`): the primary unless the card is lit.
    public let cardCheck: RGBA
    public let cardCheckForeground: RGBA
    /// The keyboard ring and a set's outline on a card without a cover (`--card-ring`, `--card-selection`).
    public let cardRing: RGBA
    public let cardSelection: RGBA
    /// What a card draws in its list's ink (a header bar's time), or nil: that ink (`--card-accent`, optional).
    public let cardAccent: RGBA?
    /// A won't-do card's and bar's fill (`--wont-do-tint`): the neutral surface, Neon's neutral card.
    public let wontDoTint: RGBA
    public let coverInks: CoverInks

    /// The palette of a list's hue.
    public func hue(_ hue: ListHue) -> HuePalette {
        hues[hue]
    }

    /// The checkbox's unchecked border for a priority (High red, Medium amber, Low blue; none the muted ink).
    public func priorityTone(_ priority: Priority) -> RGBA {
        switch priority {
        case .high: hues.red.ink
        case .medium: hues.amber.ink
        case .low: hues.blue.ink
        case .none: mutedForeground
        }
    }

    /// The colours of a control drawn on a cover photo (the web's `.cover` overrides on cards and bars): a light box
    /// (`--input` white 16 %, the unchecked border and a won't-do cross white 92 %), a white check fill with a dark
    /// check, and a ring's light track and white fill; a theme's `coverInks` replace the box's, the border's and the
    /// check's (Neon: a dark box). ``ThemeTokens`` keeps one per theme.
    public func overPhoto() -> DopeColors {
        with(
            primary: coverInks.primary ?? .white,
            primaryForeground: coverInks.primaryForeground ?? Self.photoInk,
            mutedForeground: coverInks.tone ?? RGBA.white.withAlpha(Self.photoTone),
            border: RGBA.white.withAlpha(Self.photoTrack),
            input: coverInks.input ?? RGBA.white.withAlpha(Self.photoInput),
            brand: .white,
            brandForeground: RGBA.black.withAlpha(Self.photoCheck)
        )
    }

    /// The colours of a checkbox on a calendar card without a cover (the web's `.card` / `.bar` `--primary` overrides):
    /// a checked box in `cardCheck` with a `cardCheckForeground` check (Neon's lit cards take a dark box); the theme's
    /// own colours in every other theme. ``ThemeTokens`` keeps one per theme.
    public func overCard() -> DopeColors {
        with(primary: cardCheck, primaryForeground: cardCheckForeground)
    }

    private func with(
        primary: RGBA? = nil, primaryForeground: RGBA? = nil, mutedForeground: RGBA? = nil, border: RGBA? = nil,
        input: RGBA? = nil, brand: RGBA? = nil, brandForeground: RGBA? = nil
    ) -> DopeColors {
        DopeColors(
            isDark: isDark, background: background, foreground: foreground, card: card, cardForeground: cardForeground,
            popover: popover, popoverForeground: popoverForeground,
            primary: primary ?? self.primary, primaryForeground: primaryForeground ?? self.primaryForeground,
            secondary: secondary, secondaryForeground: secondaryForeground, muted: muted,
            mutedForeground: mutedForeground ?? self.mutedForeground,
            accent: accent, accentForeground: accentForeground, destructive: destructive,
            destructiveForeground: destructiveForeground,
            border: border ?? self.border, input: input ?? self.input,
            ring: ring, selectionRing: selectionRing, sidebar: sidebar, sidebarForeground: sidebarForeground,
            sidebarAccent: sidebarAccent, sidebarBorder: sidebarBorder,
            brand: brand ?? self.brand, brandForeground: brandForeground ?? self.brandForeground,
            brandLine: brandLine, scrim: scrim, hues: hues,
            cardText: cardText, cardTextMuted: cardTextMuted, cardCheck: cardCheck,
            cardCheckForeground: cardCheckForeground, cardRing: cardRing, cardSelection: cardSelection,
            cardAccent: cardAccent, wontDoTint: wontDoTint, coverInks: coverInks
        )
    }

    /// Every colour of the theme, for tests that check no token is left out.
    var all: [RGBA] {
        [
            background, foreground, card, cardForeground, popover, popoverForeground, primary, primaryForeground,
            secondary, secondaryForeground, muted, mutedForeground, accent, accentForeground, destructive,
            destructiveForeground, border, input, ring, selectionRing, sidebar, sidebarForeground, sidebarAccent,
            sidebarBorder, brand, brandForeground, brandLine, scrim, cardText, cardTextMuted, cardCheck,
            cardCheckForeground, cardRing, cardSelection, wontDoTint,
        ] + ListHue.allCases.flatMap { hue in
            let palette = hues[hue]
            return [palette.surface, palette.border, palette.ink, palette.card]
        }
    }

    /// The web's `oklch(0.235 0.004 75)`, the check's ink on a white box over a photo.
    private static let photoInk = RGBA(0xFF1F_1E1C)
    private static let photoTone: Float = 0.92
    private static let photoInput: Float = 0.16
    private static let photoTrack: Float = 0.5
    private static let photoCheck: Float = 0.85
}
