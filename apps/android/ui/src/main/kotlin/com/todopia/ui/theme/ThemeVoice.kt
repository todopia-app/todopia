package com.todopia.ui.theme

/**
 * A theme's completion moment: the web's `--moment` token (`web/src/lib/ui/tokens.css` and `themes/<id>.css`), drawn
 * by `ui/moment` (`web/src/lib/ui/moments.ts` and `moments.css`). [Rays] is the checkbox's own (rays and a spring); any
 * other replaces both, while the box's own fill and check stay. [webName] is the token's value.
 */
enum class ThemeMoment(val webName: String) {
    Rays("rays"),
    Snowball("snowball"),
    Blot("blot"),
    Sparkle("sparkle"),
    Petals("petals"),
    Leaves("leaves"),
    Glow("glow"),
    Compass("compass"),
    Latte("latte"),
    Fill("fill"),
    Meteor("meteor"),
    Ghost("ghost"),
    Fireflies("fireflies"),
    Glitch("glitch")
}

/**
 * A completion sound: Bubble and Glass are the user's choice, the others a theme's own voice (the web's `SoundName`,
 * `web/src/lib/ui/sound.ts`; `ThemeInfo.voice` in `themes/catalog.ts`). [webName] is the web's name.
 */
enum class Voice(val webName: String) {
    Bubble("bubble"),
    Glass("glass"),
    Snowball("snowball"),
    Ghost("ghost"),
    Drop("drop"),
    Sparkle("sparkle"),
    Breeze("breeze"),
    Bowl("bowl"),
    Compass("compass"),
    Spoon("spoon"),
    Oil("oil"),
    Meteor("meteor"),
    Hum("hum"),
    Stutter("stutter"),
    Koto("koto")
}

/** The theme's completion moment (the web's `--moment`; `ThemeTokensTest` binds it to the CSS). */
val ThemeId.moment: ThemeMoment
    get() = when (this) {
        ThemeId.Light, ThemeId.Dark -> ThemeMoment.Rays
        ThemeId.Paper -> ThemeMoment.Blot
        ThemeId.Blossom -> ThemeMoment.Petals
        ThemeId.Mint -> ThemeMoment.Leaves
        ThemeId.Lavender -> ThemeMoment.Glow
        ThemeId.Nordic -> ThemeMoment.Compass
        ThemeId.Ann -> ThemeMoment.Sparkle
        ThemeId.Espresso -> ThemeMoment.Latte
        ThemeId.Christmas -> ThemeMoment.Snowball
        ThemeId.Halloween -> ThemeMoment.Ghost
        ThemeId.Olive -> ThemeMoment.Fill
        ThemeId.Forest -> ThemeMoment.Fireflies
        ThemeId.Oled, ThemeId.Neon -> ThemeMoment.Glitch
        ThemeId.Midnight -> ThemeMoment.Meteor
    }

/** The theme's own completion voice, or null (Default Light / Dark: the user's choice). The web's `ThemeInfo.voice`. */
val ThemeId.voice: Voice?
    get() = when (this) {
        ThemeId.Light, ThemeId.Dark -> null
        ThemeId.Paper -> Voice.Drop
        ThemeId.Blossom -> Voice.Koto
        ThemeId.Mint -> Voice.Breeze
        ThemeId.Lavender -> Voice.Bowl
        ThemeId.Nordic -> Voice.Compass
        ThemeId.Ann -> Voice.Sparkle
        ThemeId.Espresso -> Voice.Spoon
        ThemeId.Christmas -> Voice.Snowball
        ThemeId.Halloween -> Voice.Ghost
        ThemeId.Olive -> Voice.Oil
        ThemeId.Forest -> Voice.Hum
        ThemeId.Oled, ThemeId.Neon -> Voice.Stutter
        ThemeId.Midnight -> Voice.Meteor
    }
