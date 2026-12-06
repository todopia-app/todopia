package com.todopia.ui.theme

import com.todopia.ui.sound.CompletionSoundChoice
import com.todopia.ui.sound.completionVoice
import java.io.File
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull

/** Each theme's completion moment and voice: the web's (`--moment` in the sheets, `voice` in the catalog). */
class ThemeVoiceTest {
    private val ui = File(System.getProperty("tp.repoRoot"), "web/src/lib/ui")

    /** A theme's `--moment` as its sheet sets it, else the default of `tokens.css`. */
    private fun webMoment(theme: ThemeId): String {
        val sheet = File(ui, "themes/${theme.id}.css").takeIf { it.exists() } ?: File(ui, "tokens.css")
        return Regex("--moment:\\s*([a-z]+);").find(sheet.readText())!!.groupValues[1]
    }

    /** A theme's `voice` in the web's catalog, or null (the Defaults' multi-line entries have none). */
    private fun webVoice(theme: ThemeId): String? {
        val line = File(ui, "themes/catalog.ts").readLines().firstOrNull { it.contains("id: \"${theme.id}\"") }
        return line?.let { Regex("voice: \"([a-z]+)\"").find(it)?.groupValues?.get(1) }
    }

    @Test
    fun theWebsCatalogNamesAVoiceForEveryThemeButTheDefaults() {
        val named = ThemeId.entries.filter { webVoice(it) != null }
        assertEquals(ThemeId.entries - ThemeId.Light - ThemeId.Dark, named)
    }

    @Test
    fun everyThemesMomentIsTheWebs() {
        for (theme in ThemeId.entries) assertEquals(webMoment(theme), theme.moment.webName, theme.id)
    }

    @Test
    fun everyThemesVoiceIsTheWebs() {
        for (theme in ThemeId.entries) assertEquals(webVoice(theme), theme.voice?.webName, theme.id)
    }

    @Test
    fun theDefaultThemesKeepTheRaysAndTheUsersSound() {
        for (theme in listOf(ThemeId.Light, ThemeId.Dark)) {
            assertEquals(ThemeMoment.Rays, theme.moment)
            assertEquals(Voice.Bubble, completionVoice(CompletionSoundChoice.Bubble, theme))
            assertEquals(Voice.Glass, completionVoice(CompletionSoundChoice.Glass, theme))
        }
    }

    @Test
    fun aThemesOwnVoiceReplacesTheChosenSoundAndOffStaysOff() {
        for (theme in ThemeId.entries) {
            assertNull(completionVoice(CompletionSoundChoice.Off, theme), theme.id)
            val own = theme.voice ?: continue
            assertEquals(own, completionVoice(CompletionSoundChoice.Bubble, theme), theme.id)
            assertEquals(own, completionVoice(CompletionSoundChoice.Glass, theme), theme.id)
        }
    }
}
