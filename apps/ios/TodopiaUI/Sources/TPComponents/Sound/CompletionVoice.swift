// Port of `completionVoice` and `chosenVoice` of apps/android/ui/src/main/kotlin/com/todopia/ui/sound/CompletionSynth.kt
// (the web's `cueSound`, web/src/app/Shell.svelte)
public import TPDesign
public import TPModel

public extension CompletionSoundChoice {
    /// The voice of a sound the user picks in Settings (Bubble or Glass, never a theme's), or nil for Off.
    var chosenVoice: Voice? {
        switch self {
        case .bubble: .bubble
        case .glass: .glass
        case .off: nil
        }
    }
}

/// The voice a completion plays: nothing when the user chose Off, else the shown theme's own voice (Paper's drop,
/// Sakura's koto, Christmas's snowball ...), else the user's Bubble or Glass. The theme's voice replaces the chosen sound.
public func completionVoice(_ choice: CompletionSoundChoice, theme: ThemeID) -> Voice? {
    theme.completionVoice(chosen: choice.chosenVoice)
}
