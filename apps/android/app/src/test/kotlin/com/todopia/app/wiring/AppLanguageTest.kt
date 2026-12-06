package com.todopia.app.wiring

import android.app.Application
import android.content.Context
import android.os.Build
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import java.io.File
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue
import org.junit.runner.RunWith
import org.robolectric.annotation.Config

/** Settings → Language (owner 2026-11-25): Android's per-app language, and the languages the app ships. */
@RunWith(AndroidJUnit4::class)
@Config(application = Application::class)
class AppLanguageTest {
    private val context: Context get() = ApplicationProvider.getApplicationContext()
    private val android = File(System.getProperty("tp.repoRoot"), "apps/android")

    @Test
    fun aChosenLanguageIsKeptByTheSystemAndTheSystemsCanBeChosenBack() {
        assertTrue(AppLanguage.available)
        assertEquals("", AppLanguage.current(context))
        AppLanguage.set(context, "ru")
        assertEquals("ru", AppLanguage.current(context))
        AppLanguage.set(context, "")
        assertEquals("", AppLanguage.current(context))
    }

    @Test
    @Config(sdk = [Build.VERSION_CODES.S_V2])
    fun belowAndroid13TheAppFollowsTheSystem() {
        assertFalse(AppLanguage.available)
        AppLanguage.set(context, "ru")
        assertEquals("", AppLanguage.current(context))
    }

    @Test
    fun theOfferedLanguagesAreTheTranslationsTheModulesShipAndTheSystemsList() {
        // Every `values-<lang>` folder of a module's main resources is a language the app ships.
        val shipped = android.walkTopDown()
            .onEnter { it.name != "build" && it.name != ".gradle" }
            .filter { it.isDirectory && it.parentFile?.name == "res" && it.parentFile?.parentFile?.name == "main" }
            .mapNotNull { Regex("values-([a-z]{2,3})").matchEntire(it.name)?.groupValues?.get(1) }
            .toSortedSet()
        assertEquals(listOf("en") + shipped, AppLanguage.TAGS)
        val config = File(android, "app/src/main/res/xml/locales_config.xml").readText()
        val listed = Regex("""<locale android:name="([^"]+)" />""").findAll(config).map { it.groupValues[1] }.toList()
        assertEquals(AppLanguage.TAGS, listed)
    }
}
