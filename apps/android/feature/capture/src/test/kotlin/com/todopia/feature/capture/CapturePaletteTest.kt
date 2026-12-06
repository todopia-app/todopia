package com.todopia.feature.capture

import android.graphics.Color
import kotlin.test.assertEquals
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
class CapturePaletteTest : CaptureTestBase() {
    @Test
    @Config(qualifiers = "notnight")
    fun withoutASavedPaletteTheLightDefaultAppliesByDay() {
        assertEquals(CapturePalette.DefaultLight, CapturePalette.load(app))
        assertEquals(Color.parseColor("#FFFFFF"), CapturePalette.DefaultLight.card)
    }

    @Test
    @Config(qualifiers = "night")
    fun withoutASavedPaletteTheDarkDefaultAppliesByNight() {
        assertEquals(CapturePalette.DefaultDark, CapturePalette.load(app))
        assertEquals(Color.parseColor("#23201C"), CapturePalette.DefaultDark.card)
    }

    @Test
    fun aSavedPaletteWinsAndSurvivesTheMemoryCache() {
        val custom = CapturePalette(1, 2, 3, 4, 5, 6, 7, cornerRadiusDp = 2, dark = true)
        CapturePalette.save(app, custom)
        assertEquals(custom, CapturePalette.load(app))

        // A fresh process reads it back from the preferences file.
        CapturePalette.forgetMemory()
        assertEquals(custom, CapturePalette.load(app))
    }
}
