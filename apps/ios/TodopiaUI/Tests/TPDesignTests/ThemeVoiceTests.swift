// Ports of apps/android/ui/src/test/kotlin/com/todopia/ui/theme/ThemeVoiceTest.kt and sound/CompletionSynthTest.kt:
// each theme's completion moment and voice are the web's (`--moment` in the sheets, `voice` in the catalog), the theme's
// voice replaces the chosen sound, and every synthesized voice renders.
import Foundation
import Testing

@testable import TPDesign

struct ThemeVoiceTests {
    /// A theme's `--moment` as its sheet sets it, else the default of `tokens.css`.
    private func webMoment(_ theme: ThemeID) throws -> String {
        let sheet = "web/src/lib/ui/themes/\(theme.id).css"
        let path = FileManager.default.fileExists(atPath: RepoRoot.url.appendingPathComponent(sheet).path)
            ? sheet : "web/src/lib/ui/tokens.css"
        let text = try RepoRoot.read(path)
        let match = try #require(text.firstMatch(of: /--moment:\s*([a-z]+);/))
        return String(match.1)
    }

    /// A theme's `voice` in the web's catalog, or nil (the Defaults' multi-line entries have none).
    private func webVoice(_ theme: ThemeID) throws -> String? {
        let lines = try RepoRoot.read("web/src/lib/ui/themes/catalog.ts").split(separator: "\n")
        guard let line = lines.first(where: { $0.contains("id: \"\(theme.id)\"") }) else { return nil }
        return line.firstMatch(of: /voice: "([a-z]+)"/).map { String($0.1) }
    }

    @Test(arguments: ThemeID.allCases)
    func everyThemesMomentAndVoiceAreTheWebs(theme: ThemeID) throws {
        #expect(theme.moment.rawValue == (try webMoment(theme)))
        #expect(theme.voice?.rawValue == (try webVoice(theme)))
    }

    @Test func everyThemeButTheDefaultsHasItsOwnVoiceAndMoment() {
        for theme in ThemeID.allCases {
            let isDefault = theme == .light || theme == .dark
            #expect((theme.voice == nil) == isDefault, "\(theme)")
            #expect((theme.moment == .rays) == isDefault, "\(theme)")
        }
    }

    @Test(arguments: ThemeID.allCases)
    func theThemesVoiceReplacesTheChosenOneAndOffStaysOff(theme: ThemeID) {
        #expect(theme.completionVoice(chosen: nil) == nil)
        #expect(theme.completionVoice(chosen: .bubble) == (theme.voice ?? .bubble))
        #expect(theme.completionVoice(chosen: .glass) == (theme.voice ?? .glass))
    }
}

struct CompletionSynthTests {
    @Test(arguments: Voice.allCases.filter { !$0.isRecorded })
    func everySynthesizedVoiceRendersAnAudibleDeterministicCue(voice: Voice) {
        let pcm = CompletionSynth.render(voice)
        #expect(!pcm.isEmpty)
        #expect(pcm.allSatisfy { (-1...1).contains($0) })
        #expect((pcm.map(abs).max() ?? 0) > 0.005, "audible")
        let seconds = Double(pcm.count) / Double(CompletionSynth.sampleRate)
        #expect(seconds <= CompletionSynth.seconds(voice) + 0.06 + 1e-6, "trimmed within its length")
        #expect(CompletionSynth.render(voice) == pcm, "seeded noise: the same every time")
        #expect(CompletionSynth.render(voice, ratio: 9.0 / 8) != pcm, "a streak's step is higher")
    }

    @Test func theRecordingHasNoRender() {
        #expect(Voice.bells.isRecorded)
        #expect(CompletionSynth.render(.bells).isEmpty)
    }

    @Test func theStreakClimbsInsideItsWindowCapsAtTheOctaveAndRestartsAfterAPause() {
        var streak = CompletionStreak()
        #expect(streak.next(0) == 0)
        #expect(streak.next(1000) == 1)
        #expect(streak.next(1000 + CompletionStreak.windowMs - 1) == 2)
        for i in 0..<10 { _ = streak.next(5000 + Double(i)) }
        #expect(streak.next(5100) == CompletionStreak.ratios.count - 1)
        #expect(streak.next(5100 + CompletionStreak.windowMs) == 0, "the window is exclusive")
        #expect(CompletionStreak.ratio(99) == 2)
    }
}
