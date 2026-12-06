// Ports of apps/android/ui/src/test/kotlin/com/todopia/ui/theme/ThemeResolutionTest.kt
import SwiftUI
import Testing
import UIKit

@testable import TPDesign

struct ThemeResolutionTests {
    @Test func aSingleThemeWinsOverTheSystemScheme() {
        let choice = ThemeChoice(theme: "paper", light: "mint", dark: "forest")
        #expect(resolveTheme(choice, systemDark: false) == .paper)
        #expect(resolveTheme(choice, systemDark: true) == .paper)
    }

    @Test func anUnknownSingleThemeFallsBackToTheDefaultOfTheSystemScheme() {
        let choice = ThemeChoice(theme: "no-such-theme", light: "mint", dark: "forest")
        #expect(resolveTheme(choice, systemDark: false) == .light)
        #expect(resolveTheme(choice, systemDark: true) == .dark)
    }

    @Test func matchSystemTakesThePickOfTheSystemScheme() {
        let choice = ThemeChoice(theme: "", light: "mint", dark: "forest")
        #expect(resolveTheme(choice, systemDark: false) == .mint)
        #expect(resolveTheme(choice, systemDark: true) == .forest)
    }

    @Test func matchSystemWithEmptyPicksUsesTheDefaults() {
        let choice = ThemeChoice()
        #expect(resolveTheme(choice, systemDark: false) == .light)
        #expect(resolveTheme(choice, systemDark: true) == .dark)
    }

    @Test func matchSystemWithAnUnknownPickFallsBackToThatSlotsDefault() {
        let choice = ThemeChoice(theme: "", light: "gone", dark: "gone-too")
        #expect(resolveTheme(choice, systemDark: false) == .light)
        #expect(resolveTheme(choice, systemDark: true) == .dark)
    }

    @Test func matchSystemOnlyFillsTheSlotItNeeds() {
        let choice = ThemeChoice(theme: "", light: "", dark: "oled")
        #expect(resolveTheme(choice, systemDark: false) == .light)
        #expect(resolveTheme(choice, systemDark: true) == .oled)
    }

    @Test func aPickIsNotCheckedAgainstItsSlotsScheme() {
        // The web does not either: a dark theme picked for the light slot is shown as it is.
        let choice = ThemeChoice(theme: "", light: "forest", dark: "paper")
        #expect(resolveTheme(choice, systemDark: false) == .forest)
        #expect(resolveTheme(choice, systemDark: true) == .paper)
    }

    @Test func theSystemAppearanceComesFromUIKitOrSwiftUI() {
        let choice = ThemeChoice(theme: "", light: "mint", dark: "forest")
        #expect(resolveTheme(choice, systemStyle: .dark) == .forest)
        #expect(resolveTheme(choice, systemStyle: .light) == .mint)
        #expect(resolveTheme(choice, systemStyle: .unspecified) == .mint)
        #expect(resolveTheme(choice, colorScheme: .dark) == .forest)
        #expect(resolveTheme(choice, colorScheme: .light) == .mint)
    }
}

struct ThemeTraitTests {
    @Test func aTraitCollectionWithoutATraitShowsDefaultLight() {
        #expect(UITraitCollection().themeID == .light)
        #expect(UITraitCollection().dope.theme == .light)
    }

    @Test(arguments: ThemeID.allCases)
    func theThemeSetOnTheTraitsIsTheOneRead(theme: ThemeID) {
        let traits = UITraitCollection { $0.themeID = theme }
        #expect(traits.themeID == theme)
        #expect(traits.dope.colors == theme.tokens.colors)
        #expect(traits.dope.shapes == theme.tokens.shapes)
    }

    @Test func aDynamicColourFollowsTheThemeOfTheTraitsItResolvesIn() {
        let ink = UIColor.dope(\.foreground)
        for theme in [ThemeID.light, .paper, .oled] {
            let resolved = ink.resolvedColor(with: UITraitCollection { $0.themeID = theme })
            var (r, g, b, a) = (CGFloat(0), CGFloat(0), CGFloat(0), CGFloat(0))
            resolved.getRed(&r, green: &g, blue: &b, alpha: &a)
            let expected = theme.tokens.colors.foreground
            #expect(abs(Float(r) - expected.red) < 0.002 && abs(Float(g) - expected.green) < 0.002, "\(theme)")
            #expect(abs(Float(b) - expected.blue) < 0.002, "\(theme)")
        }
    }

    @Test func theSwiftUIEnvironmentAndTheTraitCarryTheSameValue() {
        var environment = EnvironmentValues()
        #expect(environment.themeID == .light)
        environment.themeID = .midnight
        #expect(environment.dope.theme == .midnight)
        #expect(environment.dope.colors == ThemeID.midnight.tokens.colors)
    }

    @Test func aThemeFollowsItsSchemeToThePlatform() {
        for theme in ThemeID.allCases {
            #expect(theme.scheme.colorScheme == (theme.tokens.colors.isDark ? .dark : .light))
            #expect(theme.scheme.userInterfaceStyle == (theme.tokens.colors.isDark ? .dark : .light))
        }
    }
}

/// What a SwiftUI view saw of the theme when it was drawn.
@MainActor
private final class Seen {
    var themeID: ThemeID?
}

private struct ThemeProbe: View {
    let seen: Seen
    @Environment(\.themeID) private var themeID

    var body: some View {
        seen.themeID = themeID
        return Color.clear
    }
}

struct ThemeBridgeTests {
    @MainActor
    @Test(arguments: [ThemeID.paper, .oled, .halloween])
    func aHostingControllerCarriesTheUIKitThemeIntoSwiftUI(theme: ThemeID) {
        let seen = Seen()
        let host = UIHostingController(rootView: ThemeProbe(seen: seen))
        host.traitOverrides.themeID = theme
        let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 100, height: 100))
        window.rootViewController = host
        window.makeKeyAndVisible()
        host.view.layoutIfNeeded()
        #expect(host.traitCollection.themeID == theme)
        #expect(seen.themeID == theme)
    }

    @MainActor
    @Test func aThemeSetOnATraitOverrideReachesTheViewsBelow() {
        let parent = UIViewController()
        let child = UIViewController()
        parent.addChild(child)
        parent.view.addSubview(child.view)
        child.didMove(toParent: parent)
        parent.traitOverrides.themeID = .midnight
        let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 100, height: 100))
        window.rootViewController = parent
        window.makeKeyAndVisible()
        #expect(child.traitCollection.themeID == .midnight)
        #expect(child.view.traitCollection.dope.colors == ThemeID.midnight.tokens.colors)
    }

    @Test func neonIsAThemeOfItsOwnBesideOled() {
        #expect(resolveTheme(ThemeChoice(theme: "neon"), systemDark: false) == .neon)
        #expect(resolveTheme(ThemeChoice(dark: "neon"), systemDark: true) == .neon)
        #expect(resolveTheme(ThemeChoice(theme: "oled"), systemDark: false) == .oled)
    }
}
