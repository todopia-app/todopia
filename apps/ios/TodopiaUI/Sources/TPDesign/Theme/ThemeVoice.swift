// Port of apps/android/ui/src/main/kotlin/com/todopia/ui/theme/ThemeVoice.kt (the web's `--moment` token and
// `ThemeInfo.voice`, web/src/lib/ui/themes/catalog.ts)

/// A theme's completion moment: the web's `--moment` token (`web/src/lib/ui/tokens.css` and `themes/<id>.css`), drawn by
/// ``MomentRun`` (`web/src/lib/ui/moments.ts` and `moments.css`). ``rays`` is the checkbox's own (rays and a spring); any
/// other replaces both, while the box's own fill and check stay. The raw value is the token's.
public nonisolated enum ThemeMoment: String, CaseIterable, Sendable {
    case rays, snow, blot, sparkle, petals, leaves, glow, compass, latte, fill, meteor, ghost, fireflies, glitch
}

/// A completion sound: Bubble and Glass are the user's choice, the others a theme's own voice (the web's `SoundName`,
/// `web/src/lib/ui/sound.ts`). The raw value is the web's name.
public nonisolated enum Voice: String, CaseIterable, Sendable {
    case bubble, glass, bells, ghost, drop, sparkle, breeze, bowl, compass, spoon, oil, meteor, hum, stutter, koto

    /// The voice that is a recording (Christmas's sleigh bells, the web's `VOICE_CLIPS`), not a synth.
    public var isRecorded: Bool { self == .bells }
}

public nonisolated extension ThemeID {
    /// The theme's completion moment (the web's `--moment`; `ThemeVoiceTests` binds it to the CSS).
    var moment: ThemeMoment {
        switch self {
        case .light, .dark: .rays
        case .paper: .blot
        case .blossom: .petals
        case .mint: .leaves
        case .lavender: .glow
        case .nordic: .compass
        case .ann: .sparkle
        case .espresso: .latte
        case .christmas: .snow
        case .halloween: .ghost
        case .olive: .fill
        case .forest: .fireflies
        case .oled, .neon: .glitch
        case .midnight: .meteor
        }
    }

    /// The theme's own completion voice, or nil (Default Light / Dark: the user's choice). The web's `ThemeInfo.voice`.
    var voice: Voice? {
        switch self {
        case .light, .dark: nil
        case .paper: .drop
        case .blossom: .koto
        case .mint: .breeze
        case .lavender: .bowl
        case .nordic: .compass
        case .ann: .sparkle
        case .espresso: .spoon
        case .christmas: .bells
        case .halloween: .ghost
        case .olive: .oil
        case .forest: .hum
        case .oled, .neon: .stutter
        case .midnight: .meteor
        }
    }

    /// The voice a completion plays under this theme (the web's `cueSound`, `app/Shell.svelte`): nothing when the user
    /// chose Off (`chosen` nil), else the theme's own voice, else the user's Bubble or Glass (`chosen`).
    func completionVoice(chosen: Voice?) -> Voice? {
        guard let chosen else { return nil }
        return voice ?? chosen
    }
}
