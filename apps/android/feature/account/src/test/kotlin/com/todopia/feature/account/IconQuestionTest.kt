package com.todopia.feature.account

import kotlin.test.Test
import kotlin.test.assertFalse
import kotlin.test.assertTrue

/** When a tile of the App icon row asks first (app icons spec §5 "Android", §7): whenever the launcher entry changes. */
class IconQuestionTest {
    @Test
    fun theSameLauncherEntryAsksNothing() {
        assertFalse(asksBeforeIconChange("standard", "standard"))
        assertFalse(asksBeforeIconChange("real-mint", "real-mint"))
    }

    @Test
    fun anotherLauncherEntryAsks() {
        assertTrue(asksBeforeIconChange("real-mint", "standard"))
        assertTrue(asksBeforeIconChange("plastic-mint", "real-mint"))
    }

    @Test
    fun anUnknownEntryAsks() {
        assertTrue(asksBeforeIconChange("standard", null))
    }
}
