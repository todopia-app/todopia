// No web twin: the configuration activity of the widgets (spec §9): shown on placement and, on API 31+, on reconfigure
// (`widgetFeatures="reconfigurable|configuration_optional"`). It edits one widget's [WidgetConfig] with a live preview.
package com.todopia.feature.appwidget

import android.appwidget.AppWidgetManager
import android.content.Intent
import android.content.res.Configuration
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import com.todopia.core.Clock
import com.todopia.model.settings.preferences
import com.todopia.model.store.MapPlannerReader
import com.todopia.ui.theme.ThemeId
import java.time.ZoneId
import java.util.Locale

/** Configures one placed widget; the launcher starts it with the widget's id (it is exported for that). */
class WidgetConfigActivity : ComponentActivity() {
    private var appWidgetId = AppWidgetManager.INVALID_APPWIDGET_ID

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        appWidgetId = intent.getIntExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, AppWidgetManager.INVALID_APPWIDGET_ID)
        // Backing out must tell the launcher not to place the widget (below API 31, where configuration is required).
        setResult(RESULT_CANCELED, resultIntent())
        if (appWidgetId == AppWidgetManager.INVALID_APPWIDGET_ID) {
            WidgetLog.w("config closed: the launcher gave no widget id (${intent.action})")
            finish()
            return
        }
        // The activity is exported for the launcher: an id that is not one of our placed widgets is not configured.
        val kind = WidgetProviders.kindOf(this, AppWidgetManager.getInstance(this), appWidgetId)
        if (kind == null) {
            WidgetLog.w("config closed: id=$appWidgetId is not a placed widget of ours")
            finish()
            return
        }
        val store = WidgetConfigStore(this)
        val initial = store.load(appWidgetId, kind)
        WidgetLog.i("config open id=$appWidgetId kind=$kind")
        setContent {
            WidgetConfigScreen(
                initial = initial,
                theme = rememberAppTheme(),
                preview = { config -> LivePreview(config) },
                onSave = { config ->
                    WidgetLog.i("config save id=$appWidgetId $config")
                    store.save(appWidgetId, config)
                    WidgetUpdater.updateFromReceiver(this, setOf(appWidgetId), null)
                    setResult(RESULT_OK, resultIntent())
                    finish()
                },
                onCancel = {
                    WidgetLog.i("config cancel id=$appWidgetId")
                    finish()
                }
            )
        }
    }

    private fun resultIntent(): Intent = Intent().putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, appWidgetId)
}

private fun Configuration.isNight(): Boolean =
    uiMode and Configuration.UI_MODE_NIGHT_MASK == Configuration.UI_MODE_NIGHT_YES

/** The theme the app shows, for the screen's own chrome (the system's default pair until the data has arrived). */
@Composable
private fun rememberAppTheme(): ThemeId {
    val night = LocalConfiguration.current.isNight()
    var theme by remember(night) { mutableStateOf(if (night) ThemeId.Dark else ThemeId.Light) }
    LaunchedEffect(night) {
        val data = WidgetHost.current()?.dataSource?.load() ?: return@LaunchedEffect
        theme = resolveWidgetTheme(WidgetConfig.default(WidgetKind.DAY), data.preferences, night)
    }
    return theme
}

/** The widget as [config] would show it, from the real store when the app has wired it (an empty one before). */
@Composable
private fun LivePreview(config: WidgetConfig) {
    val context = LocalContext.current
    val device = LocalConfiguration.current
    var content by remember { mutableStateOf<WidgetContent?>(null) }
    LaunchedEffect(config, device) {
        val wiring = WidgetHost.current()
        val started = WidgetLog.now()
        // load() hands over a snapshot valid for the synchronous code that follows: the content is built right here.
        val data = wiring?.dataSource?.load()
            ?: WidgetData(MapPlannerReader(), preferences(null, Locale.getDefault()), ZoneId.systemDefault())
        val env = WidgetEnv.of(
            data,
            (wiring?.clock ?: Clock.System).now(),
            systemDark = device.isNight(),
            fontScale = device.fontScale,
            strings = AndroidWidgetStrings(context)
        ).sized(WidgetSize(PREVIEW_WIDTH_DP, previewHeight(config.kind).value.toInt()))
        content = WidgetModel.build(config, env)
        WidgetLog.i("config preview ${config.kind} built in ${WidgetLog.ms(started)}ms")
    }
    val shown = content ?: return
    WidgetPreview(shown, Modifier.fillMaxWidth().height(previewHeight(config.kind)))
}

private fun previewHeight(kind: WidgetKind) = when (kind) {
    WidgetKind.DAY -> 200.dp
    WidgetKind.DAYS -> 260.dp
    WidgetKind.WEEK -> 190.dp
    WidgetKind.CALENDAR -> 320.dp
}

private const val PREVIEW_WIDTH_DP = 320
