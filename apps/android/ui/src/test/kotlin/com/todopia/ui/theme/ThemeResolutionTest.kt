package com.todopia.ui.theme

import kotlin.test.Test
import kotlin.test.assertEquals

class ThemeResolutionTest {
    @Test
    fun aSingleThemeWinsOverTheSystemScheme() {
        val choice = ThemeChoice(theme = "paper", light = "mint", dark = "forest")
        assertEquals(ThemeId.Paper, resolveTheme(choice, systemDark = false))
        assertEquals(ThemeId.Paper, resolveTheme(choice, systemDark = true))
    }

    @Test
    fun anUnknownSingleThemeFallsBackToTheDefaultOfTheSystemScheme() {
        val choice = ThemeChoice(theme = "no-such-theme", light = "mint", dark = "forest")
        assertEquals(ThemeId.Light, resolveTheme(choice, systemDark = false))
        assertEquals(ThemeId.Dark, resolveTheme(choice, systemDark = true))
    }

    @Test
    fun matchSystemTakesThePickOfTheSystemScheme() {
        val choice = ThemeChoice(theme = "", light = "mint", dark = "forest")
        assertEquals(ThemeId.Mint, resolveTheme(choice, systemDark = false))
        assertEquals(ThemeId.Forest, resolveTheme(choice, systemDark = true))
    }

    @Test
    fun matchSystemWithEmptyPicksUsesTheDefaults() {
        val choice = ThemeChoice()
        assertEquals(ThemeId.Light, resolveTheme(choice, systemDark = false))
        assertEquals(ThemeId.Dark, resolveTheme(choice, systemDark = true))
    }

    @Test
    fun matchSystemWithAnUnknownPickFallsBackToThatSlotsDefault() {
        val choice = ThemeChoice(theme = "", light = "gone", dark = "gone-too")
        assertEquals(ThemeId.Light, resolveTheme(choice, systemDark = false))
        assertEquals(ThemeId.Dark, resolveTheme(choice, systemDark = true))
    }

    @Test
    fun matchSystemOnlyFillsTheSlotItNeeds() {
        val choice = ThemeChoice(theme = "", light = "", dark = "oled")
        assertEquals(ThemeId.Light, resolveTheme(choice, systemDark = false))
        assertEquals(ThemeId.Oled, resolveTheme(choice, systemDark = true))
    }

    @Test
    fun neonIsAThemeOfItsOwnBesideOled() {
        assertEquals(ThemeId.Neon, resolveTheme(ThemeChoice(theme = "neon"), systemDark = false))
        assertEquals(ThemeId.Neon, resolveTheme(ThemeChoice(dark = "neon"), systemDark = true))
        assertEquals(ThemeId.Oled, resolveTheme(ThemeChoice(theme = "oled"), systemDark = false))
    }
}
