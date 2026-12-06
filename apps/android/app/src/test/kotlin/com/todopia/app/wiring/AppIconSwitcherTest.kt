package com.todopia.app.wiring

import android.app.Application
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import androidx.core.content.pm.ShortcutManagerCompat
import androidx.lifecycle.LifecycleOwner
import androidx.lifecycle.LifecycleRegistry
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.todopia.model.settings.AppIconChoice
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull
import kotlinx.coroutines.Dispatchers
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import todopia.sync.v1.AppIcon
import todopia.sync.v1.UserSettings

/**
 * The launcher icon follows the device's style and the theme (app icons spec §5 "Android", §7): the decision, and the
 * switch on the real manifest.
 */
@RunWith(AndroidJUnit4::class)
@Config(application = Application::class)
class AppIconSwitcherTest {
    private val context: Context get() = ApplicationProvider.getApplicationContext()

    // The decision.

    @Test
    fun nothingToDoWhenTheWantedIconIsTheOnlyOneEnabled() {
        assertNull(iconChange("plastic-mint", listOf("plastic-mint")))
    }

    @Test
    fun theWantedIconIsEnabledAndTheOldOneDisabled() {
        assertEquals(
            IconChange("real-mint", listOf("standard")),
            iconChange("real-mint", listOf("standard"))
        )
    }

    @Test
    fun anAlreadyEnabledIconStaysAndEveryOtherGoes() {
        assertEquals(
            IconChange(null, listOf("plastic-default", "standard")),
            iconChange("real-paper", listOf("standard", "real-paper", "plastic-default"))
        )
    }

    @Test
    fun withNoEntryEnabledTheWantedOneIsEnabled() {
        assertEquals(IconChange("standard", emptyList()), iconChange("standard", emptyList()))
    }

    @Test
    fun theWantedIconIsTheDeviceStyleInTheChosenTheme() {
        assertEquals("plastic-default", wantedIcon(AppIconChoice.PLASTIC, UserSettings()))
        assertEquals("real-sakura", wantedIcon(AppIconChoice.REALISTIC, UserSettings(theme = "blossom")))
        assertEquals(
            "plastic-paper",
            wantedIcon(AppIconChoice.PLASTIC, UserSettings(theme_light = "paper", theme_dark = "midnight"))
        )
        assertEquals("standard", wantedIcon(AppIconChoice.STANDARD, UserSettings(theme = "neon")))
    }

    @Test
    fun theSyncedAppIconIsNeverRead() {
        val synced = UserSettings(app_icon = AppIcon.APP_ICON_STANDARD, theme = "mint")
        assertEquals("plastic-mint", wantedIcon(AppIconChoice.PLASTIC, synced))
        assertEquals(
            "standard",
            wantedIcon(AppIconChoice.STANDARD, UserSettings(app_icon = AppIcon.APP_ICON_REALISTIC, theme = "mint"))
        )
    }

    @Test
    fun standardNeedsNoSettingsRowAndAThemedStyleWaitsForIt() {
        assertEquals("standard", wantedIcon(AppIconChoice.STANDARD, null))
        assertNull(wantedIcon(AppIconChoice.REALISTIC, null))
    }

    // The switch, on the merged manifest.

    private fun launcherEntries(): List<String> {
        val launcher = Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER).setPackage(context.packageName)
        return context.packageManager.queryIntentActivities(launcher, 0).map { it.activityInfo.name }
    }

    private val owner = object : LifecycleOwner {
        override val lifecycle = LifecycleRegistry.createUnsafe(this)
    }

    /** A switcher that runs on the calling thread, over the device [style] and the synced [row]. */
    private fun switcher(style: () -> AppIconChoice, row: UserSettings?) =
        AppIconSwitcher(context, style, Dispatchers.Unconfined) { row }

    @Test
    fun aSwitchLeavesOnlyTheWantedAliasAsTheLauncherEntryAndKeepsTheShortcut() {
        val switcher = switcher({ AppIconChoice.STANDARD }, null)
        switcher.apply("real-halloween")
        assertEquals(listOf(LauncherIcons.aliasOf("real-halloween")), launcherEntries())
        assertEquals(
            PackageManager.COMPONENT_ENABLED_STATE_DISABLED,
            context.packageManager.getComponentEnabledSetting(
                ComponentName(context.packageName, LauncherIcons.aliasOf(LauncherIcons.DEFAULT))
            )
        )
        assertEquals(listOf("capture_new_task"), ShortcutManagerCompat.getDynamicShortcuts(context).map { it.id })
        assertEquals("real-halloween", LauncherIcons.applied(context))

        switcher.apply("standard")
        assertEquals(listOf(LauncherIcons.aliasOf("standard")), launcherEntries())
    }

    @Test
    fun goingToTheBackgroundAppliesTheDeviceStyleNotTheSyncedOne() {
        var style = AppIconChoice.PLASTIC
        val row = UserSettings(app_icon = AppIcon.APP_ICON_STANDARD, theme = "forest")
        val switcher = switcher({ style }, row)
        switcher.onStop(owner)
        assertEquals(listOf(LauncherIcons.aliasOf("plastic-forest")), launcherEntries())

        style = AppIconChoice.STANDARD
        switcher.onStop(owner)
        assertEquals(listOf(LauncherIcons.aliasOf("standard")), launcherEntries())
    }

    @Test
    fun aThemedStyleChangesNothingBeforeTheSettingsRowArrives() {
        switcher({ AppIconChoice.REALISTIC }, null).onStop(owner)
        assertEquals(listOf(LauncherIcons.aliasOf(LauncherIcons.DEFAULT)), launcherEntries())
    }

    @Test
    fun theLauncherEntryOpensMainActivity() {
        val entry = context.packageManager.getLaunchIntentForPackage(context.packageName)?.component
        assertEquals(LauncherIcons.aliasOf(LauncherIcons.DEFAULT), entry?.className)
        assertEquals(
            "com.todopia.app.MainActivity",
            context.packageManager.getActivityInfo(entry!!, 0).targetActivity
        )
    }
}
