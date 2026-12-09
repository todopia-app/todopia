// The player readies every theme's voice without failing: every synthesized voice renders cleanly (a failure would
// silence the player for good and report under `sound`).
import Testing
import TPCore
import TPDesign
@testable import TPComponents

@MainActor
struct CompletionSoundTests {
    @Test func everyVoiceIsReadiedWithoutSilencingThePlayer() async {
        let sound = CompletionSound()
        for voice in Voice.allCases { sound.prepare(voice) }
        await sound.drained()
        #expect(!sound.isSilenced)
    }
}
