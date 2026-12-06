// The swipe actions' fills: iOS draws a swipe action's title white, so every fill is a half of a token pair the themes
// design to contrast, and white reads on it in every theme (WCAG AA for text). Sakura's pale "Schedule" (owner
// 2026-11-28) failed this.
import Testing
import TPDesign
@testable import TPTasks

struct SwipeToneTests {
    /// Ann's highlight is white on `#F55DE0`, below AA by the owner's choice (`ThemeContrastTests.knownFailures`).
    private static let knownFailures: [(theme: ThemeID, tone: SwipeTone, measured: Double)] = [
        (.ann, .complete, 2.79), (.ann, .today, 2.79),
    ]

    @Test(arguments: ThemeID.allCases)
    func theWhiteTitleReadsOnEveryActionsFill(theme: ThemeID) {
        let colors = theme.tokens.colors
        for tone in SwipeTone.allCases {
            let ratio = SwipeTone.title.contrastRatio(over: tone.fill(colors))
            if let known = Self.knownFailures.first(where: { $0.theme == theme && $0.tone == tone }) {
                #expect(abs(ratio - known.measured) < 0.1, "\(theme) \(tone): \(ratio)")
            } else {
                #expect(ratio >= 4.5, "\(theme) \(tone): white on its fill is \(ratio)")
            }
        }
    }

    @Test(arguments: ThemeID.allCases)
    func everyFillIsAHalfOfItsTokenPair(theme: ThemeID) {
        let colors = theme.tokens.colors
        for tone in SwipeTone.allCases {
            let pair = tone.pair(colors)
            #expect(tone.fill(colors) == pair.fill || tone.fill(colors) == pair.ink, "\(theme) \(tone)")
        }
    }

    @Test func todayAndScheduleSideBySideAreTwoColours() {
        // The left swipe shows both: they must not read as one button.
        for theme in ThemeID.allCases {
            let colors = theme.tokens.colors
            #expect(SwipeTone.today.fill(colors) != SwipeTone.schedule.fill(colors), "\(theme)")
        }
    }
}
