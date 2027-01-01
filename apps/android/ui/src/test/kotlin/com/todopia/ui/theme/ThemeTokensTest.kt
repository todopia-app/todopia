package com.todopia.ui.theme

import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.luminance
import androidx.compose.ui.text.font.FontWeight
import java.io.File
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNotEquals
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertSame
import kotlin.test.assertTrue

class ThemeTokensTest {
    @Test
    fun theCatalogHasTheSixteenThemesWithSyncableIds() {
        assertEquals(16, ThemeId.entries.size)
        val idRule = Regex("[a-z0-9-]{1,32}")
        ThemeId.entries.forEach { assertTrue(idRule.matches(it.id), "${it.name}: '${it.id}' is not a syncable id") }
        assertEquals(ThemeId.entries.size, ThemeId.entries.map { it.id }.toSet().size)
        assertEquals("Sakura", ThemeId.Blossom.title)
        assertEquals("blossom", ThemeId.Blossom.id)
    }

    @Test
    fun everyThemeDefinesEveryToken() {
        for (theme in ThemeId.entries) {
            val colors = theme.tokens.colors
            colors.all().forEachIndexed { i, c ->
                assertTrue(c != Color.Unspecified, "${theme.id}: colour #$i is unspecified")
            }
            ListHue.entries.forEach { assertNotNull(colors.hue(it), "${theme.id}: hue ${it.key}") }
            val shapes = theme.tokens.shapes
            assertTrue(shapes.radiusControl.value > 0f && shapes.radiusCard.value > 0f, "${theme.id}: radii")
        }
    }

    @Test
    fun aThemesSchemeMatchesItsBackground() {
        for (theme in ThemeId.entries) {
            val colors = theme.tokens.colors
            assertEquals(theme.scheme == ThemeScheme.Dark, colors.isDark, "${theme.id}: isDark")
        }
    }

    @Test
    fun onlySakuraHasNoCardEdgeAndAShadow() {
        for (theme in ThemeId.entries) {
            val shapes = theme.tokens.shapes
            if (theme == ThemeId.Blossom) {
                assertEquals(0f, shapes.cardEdge.value)
                assertNotNull(shapes.cardShadow)
            } else {
                assertEquals(3f, shapes.cardEdge.value, "${theme.id}: card edge")
                assertEquals(null, shapes.cardShadow, "${theme.id}: card shadow")
            }
        }
    }

    @Test
    fun theMenuCornerFollowsTheRowsCornerAtMostTheLargeRadius() {
        for (theme in ThemeId.entries) {
            val s = theme.tokens.shapes
            assertEquals(
                minOf(s.radiusLg.value, minOf(s.radiusControl.value, 16f) + 8f),
                s.radiusMenu.value,
                "${theme.id}"
            )
        }
    }

    @Test
    fun aListHueKeyResolvesAndAnEmptyOrUnknownKeyIsNeutral() {
        assertEquals(ListHue.Blue, ListHue.fromKey("blue"))
        assertEquals(ListHue.Amber, ListHue.fromKey("amber"))
        assertEquals(ListHue.Neutral, ListHue.fromKey(""))
        assertEquals(ListHue.Neutral, ListHue.fromKey("teal"))
        assertEquals(8, ListHue.entries.size)
    }

    @Test
    fun priorityTonesAreTheRedAmberAndBlueInks() {
        val colors = ThemeId.Light.tokens.colors
        assertEquals(colors.hues.red.ink, colors.priorityTone(Priority.High))
        assertEquals(colors.hues.amber.ink, colors.priorityTone(Priority.Medium))
        assertEquals(colors.hues.blue.ink, colors.priorityTone(Priority.Low))
        assertEquals(colors.mutedForeground, colors.priorityTone(Priority.None))
    }

    @Test
    fun theCatalogMatchesTheWebsCatalog() {
        val web = File(System.getProperty("tp.repoRoot"), "web/src/lib/ui/themes/catalog.ts").readText()
        // A title stands as it is or as the web's words (`tr("Paper")`).
        val entry = Regex("""\{ id: "([a-z0-9-]+)", title: (?:tr\()?"([^"]+)"\)?, scheme: "(light|dark)"""")
        val themes = entry.findAll(web).toList()
        // The two defaults name their id by constant; the other fourteen are listed with theirs.
        assertEquals(14, themes.size)
        for (m in themes) {
            val (id, title, scheme) = m.destructured
            val theme = assertNotNull(ThemeId.byId(id), "web theme '$id' is missing here")
            assertEquals(title, theme.title, id)
            assertEquals(scheme, theme.scheme.name.lowercase(), id)
        }
        assertEquals(themes.map { it.groupValues[1] }, ThemeId.entries.drop(2).map { it.id }, "the web's order")
    }

    @Test
    fun everyThemesTitleWeightIsTheWebs() {
        // 2026-11-25: the web's --weight-title reached the cards on the web only; the phone drew every title at 600.
        val ui = File(System.getProperty("tp.repoRoot"), "web/src/lib/ui")
        val rule = Regex("""--weight-title:\s*(\d+);""")
        for (theme in ThemeId.entries) {
            val sheet = if (theme == ThemeId.Light || theme == ThemeId.Dark) "tokens.css" else "themes/${theme.id}.css"
            val web = assertNotNull(rule.find(File(ui, sheet).readText()), "${theme.id}: no --weight-title in $sheet")
            assertEquals(web.groupValues[1].toInt(), theme.tokens.titleWeight, theme.id)
        }
    }

    @Test
    fun everyThemesFontIsTheWebs() {
        // 2026-11-28: Espresso moved from PT Serif to Source Serif 4 on every client (ADR 0048); the family is the web's.
        val ui = File(System.getProperty("tp.repoRoot"), "web/src/lib/ui")
        val rule = Regex("""--font-sans:\s*"([^"]+)"[^;]*,\s*([a-z-]+);""")
        for (theme in ThemeId.entries) {
            val sheet = if (theme == ThemeId.Light || theme == ThemeId.Dark) "tokens.css" else "themes/${theme.id}.css"
            val web = assertNotNull(rule.find(File(ui, sheet).readText()), "${theme.id}: no --font-sans in $sheet")
            assertEquals(web.groupValues[1].removeSuffix(" Variable"), theme.font.googleName, theme.id)
            assertEquals(web.groupValues[2] == "serif", theme.font.serif, "${theme.id}: serif")
        }
    }

    @Test
    fun aCardTitleIsDrawnInItsThemesTitleWeightWithThatWeightLoaded() {
        for (theme in ThemeId.entries) {
            val weight = theme.tokens.titleWeight
            assertEquals(FontWeight(weight), typographyOf(theme).cardTitle.fontWeight, theme.id)
            assertTrue(weight in ThemeFonts.weights(theme), "${theme.id}: $weight is not in its family")
        }
    }

    @Test
    fun everyThemeButNeonFillsItsCardsWithItsSurfacesUnderItsOwnInks() {
        // Neon (round 14) lit the calendar with new tokens whose defaults are each theme's old values.
        for (theme in ThemeId.entries - ThemeId.Neon) {
            val c = theme.tokens.colors
            for (hue in ListHue.entries) assertEquals(c.hue(hue).surface, c.hue(hue).card, "${theme.id}: ${hue.key}")
            assertEquals(c.foreground, c.cardText, theme.id)
            assertEquals(c.mutedForeground, c.cardTextMuted, theme.id)
            assertEquals(c.primary, c.cardCheck, theme.id)
            assertEquals(c.primaryForeground, c.cardCheckForeground, theme.id)
            assertEquals(c.ring, c.cardRing, theme.id)
            assertEquals(c.selectionRing, c.cardSelection, theme.id)
            assertNull(c.cardAccent, theme.id)
            assertEquals(c.hues.neutral.surface, c.wontDoTint, theme.id)
            assertSame(c, c.onCard, "${theme.id}: a card's checkbox takes the theme's colours")
            val ink = c.coverInks
            assertTrue(
                listOf(ink.text, ink.time, ink.input, ink.tone, ink.primary, ink.primaryForeground, ink.textShadow)
                    .all { it == null },
                "${theme.id}: a cover keeps the photo's white inks"
            )
            val s = theme.tokens.shapes
            assertFalse(s.coverLit, "${theme.id}: a cover keeps its scrim")
            assertNull(s.coverVignette, theme.id)
        }
    }

    @Test
    fun neonLightsItsCardsWithTheSignalColoursUnderNearBlackText() {
        val c = ThemeId.Neon.tokens.colors
        for (hue in ListHue.entries) {
            val p = c.hue(hue)
            assertNotEquals(p.surface, p.card, "${hue.key}: the card is lit, not the chip's surface")
            assertTrue(p.card.luminance() > p.surface.luminance(), "${hue.key}: the card is brighter than the surface")
            // The web's tokens.test.ts pairs: the title as text, its time, a checked box and the rings as non-text.
            assertTrue(contrast(c.cardText, p.card) >= TEXT, "${hue.key}: card text ${contrast(c.cardText, p.card)}")
            assertTrue(contrast(c.cardTextMuted.over(p.card), p.card) >= NON_TEXT, "${hue.key}: card time")
            assertTrue(contrast(c.cardCheck, p.card) >= NON_TEXT, "${hue.key}: card check")
            assertTrue(contrast(c.cardSelection, p.card) >= NON_TEXT, "${hue.key}: card selection")
        }
        assertTrue(c.cardText.luminance() < DARK, "near-black text on the lit cards")
        assertNotNull(c.cardAccent, "a bar's time drawn dark, not in the list's ink")
        assertEquals(c.hues.neutral.card, c.wontDoTint, "a won't-do card is the lit neutral")
        // A checked box on a lit card: a dark box with a white check.
        assertEquals(c.cardCheck, c.onCard.primary)
        assertEquals(c.cardCheckForeground, c.onCard.primaryForeground)
        assertEquals(Color.White, c.cardCheckForeground)
    }

    @Test
    fun aNeonCoverIsClearWithItsTextOnASoftShadeFromTheTopLeft() {
        val tokens = ThemeId.Neon.tokens
        val s = tokens.shapes
        assertTrue(s.coverLit, "no dark scrim over the photo")
        assertEquals(0f, s.coverDim)
        val vignette = assertNotNull(s.coverVignette)
        assertEquals(1f, vignette.widthShare)
        assertEquals(80f, vignette.height.value, "the web's 5rem")
        assertEquals(listOf(0f, 0.45f, 1f), vignette.stops.map { it.first })
        assertEquals(listOf(0.9f, 0.74f, 0f), vignette.stops.map { Math.round(it.second.alpha * 100) / 100f })
        val c = tokens.colors
        assertEquals(Color.White, c.coverInks.text)
        assertNotNull(c.coverInks.textShadow)
        // `--cover-input: var(--card-check)`: the box on a photo is the dark one.
        assertEquals(c.cardCheck, c.coverInks.input)
        assertEquals(c.cardCheck, c.onPhoto.input)
        // Unset inks keep the photo's: a white check fill.
        assertEquals(Color.White, c.onPhoto.primary)
    }

    @Test
    fun neonIsOledsSiblingWithItsFontMomentAndVoice() {
        assertEquals(ThemeId.Oled.ordinal + 1, ThemeId.Neon.ordinal)
        assertEquals("Neon", ThemeId.Neon.title)
        assertEquals(ThemeScheme.Dark, ThemeId.Neon.scheme)
        assertEquals(ThemeId.Oled.font.googleName, ThemeId.Neon.font.googleName)
        assertEquals(ThemeMoment.Glitch, ThemeId.Neon.moment)
        assertEquals(Voice.Stutter, ThemeId.Neon.voice)
        assertEquals(Color.Black, ThemeId.Neon.tokens.colors.background)
    }

    private companion object {
        const val TEXT = 4.5
        const val NON_TEXT = 3.0
        const val DARK = 0.05f

        fun contrast(a: Color, b: Color): Double {
            val la = a.luminance() + 0.05
            val lb = b.luminance() + 0.05
            return maxOf(la, lb) / minOf(la, lb)
        }

        /** [this] translucent colour composited over the opaque [ground]. */
        fun Color.over(ground: Color): Color = Color(
            red * alpha + ground.red * (1 - alpha),
            green * alpha + ground.green * (1 - alpha),
            blue * alpha + ground.blue * (1 - alpha)
        )
    }
}
