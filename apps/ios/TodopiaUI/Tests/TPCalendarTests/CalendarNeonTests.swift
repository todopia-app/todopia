// Neon (themes round 14, web/src/lib/ui/themes/neon.css): the calendar's cards and bars lit with the list's card fill
// (`--pop-<hue>-card`) under near-black card inks, a covered card's photo clear with a soft shade from the top left. Every
// other theme's card fill is its surface and its covers keep the scrim. Relations and tokens, never a design literal.
import Testing
import TPCore
import TPDesign
import UIKit
@testable import TPCalendar

@MainActor
struct CalendarNeonTests {
    let monday = weekStartDay(CalendarDemo.today, 1)

    /// A grid in `theme` showing Monday, every cover drawn with the demo's photo.
    func grid(_ theme: ThemeID) -> (UIWindow, CalendarGridView) {
        let window = UIWindow(frame: CGRect(origin: .zero, size: CGSize(width: 393, height: 760)))
        window.overrideUserInterfaceStyle = theme.scheme.userInterfaceStyle
        let g = CalendarGridView(
            snapshot: CalendarDemo.snapshot(), style: CalendarStyle(theme: theme),
            viewState: CalendarViewState(span: 1, firstDay: monday, scrollMinute: 8 * 60)
        )
        g.coverImage = { _ in CalendarDemoHost.photo }
        g.frame = window.bounds
        window.addSubview(g)
        window.isHidden = false
        g.layoutIfNeeded()
        return (window, g)
    }

    /// The colour of `image` at its centre.
    func centre(_ image: CGImage) -> RGBA {
        var pixel = [UInt8](repeating: 0, count: 4)
        let space = CGColorSpace(name: CGColorSpace.sRGB)!
        pixel.withUnsafeMutableBytes { bytes in
            let ctx = CGContext(
                data: bytes.baseAddress, width: 1, height: 1, bitsPerComponent: 8, bytesPerRow: 4, space: space,
                bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
            )!
            ctx.interpolationQuality = .none
            ctx.draw(image, in: CGRect(x: -CGFloat(image.width) / 2 + 0.5, y: -CGFloat(image.height) / 2 + 0.5, width: CGFloat(image.width), height: CGFloat(image.height)))
        }
        return RGBA(red: Float(pixel[0]) / 255, green: Float(pixel[1]) / 255, blue: Float(pixel[2]) / 255)
    }

    func near(_ a: RGBA, _ b: RGBA) -> Bool {
        abs(a.red - b.red) < 0.02 && abs(a.green - b.green) < 0.02 && abs(a.blue - b.blue) < 0.02
    }

    @Test func neonsStyleTakesTheCardFillsInksAndClearCovers() throws {
        let c = ThemeID.neon.tokens.colors
        let style = CalendarStyle(theme: .neon)
        #expect(style.hue(.blue).surface == c.hue(.blue).card.uiColor)
        #expect(style.hue(.blue).surface != c.hue(.blue).surface.uiColor, "the card is lit, not the chip's surface")
        #expect(style.cardText == c.cardText.uiColor)
        #expect(style.cardTextMuted == c.cardTextMuted.uiColor)
        #expect(style.cardCheck == c.cardCheck.uiColor)
        #expect(style.cardAccent == c.cardAccent?.uiColor)
        #expect(style.wontDoTint == c.wontDoTint.uiColor)
        #expect(style.cover.lit)
        let vignette = try #require(style.cover.vignette)
        #expect(vignette.colors.count == vignette.locations.count && vignette.colors.count > 1)
        #expect(style.cover.textShadow != nil)
        #expect(style.cover.input == c.cardCheck.uiColor, "a dark box on the photo")
    }

    @Test func anotherThemesStyleKeepsItsSurfacesItsInksAndTheScrim() {
        for theme in ThemeID.allCases where theme != .neon {
            let c = theme.tokens.colors
            let style = CalendarStyle(theme: theme)
            #expect(style.hue(.green).surface == c.hue(.green).surface.uiColor, "\(theme)")
            #expect(style.cardText == style.foreground, "\(theme)")
            #expect(style.cardTextMuted == style.mutedForeground, "\(theme)")
            #expect(style.cardCheck == style.primary, "\(theme)")
            #expect(style.cardAccent == nil, "\(theme)")
            #expect(style.cover == .standard, "\(theme)")
        }
        // The renderer's own default is the same.
        #expect(CalendarStyle.standard.cardText == CalendarStyle.standard.foreground)
        #expect(CalendarStyle.standard.cover == .standard)
    }

    @Test func aNeonCardIsDrawnInItsCardFillWithItsTitleInTheCardInk() throws {
        let (w, g) = grid(.neon)
        defer { w.isHidden = true }
        let c = ThemeID.neon.tokens.colors
        let budget = try #require(g.cardViews["budget"]) // Work, blue, open
        let chrome = try #require(budget.layer.contents) as! CGImage
        #expect(near(centre(chrome), c.hue(.blue).card), "the chrome is the lit card fill")
        let title = try #require(budget.subviews.compactMap { $0 as? UILabel }.first)
        #expect(title.textColor == c.cardText.uiColor)
    }

    @Test func aLightCardKeepsItsSurface() throws {
        let (w, g) = grid(.light)
        defer { w.isHidden = true }
        let budget = try #require(g.cardViews["budget"])
        let chrome = try #require(budget.layer.contents) as! CGImage
        #expect(near(centre(chrome), ThemeID.light.tokens.colors.hue(.blue).surface))
    }

    /// A covered card's layers: the dark scrim (a plain layer with a black background) and the radial vignette.
    func coverLayers(_ card: CardView) -> (scrimShown: Bool, vignetteShown: Bool) {
        let layers = card.layer.sublayers ?? []
        let scrim = layers.contains { l in
            !(l is CAGradientLayer) && !l.isHidden && l.backgroundColor.map { UIColor(cgColor: $0).cgColor.alpha < 1 } == true
        }
        let vignette = layers.contains { ($0 as? CAGradientLayer)?.type == .radial && !$0.isHidden }
        return (scrim, vignette)
    }

    @Test func aNeonCoverIsClearWithTheVignetteAndAnotherThemesKeepsTheScrim() throws {
        let (nw, neon) = grid(.neon)
        defer { nw.isHidden = true }
        let lunch = try #require(neon.cardViews["lunch"]) // the demo's covered card
        let lit = coverLayers(lunch)
        #expect(!lit.scrimShown, "no dark scrim on Neon's clear photo")
        #expect(lit.vignetteShown, "the soft shade behind the text")
        let (lw, light) = grid(.light)
        defer { lw.isHidden = true }
        let plain = coverLayers(try #require(light.cardViews["lunch"]))
        #expect(plain.scrimShown && !plain.vignetteShown)
    }
}
