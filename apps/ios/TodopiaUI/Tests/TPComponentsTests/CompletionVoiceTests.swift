// The voice a completion plays (the web's `cueSound`, Android's `ThemeVoiceTest`): the theme's own voice replaces the
// chosen sound, Off stays off, the Defaults play the user's choice.
import Testing
import TPDesign
import TPModel
@testable import TPComponents

struct CompletionVoiceTests {
    @Test(arguments: ThemeID.allCases)
    func theThemesOwnVoiceReplacesBubbleAndGlassAndOffStaysOff(theme: ThemeID) {
        #expect(completionVoice(.off, theme: theme) == nil)
        if let own = theme.voice {
            #expect(completionVoice(.bubble, theme: theme) == own)
            #expect(completionVoice(.glass, theme: theme) == own)
        } else {
            #expect(completionVoice(.bubble, theme: theme) == .bubble)
            #expect(completionVoice(.glass, theme: theme) == .glass)
        }
    }

    @Test func theChosenVoiceIsNeverATheme() {
        #expect(CompletionSoundChoice.bubble.chosenVoice == .bubble)
        #expect(CompletionSoundChoice.glass.chosenVoice == .glass)
        #expect(CompletionSoundChoice.off.chosenVoice == nil)
    }

    @Test func examplesOfTheRule() {
        #expect(completionVoice(.bubble, theme: .paper) == .drop)
        #expect(completionVoice(.glass, theme: .blossom) == .koto)
        #expect(completionVoice(.bubble, theme: .christmas) == .snowball)
        #expect(completionVoice(.glass, theme: .dark) == .glass)
    }
}
