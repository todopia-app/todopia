package com.todopia.feature.appwidget

import android.app.Application
import android.content.ComponentName
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.ActivityInfo
import kotlin.test.Test
import kotlin.test.assertEquals
import org.junit.After
import org.junit.Before
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf

/**
 * A widget opens the activity behind the launcher entry, not the entry: the entry is an alias that the app icon
 * switches (app icons spec §5), and a pending intent naming a disabled alias would open nothing.
 */
@RunWith(RobolectricTestRunner::class)
internal class WidgetLauncherTest {
    private val app: Application get() = RuntimeEnvironment.getApplication()

    @Before
    fun forget() = WidgetIntents.reset()

    @After
    fun forgetAgain() = WidgetIntents.reset()

    @Test
    fun theTaskIntentNamesTheLauncherAliasesTarget() {
        val alias = ComponentName(app.packageName, "com.example.launcher.PlasticMint")
        val pm = shadowOf(app.packageManager)
        pm.addOrUpdateActivity(
            ActivityInfo().apply {
                packageName = alias.packageName
                name = alias.className
                targetActivity = "com.example.MainActivity"
            }
        )
        pm.addIntentFilterForActivity(
            alias,
            IntentFilter(Intent.ACTION_MAIN).apply { addCategory(Intent.CATEGORY_LAUNCHER) }
        )

        val open = WidgetIntents.openTask(app, "t1", null)

        assertEquals(ComponentName(app.packageName, "com.example.MainActivity"), open.component)
    }

    @Test
    fun withoutALauncherEntryTheIntentStaysInThePackage() {
        val open = WidgetIntents.openTask(app, "t1", null)
        assertEquals(null, open.component)
        assertEquals(app.packageName, open.`package`)
    }
}
