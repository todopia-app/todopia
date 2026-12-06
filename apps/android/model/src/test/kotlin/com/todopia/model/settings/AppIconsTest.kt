package com.todopia.model.settings

import com.todopia.model.corpus
import com.todopia.model.str
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import todopia.sync.v1.AppIcon
import todopia.sync.v1.UserSettings

// appIconName against proto/testdata/app-icons/cases.json (shared with the web and iOS; app icons spec §3, §7)
class AppIconsTest {
    /** The corpus's style as the row stores it, read as the app does (`unspecified` is proto 0). */
    private fun style(name: String): AppIconChoice = appIconChoice(
        UserSettings(
            app_icon = when (name) {
                "plastic" -> AppIcon.APP_ICON_PLASTIC
                "realistic" -> AppIcon.APP_ICON_REALISTIC
                "standard" -> AppIcon.APP_ICON_STANDARD
                "unspecified" -> AppIcon.APP_ICON_UNSPECIFIED
                else -> error("unknown style $name")
            }
        )
    )

    @Test
    fun everyCaseOfTheCorpus() {
        val cases = corpus("app-icons/cases.json") as JsonArray
        assertTrue(cases.size >= 20, "corpus too small")
        for (e in cases) {
            val c = e as JsonObject
            assertEquals(
                c.str("icon"),
                appIconName(style(c.str("style")), c.str("theme"), c.str("theme_light")),
                c.str("name")
            )
            assertTrue(c.str("icon") in APP_ICON_NAMES, c.str("name"))
        }
    }

    @Test
    fun thereAre29NamesEachOnce() {
        assertEquals(29, APP_ICON_NAMES.size)
        assertEquals(APP_ICON_NAMES.size, APP_ICON_NAMES.toSet().size)
        assertEquals(STANDARD_APP_ICON, APP_ICON_NAMES.first())
    }
}
