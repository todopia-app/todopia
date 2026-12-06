package com.todopia.ui.theme

import androidx.compose.runtime.Immutable
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.Dp

/**
 * The eight list hues (the web's `--pop-<hue>-*`). `Neutral` is the Inbox and every list without a colour; a list's
 * stored hue key is `blue … neutral`, an empty or unknown key is neutral ([fromKey]).
 */
enum class ListHue(val key: String) {
    Blue("blue"),
    Green("green"),
    Red("red"),
    Orange("orange"),
    Purple("purple"),
    Pink("pink"),
    Amber("amber"),
    Neutral("neutral")
    ;

    companion object {
        /** The hue named by a list's stored key; `""` and any unknown key are [Neutral]. */
        fun fromKey(key: String): ListHue = entries.firstOrNull { it.key == key } ?: Neutral
    }
}

/**
 * One hue in one theme: [surface] fills a chip, a tag or a row's dot ring, [card] fills the calendar's cards, header bars
 * and ghost (the web's `--pop-<hue>-card`: the surface unless a theme lights its cards, Neon), [ink] is a card's left
 * edge, a bar's time and the list dot, [border] is the web's `--pop-<hue>-border` (barely used there). The red, amber
 * and blue inks are also the High, Medium and Low priority tones of a checkbox.
 */
@Immutable
class HuePalette(val surface: Color, val border: Color, val ink: Color, val card: Color)

/** A text shadow (the web's `--cover-text-shadow`, `0 <offsetY> <blur> <color>`). */
@Immutable
class TextShadow(val offsetY: Dp, val blur: Dp, val color: Color)

/**
 * A theme's own inks on a covered card or bar (the web's optional `--cover-text`, `--cover-time`, `--cover-input`,
 * `--cover-tone`, `--cover-primary`, `--cover-primary-foreground`, `--cover-text-shadow`): null is the photo's white ink
 * every other theme uses (the calendar's and [DopeColors.onPhoto]'s defaults). Neon sets white text with a soft dark
 * shadow and a dark box on its clear photos.
 */
@Immutable
class CoverInks(
    val text: Color? = null,
    val time: Color? = null,
    val input: Color? = null,
    val tone: Color? = null,
    val primary: Color? = null,
    val primaryForeground: Color? = null,
    val textShadow: TextShadow? = null
)

/** All eight hues of a theme. */
@Immutable
class ListHues(
    val blue: HuePalette,
    val green: HuePalette,
    val red: HuePalette,
    val orange: HuePalette,
    val purple: HuePalette,
    val pink: HuePalette,
    val amber: HuePalette,
    val neutral: HuePalette
) {
    operator fun get(hue: ListHue): HuePalette = when (hue) {
        ListHue.Blue -> blue
        ListHue.Green -> green
        ListHue.Red -> red
        ListHue.Orange -> orange
        ListHue.Purple -> purple
        ListHue.Pink -> pink
        ListHue.Amber -> amber
        ListHue.Neutral -> neutral
    }
}

/** A theme's core colours: the web's tokens of the same names (`--card-foreground` is [cardForeground], and so on). */
@Immutable
class DopeColors(
    val isDark: Boolean,
    val background: Color,
    val foreground: Color,
    val card: Color,
    val cardForeground: Color,
    val popover: Color,
    val popoverForeground: Color,
    val primary: Color,
    val primaryForeground: Color,
    val secondary: Color,
    val secondaryForeground: Color,
    val muted: Color,
    val mutedForeground: Color,
    val accent: Color,
    val accentForeground: Color,
    val destructive: Color,
    val destructiveForeground: Color,
    val border: Color,
    val input: Color,
    val ring: Color,
    val selectionRing: Color,
    val sidebar: Color,
    val sidebarForeground: Color,
    val sidebarAccent: Color,
    val sidebarBorder: Color,
    /** The highlight: today's date pill, the day rings, the now line, the completion burst. */
    val brand: Color,
    val brandForeground: Color,
    val brandLine: Color,
    val scrim: Color,
    val hues: ListHues,
    /** The title on a calendar card's fill ([HuePalette.card]): the foreground unless a theme lights its cards (Neon). */
    val cardText: Color,
    /** A card's time and its ghost's text (`--card-text-muted`). */
    val cardTextMuted: Color,
    /** A checked box on a card (`--card-check`, `--card-check-foreground`): the primary unless the card is lit. */
    val cardCheck: Color,
    val cardCheckForeground: Color,
    /** The keyboard ring and a set's outline on a card without a cover (`--card-ring`, `--card-selection`). */
    val cardRing: Color,
    val cardSelection: Color,
    /** What a card draws in its list's ink (a header bar's time), or null: that ink (`--card-accent`, optional). */
    val cardAccent: Color?,
    /** A won't-do card's and bar's fill (`--wont-do-tint`): the neutral surface, Neon's neutral card. */
    val wontDoTint: Color,
    val coverInks: CoverInks
) {
    /** The palette of a list's hue. */
    fun hue(hue: ListHue): HuePalette = hues[hue]

    /** The checkbox's unchecked border for a priority (High red, Medium amber, Low blue; none the muted ink). */
    fun priorityTone(priority: Priority): Color = when (priority) {
        Priority.High -> hues.red.ink
        Priority.Medium -> hues.amber.ink
        Priority.Low -> hues.blue.ink
        Priority.None -> mutedForeground
    }

    /**
     * The colours of a control drawn on a cover photo (the web's `.cover` overrides on cards and bars): a light box
     * (`--input` white 16 %, the unchecked border and a won't-do cross white 92 %), a white check fill with a dark
     * check, and a ring's light track and white fill; a theme's [coverInks] replace the box's, the border's and the
     * check's (Neon: a dark box). Made once per theme's colours.
     */
    val onPhoto: DopeColors by lazy {
        val ink = coverInks
        with(
            primary = ink.primary ?: Color.White,
            primaryForeground = ink.primaryForeground ?: PHOTO_INK,
            mutedForeground = ink.tone ?: Color(1f, 1f, 1f, PHOTO_TONE),
            border = Color(1f, 1f, 1f, PHOTO_TRACK),
            input = ink.input ?: Color(1f, 1f, 1f, PHOTO_INPUT),
            brand = Color.White,
            brandForeground = Color(0f, 0f, 0f, PHOTO_CHECK)
        )
    }

    /**
     * The colours of a checkbox on a calendar card without a cover (the web's `.card` / `.bar` `--primary` overrides): a
     * checked box in [cardCheck] with a [cardCheckForeground] check (Neon's lit cards take a dark box). The theme's own
     * colours when they are the same. Made once per theme's colours.
     */
    val onCard: DopeColors by lazy {
        if (cardCheck == primary && cardCheckForeground == primaryForeground) {
            this
        } else {
            with(primary = cardCheck, primaryForeground = cardCheckForeground)
        }
    }

    private fun with(
        primary: Color = this.primary,
        primaryForeground: Color = this.primaryForeground,
        mutedForeground: Color = this.mutedForeground,
        border: Color = this.border,
        input: Color = this.input,
        brand: Color = this.brand,
        brandForeground: Color = this.brandForeground
    ) = DopeColors(
        isDark, background, foreground, card, cardForeground, popover, popoverForeground, primary, primaryForeground,
        secondary, secondaryForeground, muted, mutedForeground, accent, accentForeground, destructive,
        destructiveForeground, border, input, ring, selectionRing, sidebar, sidebarForeground, sidebarAccent,
        sidebarBorder, brand, brandForeground, brandLine, scrim, hues, cardText, cardTextMuted, cardCheck,
        cardCheckForeground, cardRing, cardSelection, cardAccent, wontDoTint, coverInks
    )

    /** Every colour of the theme, for tests that check no token is left out. */
    internal fun all(): List<Color> = listOf(
        background, foreground, card, cardForeground, popover, popoverForeground, primary, primaryForeground,
        secondary, secondaryForeground, muted, mutedForeground, accent, accentForeground, destructive,
        destructiveForeground, border, input, ring, selectionRing, sidebar, sidebarForeground, sidebarAccent,
        sidebarBorder, brand, brandForeground, brandLine, scrim, cardText, cardTextMuted, cardCheck,
        cardCheckForeground, cardRing, cardSelection, wontDoTint
    ) + ListHue.entries.flatMap { hues[it].let { p -> listOf(p.surface, p.border, p.ink, p.card) } }
}

/** The web's `oklch(0.235 0.004 75)`, the check's ink on a white box over a photo. */
private val PHOTO_INK = Color(0xFF1F1E1C)
private const val PHOTO_TONE = 0.92f
private const val PHOTO_INPUT = 0.16f
private const val PHOTO_TRACK = 0.5f
private const val PHOTO_CHECK = 0.85f

/** A task's priority, as the checkbox shows it. */
enum class Priority { None, Low, Medium, High }
