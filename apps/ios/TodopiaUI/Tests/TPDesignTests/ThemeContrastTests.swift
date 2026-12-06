// Port of the contrast guard of web/src/lib/ui/tokens.test.ts ("contrast of the token pairs (WCAG AA)") over the
// tokens the Android / iOS themes carry. The web's pairs of a token these themes lack (`--sidebar-accent-foreground`)
// are left out.
import Testing

@testable import TPDesign

struct ThemeContrastTests {
    private static let text = 4.5
    private static let nonText = 3.0

    /// A pair of tokens: the foreground token, its ground, the minimum ratio.
    private struct Pair: Sendable {
        let name: String
        let foreground: @Sendable (DopeColors) -> RGBA
        let background: @Sendable (DopeColors) -> RGBA
        let minimum: Double
    }

    /// A pair the owner chose below AA (the web's `KNOWN_LOAM_FAILURES`): Ann's today pill, white on `#F55DE0`. The
    /// test still checks it is below the minimum and near its measured ratio, so a change of the values is noticed.
    private static let knownFailures: [(theme: ThemeID, name: String, measured: Double)] = [
        (.ann, "brandForeground on brand", 2.79)
    ]

    private static let pairs: [Pair] = {
        func pair(
            _ foreground: String, _ fg: @escaping @Sendable (DopeColors) -> RGBA, _ background: String,
            _ bg: @escaping @Sendable (DopeColors) -> RGBA, _ minimum: Double
        ) -> Pair {
            Pair(name: "\(foreground) on \(background)", foreground: fg, background: bg, minimum: minimum)
        }
        var pairs: [Pair] = [
            pair("foreground", { $0.foreground }, "background", { $0.background }, text),
            pair("cardForeground", { $0.cardForeground }, "card", { $0.card }, text),
            pair("popoverForeground", { $0.popoverForeground }, "popover", { $0.popover }, text),
            pair("mutedForeground", { $0.mutedForeground }, "background", { $0.background }, text),
            pair("mutedForeground", { $0.mutedForeground }, "card", { $0.card }, text),
            pair("mutedForeground", { $0.mutedForeground }, "popover", { $0.popover }, text),
            pair("primaryForeground", { $0.primaryForeground }, "primary", { $0.primary }, text),
            // Today's date pill: the highlight with its ink.
            pair("brandForeground", { $0.brandForeground }, "brand", { $0.brand }, text),
            pair("secondaryForeground", { $0.secondaryForeground }, "secondary", { $0.secondary }, text),
            pair("accentForeground", { $0.accentForeground }, "accent", { $0.accent }, text),
            pair("popoverForeground", { $0.popoverForeground }, "accent", { $0.accent }, text),
            pair("foreground", { $0.foreground }, "input", { $0.input }, text),
            pair("mutedForeground", { $0.mutedForeground }, "input", { $0.input }, text),
            pair("secondaryForeground", { $0.secondaryForeground }, "accent", { $0.accent }, text),
            pair("sidebarForeground", { $0.sidebarForeground }, "sidebar", { $0.sidebar }, text),
            pair("foreground", { $0.foreground }, "sidebar", { $0.sidebar }, text),
            pair("mutedForeground", { $0.mutedForeground }, "sidebar", { $0.sidebar }, text),
            pair("foreground", { $0.foreground }, "accent", { $0.accent }, text),
            pair("foreground", { $0.foreground }, "card", { $0.card }, text),
            pair("foreground", { $0.foreground }, "muted", { $0.muted }, text),
            pair("secondaryForeground", { $0.secondaryForeground }, "background", { $0.background }, text),
            // Error and danger text is the red ink; `destructive` is only a border or a fill.
            pair("red ink", { $0.hues.red.ink }, "background", { $0.background }, text),
            pair("red ink", { $0.hues.red.ink }, "card", { $0.card }, text),
            pair("red ink", { $0.hues.red.ink }, "popover", { $0.popover }, text),
            pair("red ink", { $0.hues.red.ink }, "accent", { $0.accent }, text),
            // Focus rings and non-text marks.
            pair("ring", { $0.ring }, "background", { $0.background }, nonText),
            pair("ring", { $0.ring }, "card", { $0.card }, nonText),
            pair("ring", { $0.ring }, "popover", { $0.popover }, nonText),
            pair("ring", { $0.ring }, "input", { $0.input }, nonText),
            pair("ring", { $0.ring }, "accent", { $0.accent }, nonText),
            pair("ring", { $0.ring }, "sidebar", { $0.sidebar }, nonText),
            pair("mutedForeground", { $0.mutedForeground }, "accent", { $0.accent }, nonText),
            pair("destructive", { $0.destructive }, "popover", { $0.popover }, nonText),
            pair("primary", { $0.primary }, "sidebar", { $0.sidebar }, nonText),
            pair("primary", { $0.primary }, "accent", { $0.accent }, nonText),
            pair("primary", { $0.primary }, "background", { $0.background }, nonText),
            pair("primary", { $0.primary }, "card", { $0.card }, nonText),
            pair("primary", { $0.primary }, "popover", { $0.popover }, nonText),
            pair("red ink", { $0.hues.red.ink }, "input", { $0.input }, nonText),
            pair("brandLine", { $0.brandLine }, "background", { $0.background }, nonText),
        ]
        // The checkbox's priority tones (red, amber, blue) unchecked, on the sidebar, a hovered row, an input and a menu.
        for hue in [ListHue.red, .amber, .blue] {
            for (name, ground) in [("sidebar", \DopeColors.sidebar), ("accent", \.accent), ("input", \.input), ("popover", \.popover)] {
                pairs.append(pair("\(hue.key) ink", { $0.hue(hue).ink }, name, { $0[keyPath: ground] }, nonText))
            }
        }
        for hue in ListHue.allCases {
            // The calendar's fill (`--pop-<hue>-card`, the surface unless a theme lights its cards, Neon) under the
            // card's text, its time, a checked box and the rings (the web's pairs).
            let card: @Sendable (DopeColors) -> RGBA = { $0.hue(hue).card }
            pairs.append(pair("cardText", { $0.cardText }, "\(hue.key) card", card, text))
            pairs.append(pair("cardTextMuted", { $0.cardTextMuted }, "\(hue.key) card", card, nonText))
            pairs.append(pair("cardCheck", { $0.cardCheck }, "\(hue.key) card", card, nonText))
            pairs.append(pair("cardRing", { $0.cardRing }, "\(hue.key) card", card, nonText))
            pairs.append(pair("cardSelection", { $0.cardSelection }, "\(hue.key) card", card, nonText))
        }
        pairs.append(pair("cardCheckForeground", { $0.cardCheckForeground }, "cardCheck", { $0.cardCheck }, nonText))
        for hue in ListHue.allCases {
            // A card or bar: the list's surface with its title in the foreground and its time in the hue's ink.
            pairs.append(pair("\(hue.key) ink", { $0.hue(hue).ink }, "\(hue.key) surface", { $0.hue(hue).surface }, text))
            pairs.append(pair("foreground", { $0.foreground }, "\(hue.key) surface", { $0.hue(hue).surface }, text))
            pairs.append(pair("\(hue.key) ink", { $0.hue(hue).ink }, "popover", { $0.popover }, nonText))
            pairs.append(pair("\(hue.key) ink", { $0.hue(hue).ink }, "accent", { $0.accent }, nonText))
            for (name, token) in [
                ("mutedForeground", \DopeColors.mutedForeground), ("primary", \.primary), ("ring", \.ring),
                ("selectionRing", \.selectionRing), ("brandLine", \.brandLine),
            ] {
                pairs.append(
                    pair(name, { $0[keyPath: token] }, "\(hue.key) surface", { $0.hue(hue).surface }, nonText)
                )
            }
        }
        return pairs
    }()

    @Test(arguments: ThemeID.allCases)
    func everyTokenPairMeetsWCAGAA(theme: ThemeID) {
        let colors = theme.tokens.colors
        for pair in Self.pairs {
            let ratio = pair.foreground(colors).contrastRatio(over: pair.background(colors))
            if let known = Self.knownFailures.first(where: { $0.theme == theme && $0.name == pair.name }) {
                #expect(ratio < pair.minimum, "\(theme) \(pair.name) is a known failure that now passes: drop it")
                #expect(abs(ratio - known.measured) < 0.1, "\(theme) \(pair.name): \(ratio)")
            } else {
                #expect(ratio >= pair.minimum, "\(theme): \(pair.name) is \(ratio), below \(pair.minimum)")
            }
        }
    }

    @Test func theKnownFailuresNameARealThemeAndPair() {
        for known in Self.knownFailures {
            #expect(Self.pairs.contains { $0.name == known.name })
        }
    }

    @Test func theCheckOnTheWhiteBoxOverAPhotoReadsOnEveryTheme() {
        // The web's `.cover` override: a dark ink on the white fill, white 92 % marks on a photo's dim.
        for theme in ThemeID.allCases {
            let photo = theme.tokens.onPhoto
            #expect(photo.primaryForeground.contrastRatio(over: photo.primary) >= Self.text, "\(theme)")
        }
    }
}
