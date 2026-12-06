// No web twin (the web swaps its favicon at once, iOS calls setAlternateIconName while active): the launcher icon follows
// the device's style ([LauncherIconPrefs], Standard by default) and the synced theme choice (docs/specs/
// 2026-11-29-app-icons-design.md §5 "Android") by enabling one `activity-alias` of MainActivity ([LauncherIcons]) and
// disabling the rest, only once the app is in the background.
package com.todopia.app.wiring

import android.content.ComponentName
import android.content.Context
import android.content.pm.PackageManager
import androidx.lifecycle.DefaultLifecycleObserver
import androidx.lifecycle.LifecycleOwner
import com.todopia.core.Faults
import com.todopia.feature.capture.CaptureShortcuts
import com.todopia.model.settings.AppIconChoice
import com.todopia.model.settings.STANDARD_APP_ICON
import com.todopia.model.settings.appIconName
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.CoroutineExceptionHandler
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import todopia.sync.v1.UserSettings

/** What to change so that only [enable]'s alias stays a launcher entry: null [enable] when it already is one. */
internal data class IconChange(val enable: String?, val disable: List<String>)

/**
 * The change from the [enabled] aliases (icon names) to [wanted] alone; null when [wanted] is already the only one. The
 * new alias is enabled before the old ones go, so the package never has no launcher entry.
 */
internal fun iconChange(wanted: String, enabled: Collection<String>): IconChange? {
    if (enabled.size == 1 && enabled.first() == wanted) return null
    return IconChange(wanted.takeIf { it !in enabled }, enabled.filter { it != wanted }.distinct().sorted())
}

/**
 * The launcher icon for the device's [style] and the synced row [s] (its theme choice; its `app_icon` is the web's and
 * iOS's and never read here): Standard needs no row; Plastic / Realistic wear the chosen theme's icon, null while the row
 * has not arrived (nothing changes then).
 */
internal fun wantedIcon(style: AppIconChoice, s: UserSettings?): String? = when {
    style == AppIconChoice.STANDARD -> STANDARD_APP_ICON
    s == null -> null
    else -> appIconName(style, s.theme, s.theme_light)
}

/**
 * Observes the process's lifecycle (`ProcessLifecycleOwner`): on `ON_STOP` it reads [settings] (the open session's row,
 * main thread; null while signed out or before the row arrives) and, on [dispatcher] (one thread), the device's [style];
 * when the icon they ask for is not the one this process applied, it switches the aliases with `DONT_KILL_APP`. Never in
 * the foreground: some launchers drop and redraw the icon or close the task on a component change. A failure is reported
 * (`app.icon`) and tried again at the next `ON_STOP`.
 */
class AppIconSwitcher(
    private val context: Context,
    private val style: () -> AppIconChoice,
    private val dispatcher: CoroutineDispatcher = Dispatchers.IO.limitedParallelism(1),
    private val settings: () -> UserSettings?
) : DefaultLifecycleObserver {
    /** One switch at a time, off the main thread; a failure is reported, never swallowed. */
    private val scope = CoroutineScope(
        SupervisorJob() + dispatcher + CoroutineExceptionHandler { _, e -> Faults.isolate("app.icon", e) }
    )

    /** The icon this process last applied (null: not checked yet, or the last switch failed); read and written on [scope]. */
    private var applied: String? = null

    override fun onStop(owner: LifecycleOwner) {
        val row = settings()
        scope.launch {
            val wanted = wantedIcon(style(), row) ?: return@launch
            if (wanted != applied) apply(wanted)
        }
    }

    /** Leaves [wanted]'s alias the only launcher entry (a worker thread). */
    internal fun apply(wanted: String) {
        applied = null
        val pm = context.packageManager
        val change = iconChange(wanted, LauncherIcons.enabled(context))
        if (change != null) {
            change.enable?.let { pm.setState(it, PackageManager.COMPONENT_ENABLED_STATE_ENABLED) }
            for (name in change.disable) pm.setState(name, PackageManager.COMPONENT_ENABLED_STATE_DISABLED)
            // A dynamic shortcut belongs to a launcher activity: publish it again on the one now enabled.
            CaptureShortcuts.publish(context)
        }
        applied = wanted
    }

    private fun PackageManager.setState(name: String, state: Int) = setComponentEnabledSetting(
        ComponentName(context.packageName, LauncherIcons.aliasOf(name)),
        state,
        PackageManager.DONT_KILL_APP
    )
}
