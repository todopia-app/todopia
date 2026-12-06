package com.todopia.app.wiring

import android.app.Application
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.todopia.model.settings.APP_ICON_NAMES
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNotEquals
import kotlin.test.assertTrue
import org.junit.runner.RunWith
import org.robolectric.annotation.Config

/**
 * The merged manifest declares one launcher alias of MainActivity per app icon, only `standard` enabled (the device
 * choice's default), each wearing its icon (app icons spec §5, §7); `MainActivity` itself is no launcher entry.
 */
@RunWith(AndroidJUnit4::class)
@Config(application = Application::class)
class LauncherIconsTest {
    private val context: Context get() = ApplicationProvider.getApplicationContext()

    @Suppress("DEPRECATION")
    private val declared by lazy {
        context.packageManager.getPackageInfo(
            context.packageName,
            PackageManager.GET_ACTIVITIES or PackageManager.MATCH_DISABLED_COMPONENTS
        ).activities.orEmpty().toList()
    }

    @Test
    fun everyIconHasItsAliasAndEveryAliasIsAnIcon() {
        val aliases = declared.filter { it.targetActivity != null }
        assertEquals(APP_ICON_NAMES.map(LauncherIcons::aliasOf).sorted(), aliases.map { it.name }.sorted())
        for (a in aliases) assertEquals("com.todopia.app.MainActivity", a.targetActivity, a.name)
    }

    @Test
    fun onlyTheStandardAliasIsEnabled() {
        val enabled = declared.filter { it.targetActivity != null && it.enabled }.map { it.name }
        assertEquals(listOf("com.todopia.app.launcher.Standard"), enabled)
        assertEquals("standard", LauncherIcons.DEFAULT)
        assertEquals("standard", LauncherIcons.applied(context))
    }

    @Test
    fun theApplicationWearsTheStandardIcon() {
        assertEquals(LauncherIcons.mipmapOf("standard"), context.applicationInfo.icon)
    }

    @Test
    fun eachAliasWearsItsIconsMipmap() {
        for (name in APP_ICON_NAMES) {
            val alias = declared.first { it.name == LauncherIcons.aliasOf(name) }
            assertNotEquals(0, LauncherIcons.mipmapOf(name), name)
            assertEquals(LauncherIcons.mipmapOf(name), alias.icon, name)
            assertEquals(name, LauncherIcons.nameOf(alias.name))
        }
    }

    @Test
    fun theAliasesAreTheOnlyLauncherEntries() {
        val launchers = context.packageManager.queryIntentActivities(
            Intent(Intent.ACTION_MAIN)
                .addCategory(Intent.CATEGORY_LAUNCHER)
                .setPackage(context.packageName),
            PackageManager.MATCH_DISABLED_COMPONENTS
        )
        assertEquals(APP_ICON_NAMES.size, launchers.size)
        assertTrue(launchers.all { LauncherIcons.nameOf(it.activityInfo.name) != null })
    }
}
