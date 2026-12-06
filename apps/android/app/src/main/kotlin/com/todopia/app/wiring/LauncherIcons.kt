// No web twin (the web sets its favicon, iOS an alternate icon): the launcher's side of the app icons (docs/specs/
// 2026-11-29-app-icons-design.md §5 "Android"). Each of the 29 icons is an `activity-alias` of MainActivity in the
// manifest (`.launcher.<Name>`, the icon name in Pascal case), enabled one at a time; this file is the one place that
// maps an icon name to its alias and its mipmap.
package com.todopia.app.wiring

import android.annotation.SuppressLint
import android.content.Context
import android.content.Intent
import androidx.annotation.DrawableRes
import com.todopia.app.R
import com.todopia.model.settings.APP_ICON_NAMES
import com.todopia.model.settings.STANDARD_APP_ICON

object LauncherIcons {
    /** The aliases' package: the manifest's `.launcher.` under the namespace (not the application id, `.smoke` adds one). */
    const val ALIAS_PACKAGE = "com.todopia.app.launcher"

    /** The icon a fresh install shows: the one alias the manifest enables (the device choice's default, Standard). */
    const val DEFAULT = STANDARD_APP_ICON

    /** Every icon name (the model's [APP_ICON_NAMES]). */
    val names: List<String> get() = APP_ICON_NAMES

    /** The alias class of an icon name: `plastic-default` is `com.todopia.app.launcher.PlasticDefault`. */
    fun aliasOf(name: String): String =
        "$ALIAS_PACKAGE." + name.split('-').joinToString("") { part -> part.replaceFirstChar(Char::uppercaseChar) }

    /** The icon name of an alias class, null when it is none of them. */
    fun nameOf(alias: String): String? = names.firstOrNull { aliasOf(it) == alias }

    /**
     * The icons whose alias is a launcher entry now (one package-manager query; normally exactly one). The query names
     * this package only, which is always visible to itself: no `<queries>` declaration is needed.
     */
    @SuppressLint("QueryPermissionsNeeded")
    fun enabled(context: Context): List<String> {
        val launcher = Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER).setPackage(context.packageName)
        return context.packageManager.queryIntentActivities(launcher, 0).mapNotNull { nameOf(it.activityInfo.name) }
    }

    /** The icon the launcher shows now: the one enabled alias's, null when there is not exactly one. */
    fun applied(context: Context): String? = enabled(context).singleOrNull()

    /** The icon's launcher mipmap (an adaptive icon), 0 for an unknown name. */
    @DrawableRes
    fun mipmapOf(name: String): Int = when (name) {
        "standard" -> R.mipmap.ic_launcher
        "plastic-default" -> R.mipmap.ic_launcher_plastic_default
        "plastic-paper" -> R.mipmap.ic_launcher_plastic_paper
        "plastic-sakura" -> R.mipmap.ic_launcher_plastic_sakura
        "plastic-mint" -> R.mipmap.ic_launcher_plastic_mint
        "plastic-lavender" -> R.mipmap.ic_launcher_plastic_lavender
        "plastic-nordic" -> R.mipmap.ic_launcher_plastic_nordic
        "plastic-ann" -> R.mipmap.ic_launcher_plastic_ann
        "plastic-espresso" -> R.mipmap.ic_launcher_plastic_espresso
        "plastic-christmas" -> R.mipmap.ic_launcher_plastic_christmas
        "plastic-halloween" -> R.mipmap.ic_launcher_plastic_halloween
        "plastic-olive" -> R.mipmap.ic_launcher_plastic_olive
        "plastic-forest" -> R.mipmap.ic_launcher_plastic_forest
        "plastic-neon" -> R.mipmap.ic_launcher_plastic_neon
        "plastic-midnight" -> R.mipmap.ic_launcher_plastic_midnight
        "real-default" -> R.mipmap.ic_launcher_real_default
        "real-paper" -> R.mipmap.ic_launcher_real_paper
        "real-sakura" -> R.mipmap.ic_launcher_real_sakura
        "real-mint" -> R.mipmap.ic_launcher_real_mint
        "real-lavender" -> R.mipmap.ic_launcher_real_lavender
        "real-nordic" -> R.mipmap.ic_launcher_real_nordic
        "real-ann" -> R.mipmap.ic_launcher_real_ann
        "real-espresso" -> R.mipmap.ic_launcher_real_espresso
        "real-christmas" -> R.mipmap.ic_launcher_real_christmas
        "real-halloween" -> R.mipmap.ic_launcher_real_halloween
        "real-olive" -> R.mipmap.ic_launcher_real_olive
        "real-forest" -> R.mipmap.ic_launcher_real_forest
        "real-neon" -> R.mipmap.ic_launcher_real_neon
        "real-midnight" -> R.mipmap.ic_launcher_real_midnight
        else -> 0
    }
}
