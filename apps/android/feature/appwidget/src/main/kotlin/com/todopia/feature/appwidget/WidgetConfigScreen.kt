// No web twin: the widget's settings screen (spec §9: "a configuration activity shown on placement and on reconfigure, with a
// live preview"). Compose is fine here, it is not latency critical. It only edits a [WidgetConfig]; the activity saves it.
package com.todopia.feature.appwidget

import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.detectHorizontalDragGestures
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.systemBarsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.Saver
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.ProgressBarRangeInfo
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.progressBarRangeInfo
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.setProgress
import androidx.compose.ui.unit.dp
import com.todopia.ui.Chip
import com.todopia.ui.Text
import com.todopia.ui.theme.Dope
import com.todopia.ui.theme.DopeTheme
import com.todopia.ui.theme.ThemeId
import kotlin.math.roundToInt

/**
 * The settings of one widget: the live [preview] on top (what the widget will show, in its own theme), the options under it.
 * [theme] is the theme the screen itself wears (the app's).
 */
@Composable
internal fun WidgetConfigScreen(
    initial: WidgetConfig,
    theme: ThemeId,
    preview: @Composable (WidgetConfig) -> Unit,
    onSave: (WidgetConfig) -> Unit,
    onCancel: () -> Unit
) {
    var config by rememberSaveable(stateSaver = ConfigSaver) { mutableStateOf(initial) }
    DopeTheme(theme) {
        val colors = Dope.colors
        Column(Modifier.fillMaxSize().background(colors.background).systemBarsPadding()) {
            Column(Modifier.weight(1f).verticalScroll(rememberScrollState()).padding(16.dp)) {
                Text(stringResource(R.string.widget_config_title), style = Dope.type.title)
                Backdrop(Modifier.padding(top = 16.dp, bottom = 8.dp)) { preview(config) }
                Options(config) { config = it }
            }
            Row(
                Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp),
                horizontalArrangement = Arrangement.End
            ) {
                Chip(onClick = onCancel) { Text(stringResource(R.string.widget_config_cancel)) }
                Chip(onClick = { onSave(config) }, modifier = Modifier.padding(start = 8.dp)) {
                    Text(stringResource(R.string.widget_config_save))
                }
            }
        }
    }
}

/** The edits survive a rotation and process death: a config as a list of its fields (enums by name). */
private val ConfigSaver: Saver<WidgetConfig, List<Any>> = Saver(
    save = { c ->
        listOf(
            c.kind.name,
            c.dayOffset.name,
            c.days,
            c.showCompleted,
            c.textSize.name,
            c.opacity,
            c.theme,
            c.hourHeight.name
        )
    },
    restore = { v ->
        runCatching {
            WidgetConfig(
                kind = WidgetKind.valueOf(v[0] as String),
                dayOffset = DayOffset.valueOf(v[1] as String),
                days = v[2] as Int,
                showCompleted = v[3] as Boolean,
                textSize = WidgetTextSize.valueOf(v[4] as String),
                opacity = v[5] as Int,
                theme = v[6] as String,
                hourHeight = HourHeight.valueOf(v[7] as String)
            ).normalized()
        }.getOrNull()
    }
)

/** What the preview sits on: a soft gradient, so the background's opacity can be seen. */
@Composable
private fun Backdrop(modifier: Modifier, content: @Composable () -> Unit) {
    val colors = Dope.colors
    Box(
        modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(Dope.shapes.radiusLg))
            .background(Brush.linearGradient(listOf(colors.accent, colors.muted, colors.sidebarAccent)))
            .padding(16.dp)
    ) { content() }
}

@Composable
private fun Options(config: WidgetConfig, onChange: (WidgetConfig) -> Unit) {
    if (config.kind == WidgetKind.DAY) {
        Option(stringResource(R.string.widget_config_day)) {
            Choice(
                selected = config.dayOffset == DayOffset.TODAY,
                label = stringResource(R.string.widget_today)
            ) { onChange(config.copy(dayOffset = DayOffset.TODAY)) }
            Choice(
                selected = config.dayOffset == DayOffset.TOMORROW,
                label = stringResource(R.string.widget_tomorrow)
            ) { onChange(config.copy(dayOffset = DayOffset.TOMORROW)) }
        }
    } else {
        Option(stringResource(R.string.widget_config_days)) {
            for (days in config.kind.dayOptions.sorted()) {
                val label = if (days == AUTO_DAYS) stringResource(R.string.widget_config_auto) else days.toString()
                Choice(selected = config.days == days, label = label) { onChange(config.copy(days = days)) }
            }
        }
    }
    if (config.kind == WidgetKind.CALENDAR) {
        Option(stringResource(R.string.widget_config_hour_height)) {
            for (height in HourHeight.entries) {
                Choice(selected = config.hourHeight == height, label = hourLabel(height)) {
                    onChange(config.copy(hourHeight = height))
                }
            }
        }
    }
    Option(stringResource(R.string.widget_config_completed)) {
        Choice(selected = config.showCompleted, label = stringResource(R.string.widget_config_show)) {
            onChange(config.copy(showCompleted = true))
        }
        Choice(selected = !config.showCompleted, label = stringResource(R.string.widget_config_hide)) {
            onChange(config.copy(showCompleted = false))
        }
    }
    Option(stringResource(R.string.widget_config_text_size)) {
        for (size in WidgetTextSize.entries) {
            Choice(selected = config.textSize == size, label = sizeLabel(size)) {
                onChange(config.copy(textSize = size))
            }
        }
    }
    OpacityOption(config.opacity) { onChange(config.copy(opacity = it)) }
    Option(stringResource(R.string.widget_config_theme)) {
        Choice(
            selected = config.theme == WidgetConfig.FOLLOW_APP,
            label = stringResource(R.string.widget_config_theme_follow)
        ) {
            onChange(config.copy(theme = WidgetConfig.FOLLOW_APP))
        }
        for (theme in ThemeId.entries) {
            Choice(selected = config.theme == theme.id, label = theme.title) { onChange(config.copy(theme = theme.id)) }
        }
    }
}

@Composable
private fun hourLabel(height: HourHeight): String = stringResource(
    when (height) {
        HourHeight.COMPACT -> R.string.widget_config_hour_compact
        HourHeight.NORMAL -> R.string.widget_config_hour_normal
        HourHeight.LARGE -> R.string.widget_config_hour_large
    }
)

@Composable
private fun sizeLabel(size: WidgetTextSize): String = stringResource(
    when (size) {
        WidgetTextSize.SMALL -> R.string.widget_config_size_small
        WidgetTextSize.MEDIUM -> R.string.widget_config_size_medium
        WidgetTextSize.LARGE -> R.string.widget_config_size_large
    }
)

@Composable
private fun Option(title: String, content: @Composable () -> Unit) {
    Column(Modifier.padding(top = 16.dp)) {
        Text(title, style = Dope.type.bodyMedium, color = Dope.colors.mutedForeground)
        FlowRow(Modifier.padding(top = 4.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) { content() }
    }
}

@Composable
private fun Choice(selected: Boolean, label: String, onClick: () -> Unit) {
    Chip(onClick = onClick, selected = selected) { Text(label) }
}

@Composable
private fun OpacityOption(opacity: Int, onChange: (Int) -> Unit) {
    Column(Modifier.padding(top = 16.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text(
                stringResource(R.string.widget_config_opacity),
                Modifier.weight(1f),
                style = Dope.type.bodyMedium,
                color = Dope.colors.mutedForeground
            )
            Text(stringResource(R.string.widget_config_opacity_value, opacity), style = Dope.type.figures)
        }
        OpacitySlider(opacity, onChange)
    }
}

/** A 0-100 % slider: a drag or a tap sets the value; accessibility services can set it too. */
@Composable
private fun OpacitySlider(value: Int, onChange: (Int) -> Unit) {
    val colors = Dope.colors
    var width by remember { mutableIntStateOf(0) }
    val label = stringResource(R.string.widget_config_opacity)
    fun fractionAt(x: Float): Int = if (width <= 0) value else (x / width * PERCENT).roundToInt().coerceIn(0, PERCENT)
    Box(
        Modifier
            .fillMaxWidth()
            .height(44.dp)
            .onSizeChanged { width = it.width }
            .pointerInput(width) { detectTapGestures { onChange(fractionAt(it.x)) } }
            .pointerInput(width) {
                detectHorizontalDragGestures { change, _ -> onChange(fractionAt(change.position.x)) }
            }
            .semantics {
                contentDescription = label
                progressBarRangeInfo = ProgressBarRangeInfo(value / PERCENT.toFloat(), 0f..1f, STEPS)
                setProgress { target ->
                    onChange((target * PERCENT).roundToInt().coerceIn(0, PERCENT))
                    true
                }
            },
        contentAlignment = Alignment.CenterStart
    ) {
        val fraction = value / PERCENT.toFloat()
        Box(Modifier.fillMaxWidth().height(4.dp).clip(RoundedCornerShape(2.dp)).background(colors.border))
        Box(Modifier.fillMaxWidth(fraction).height(4.dp).clip(RoundedCornerShape(2.dp)).background(colors.brand))
        Row(Modifier.fillMaxWidth()) {
            Spacer(Modifier.weight(fraction.coerceAtLeast(MIN_WEIGHT)))
            Box(Modifier.size(16.dp).clip(CircleShape).background(colors.brand))
            Spacer(Modifier.weight((1f - fraction).coerceAtLeast(MIN_WEIGHT)))
        }
    }
}

private const val PERCENT = 100
private const val STEPS = 99
private const val MIN_WEIGHT = 0.0001f
