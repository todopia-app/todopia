// Ports of apps/android/ui/src/test/kotlin/com/todopia/ui/theme/ThemeTokensTest.kt
import Foundation
import Testing

@testable import TPDesign

struct ThemeCatalogTests {
    @Test func theCatalogHasTheSixteenThemesWithSyncableIds() throws {
        #expect(ThemeID.allCases.count == 16)
        let rule = try Regex("[a-z0-9-]{1,32}")
        for theme in ThemeID.allCases {
            #expect(theme.id.wholeMatch(of: rule) != nil, "\(theme): '\(theme.id)' is not a syncable id")
            #expect(ThemeID(id: theme.id) == theme)
        }
        #expect(Set(ThemeID.allCases.map(\.id)).count == ThemeID.allCases.count)
        #expect(ThemeID.blossom.title == "Sakura")
        #expect(ThemeID.blossom.id == "blossom")
        #expect(ThemeID(id: "") == nil)
        #expect(ThemeID(id: "no-such-theme") == nil)
    }

    @Test(arguments: ThemeID.allCases)
    func everyThemeDefinesEveryToken(theme: ThemeID) {
        let colors = theme.tokens.colors
        for (index, color) in colors.all.enumerated() {
            let channels = [color.red, color.green, color.blue, color.alpha]
            #expect(channels.allSatisfy { (0...1).contains($0) }, "\(theme): colour #\(index) is out of range")
        }
        // 28 core colours, the 7 card inks and won't-do tint, and 4 per hue, none left out of `all`.
        #expect(colors.all.count == 28 + 7 + 4 * ListHue.allCases.count)
        // Every surface and ink of a theme is opaque; only the scrim and a card's shadow carry alpha.
        for hue in ListHue.allCases {
            let palette = colors.hue(hue)
            #expect(palette.surface.alpha == 1 && palette.ink.alpha == 1 && palette.card.alpha == 1, "\(theme): hue \(hue.key)")
        }
        #expect(colors.background.alpha == 1 && colors.foreground.alpha == 1)
        let shapes = theme.tokens.shapes
        #expect(shapes.radiusControl > 0 && shapes.radiusCard > 0 && shapes.radiusCheck > 0, "\(theme): radii")
        #expect(theme.tokens.titleWeight >= 100 && theme.tokens.titleWeight <= 900)
    }

    @Test(arguments: ThemeID.allCases)
    func eachThemesEightListHuesAreDistinct(theme: ThemeID) {
        let colors = theme.tokens.colors
        let hues = ListHue.allCases.map { colors.hue($0) }
        #expect(Set(hues.map(\.surface)).count == hues.count, "\(theme): two hues share a surface")
        #expect(Set(hues.map(\.ink)).count == hues.count, "\(theme): two hues share an ink")
    }

    @Test(arguments: ThemeID.allCases)
    func aThemesSchemeMatchesItsBackground(theme: ThemeID) {
        #expect((theme.scheme == .dark) == theme.tokens.colors.isDark, "\(theme): isDark")
        let luminance = theme.tokens.colors.background.relativeLuminance
        #expect((luminance < 0.18) == (theme.scheme == .dark), "\(theme): a dark theme has a dark ground")
    }

    @Test func onlySakuraHasNoCardEdgeAndAShadow() {
        for theme in ThemeID.allCases {
            let shapes = theme.tokens.shapes
            if theme == .blossom {
                #expect(shapes.cardEdge == 0)
                #expect(shapes.cardShadow != nil)
            } else {
                #expect(shapes.cardEdge > 0, "\(theme): card edge")
                #expect(shapes.cardShadow == nil, "\(theme): card shadow")
            }
        }
    }

    @Test func theMenuCornerFollowsTheRowsCornerAtMostTheLargeRadius() {
        for theme in ThemeID.allCases {
            let shapes = theme.tokens.shapes
            #expect(shapes.radiusMenu == min(shapes.radiusLg, min(shapes.radiusControl, 16) + 8), "\(theme)")
        }
    }

    @Test func aPillRadiusClampsToHalfTheSide() {
        #expect(DopeShapes.clamped(9999, side: 36) == 18)
        #expect(DopeShapes.clamped(4, side: 36) == 4)
        #expect(ThemeID.light.tokens.shapes.radiusCalendarCard == ThemeID.light.tokens.shapes.radiusCard / 4)
    }

    @Test func aListHueKeyResolvesAndAnEmptyOrUnknownKeyIsNeutral() {
        #expect(ListHue(key: "blue") == .blue)
        #expect(ListHue(key: "amber") == .amber)
        #expect(ListHue(key: "") == .neutral)
        #expect(ListHue(key: "teal") == .neutral)
        #expect(ListHue.allCases.count == 8)
        for hue in ListHue.allCases { #expect(ListHue(key: hue.key) == hue) }
    }

    @Test func priorityTonesAreTheRedAmberAndBlueInks() {
        let colors = ThemeID.light.tokens.colors
        #expect(colors.priorityTone(.high) == colors.hues.red.ink)
        #expect(colors.priorityTone(.medium) == colors.hues.amber.ink)
        #expect(colors.priorityTone(.low) == colors.hues.blue.ink)
        #expect(colors.priorityTone(.none) == colors.mutedForeground)
    }

    @Test func aWontDoCardTakesTheNeutralCardFill() {
        for theme in ThemeID.allCases {
            let colors = theme.tokens.colors
            // `--wont-do-tint`: the neutral surface by default, Neon's lit neutral card.
            #expect(colors.wontDoTint == (theme == .neon ? colors.hues.neutral.card : colors.hues.neutral.surface))
            #expect(theme.tokens.shapes.wontDoOpacity > 0)
            #expect(theme.tokens.shapes.wontDoOpacity < DopeShapes.doneOpacity)
        }
    }

    @Test func controlsOnAPhotoAreLightOnDarkIndependentOfTheTheme() {
        for theme in ThemeID.allCases {
            let photo = theme.tokens.onPhoto
            #expect(photo.primary == .white, "\(theme): the check's fill is white")
            #expect(photo.mutedForeground.alpha < 1)
            // A theme's own box on a photo (`--cover-input`: Neon's dark one), else the light translucent one.
            if let input = theme.tokens.colors.coverInks.input {
                #expect(photo.input == input, "\(theme)")
            } else {
                #expect(photo.input.alpha < photo.border.alpha, "\(theme)")
            }
            // The check's ink reads on the white fill.
            #expect(photo.primaryForeground.contrastRatio(over: photo.primary) >= 4.5, "\(theme)")
            // Everything else of the theme is kept.
            #expect(photo.hues == theme.tokens.colors.hues)
            #expect(photo.isDark == theme.tokens.colors.isDark)
        }
    }

    @Test func theCatalogMatchesTheWebsCatalog() throws {
        let web = try RepoRoot.read("web/src/lib/ui/themes/catalog.ts")
        let entry = try Regex(#"\{ id: "([a-z0-9-]+)", title: (?:tr\()?"([^"]+)"\)?, scheme: "(light|dark)""#)
        let themes = web.matches(of: entry).map { match in
            (id: String(match.output[1].substring ?? ""), title: String(match.output[2].substring ?? ""),
             scheme: String(match.output[3].substring ?? ""))
        }
        // The two defaults name their id by constant; the other fourteen are listed with theirs.
        #expect(themes.count == 14)
        for theme in themes {
            let ours = try #require(ThemeID(id: theme.id), "web theme '\(theme.id)' is missing here")
            #expect(ours.title == theme.title, "\(theme.id)")
            #expect(ours.scheme.rawValue == theme.scheme, "\(theme.id)")
        }
        #expect(themes.map(\.id) == ThemeID.allCases.dropFirst(2).map(\.id), "the web's order")
    }

    @Test(arguments: ThemeID.allCases)
    func everyThemesTitleWeightIsTheWebs(theme: ThemeID) throws {
        let sheet = theme == .light || theme == .dark ? "tokens.css" : "themes/\(theme.id).css"
        let css = try RepoRoot.read("web/src/lib/ui/\(sheet)")
        let rule = try Regex(#"--weight-title:\s*(\d+);"#)
        let match = try #require(css.firstMatch(of: rule), "\(theme.id): no --weight-title in \(sheet)")
        #expect(Int(match.output[1].substring ?? "") == theme.tokens.titleWeight, "\(theme.id)")
    }

    // MARK: Neon (themes round 14): the calendar's own fill and inks

    @Test(arguments: ThemeID.allCases.filter { $0 != .neon })
    func everyThemeButNeonFillsItsCardsWithItsSurfacesUnderItsOwnInks(theme: ThemeID) {
        let c = theme.tokens.colors
        for hue in ListHue.allCases { #expect(c.hue(hue).card == c.hue(hue).surface, "\(theme): \(hue.key)") }
        #expect(c.cardText == c.foreground)
        #expect(c.cardTextMuted == c.mutedForeground)
        #expect(c.cardCheck == c.primary)
        #expect(c.cardCheckForeground == c.primaryForeground)
        #expect(c.cardRing == c.ring)
        #expect(c.cardSelection == c.selectionRing)
        #expect(c.cardAccent == nil)
        #expect(c.coverInks == CoverInks())
        #expect(theme.tokens.onCard == c, "a card's checkbox takes the theme's colours")
        #expect(!theme.tokens.shapes.coverLit)
        #expect(theme.tokens.shapes.coverVignette == nil)
    }

    @Test func neonLightsItsCardsWithTheSignalColoursUnderNearBlackText() {
        let c = ThemeID.neon.tokens.colors
        for hue in ListHue.allCases {
            let p = c.hue(hue)
            #expect(p.card != p.surface, "\(hue.key): the card is lit, not the chip's surface")
            #expect(p.card.relativeLuminance > p.surface.relativeLuminance, "\(hue.key)")
        }
        #expect(c.cardText.relativeLuminance < 0.05, "near-black text on the lit cards")
        #expect(c.cardAccent != nil, "a bar's time drawn dark, not in the list's ink")
        let onCard = ThemeID.neon.tokens.onCard
        #expect(onCard.primary == c.cardCheck && onCard.primaryForeground == c.cardCheckForeground)
        #expect(c.cardCheckForeground == .white, "a white check in a dark box")
    }

    @Test func aNeonCoverIsClearWithItsTextOnASoftShadeFromTheTopLeft() throws {
        let tokens = ThemeID.neon.tokens
        #expect(tokens.shapes.coverLit)
        #expect(tokens.shapes.coverDim == 0)
        let vignette = try #require(tokens.shapes.coverVignette)
        #expect(vignette.widthShare == 1)
        #expect(vignette.height == 80, "the web's 5rem")
        #expect(vignette.stops.map(\.location) == [0, 0.45, 1])
        #expect(vignette.stops.map { ($0.color.alpha * 100).rounded() / 100 } == [0.9, 0.74, 0])
        let ink = tokens.colors.coverInks
        #expect(ink.text == .white)
        #expect(ink.textShadow != nil)
        #expect(ink.input == tokens.colors.cardCheck, "`--cover-input: var(--card-check)`")
        #expect(tokens.onPhoto.input == tokens.colors.cardCheck)
    }

    @Test func neonIsOledsSiblingWithItsFont() throws {
        let all = ThemeID.allCases
        let oled = try #require(all.firstIndex(of: .oled))
        #expect(all[oled + 1] == .neon)
        #expect(ThemeID.neon.title == "Neon")
        #expect(ThemeID.neon.scheme == .dark)
        #expect(ThemeID.neon.font == ThemeID.oled.font)
        #expect(ThemeID.neon.tokens.colors.background == .black)
    }
}
