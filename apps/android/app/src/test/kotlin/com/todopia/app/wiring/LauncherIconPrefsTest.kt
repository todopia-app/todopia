package com.todopia.app.wiring

import android.app.Application
import android.content.Context
import androidx.core.content.edit
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.todopia.model.settings.AppIconChoice
import kotlin.test.Test
import kotlin.test.assertEquals
import org.junit.runner.RunWith
import org.robolectric.annotation.Config

/** The launcher icon's style on this device (app icons spec §5 "Android", §7): Standard by default, kept across restarts. */
@RunWith(AndroidJUnit4::class)
@Config(application = Application::class)
class LauncherIconPrefsTest {
    private val context: Context get() = ApplicationProvider.getApplicationContext()

    @Test
    fun aFreshInstallIsStandard() {
        assertEquals(AppIconChoice.STANDARD, LauncherIconPrefs(context).style())
    }

    @Test
    fun aChoiceSurvivesANewStore() {
        LauncherIconPrefs(context).setStyle(AppIconChoice.REALISTIC)
        assertEquals(AppIconChoice.REALISTIC, LauncherIconPrefs(context).style())
        LauncherIconPrefs(context).setStyle(AppIconChoice.PLASTIC)
        assertEquals(AppIconChoice.PLASTIC, LauncherIconPrefs(context).style())
    }

    @Test
    fun aValueThisBuildDoesNotKnowReadsAsStandard() {
        context.getSharedPreferences("launcher_icon", Context.MODE_PRIVATE).edit(commit = true) {
            putString("style", "GLASS")
        }
        assertEquals(AppIconChoice.STANDARD, LauncherIconPrefs(context).style())
    }
}
