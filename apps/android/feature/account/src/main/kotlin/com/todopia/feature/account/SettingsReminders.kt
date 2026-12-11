// Port of web/src/lib/features/account/RemindersSettings.svelte (M5c spec §8.2, A4, A5, A23) with the phone's permissions
// (spec §11): whether notifications and exact alarms are allowed (the app owns the platform side), the two default lists
// (the date panel's reminder editor, as a list with "Add reminder") and the zone all-day reminders fire on. Defaults and
// the zone are synced settings (`undo = false`, ADR 0011).
package com.todopia.feature.account

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import com.todopia.appmands.DefaultReminders
import com.todopia.appmands.Runner
import com.todopia.appmands.SettingsCommands
import com.todopia.core.formatTime
import com.todopia.model.reminders.MAX_REMINDERS
import com.todopia.model.reminders.Reminder
import com.todopia.model.reminders.ReminderKind
import com.todopia.model.reminders.canonical
import com.todopia.model.reminders.presets
import com.todopia.model.reminders.reminderDefaults
import com.todopia.model.settings.Preferences
import com.todopia.model.store.PlannerReader
import com.todopia.ui.Chip
import com.todopia.ui.DISABLED_ALPHA
import com.todopia.ui.Icon
import com.todopia.ui.IconButton
import com.todopia.ui.Menu
import com.todopia.ui.MenuItem
import com.todopia.ui.Text
import com.todopia.ui.TouchTarget
import com.todopia.ui.icons.DopeIcons
import com.todopia.ui.theme.Dope
import java.time.ZoneId

/** Whether the app may do something the platform asks permission for. */
enum class PermissionState {
    /** Allowed. */
    GRANTED,

    /** Not allowed (yet): the row offers "Allow". */
    NOT_GRANTED,

    /** The platform version needs no permission (exact alarms below Android 12). */
    NOT_NEEDED
}

/** What the Reminders section shows of the platform: notifications (Android 13+) and exact alarms. */
data class ReminderPermissions(
    val notifications: PermissionState = PermissionState.GRANTED,
    val exactAlarms: PermissionState = PermissionState.GRANTED
)

@Composable
internal fun RemindersSection(
    reader: PlannerReader,
    prefs: Preferences,
    runner: Runner,
    zone: ZoneId,
    permissions: ReminderPermissions,
    actions: SettingsActions,
    enabled: Boolean
) {
    val defaults = remember(reader.settings) { reminderDefaults(reader.settings) }
    SettingsGroup(null) {
        PermissionRow(
            stringResource(R.string.settings_notifications),
            stringResource(R.string.settings_notifications_hint),
            permissions.notifications,
            actions::requestNotifications
        )
        RowDivider()
        PermissionRow(
            stringResource(R.string.settings_exact_alarms),
            stringResource(R.string.settings_exact_alarms_hint),
            permissions.exactAlarms,
            actions::requestExactAlarms
        )
    }
    SettingsGroup(stringResource(R.string.settings_default_reminders)) {
        for (kind in listOf(ReminderKind.TIMED, ReminderKind.ALL_DAY)) {
            DefaultsEditor(
                kind = kind,
                list = defaults.of(kind),
                hour12 = prefs.hour12,
                enabled = enabled,
                onChange = { next ->
                    val added = next.size > defaults.of(kind).size
                    runner.run(SettingsCommands.defaultReminders, DefaultReminders(kind, next, quiet = true))
                    // A default added while notifications are still off asks for them in the same tap (R21).
                    if (added && permissions.notifications == PermissionState.NOT_GRANTED) {
                        actions.requestNotifications()
                    }
                }
            )
            RowDivider()
        }
        ZoneRow(prefs.timezone, zone, runner, enabled)
    }
    SettingsGroup(stringResource(R.string.settings_email)) {
        SwitchRow(
            stringResource(R.string.settings_weekly_report),
            prefs.weeklyReport,
            { runner.run(SettingsCommands.weeklyReport, it) },
            hint = stringResource(R.string.settings_weekly_report_hint),
            enabled = enabled
        )
    }
}

@Composable
private fun PermissionRow(label: String, hint: String, state: PermissionState, onAllow: () -> Unit) {
    SettingsRow(label, hint = hint) {
        when (state) {
            PermissionState.GRANTED -> Text(
                stringResource(R.string.settings_allowed),
                color = Dope.colors.mutedForeground
            )

            PermissionState.NOT_NEEDED ->
                Text(stringResource(R.string.settings_not_needed), color = Dope.colors.mutedForeground)

            PermissionState.NOT_GRANTED -> Chip(
                onClick = onAllow,
                modifier = Modifier.semantics { contentDescription = label }
            ) { Text(stringResource(R.string.settings_allow)) }
        }
    }
}

/**
 * One kind's default reminders: a row with the kind and "Add" (a menu of the presets not yet in the list), then a row
 * for each reminder with its remove button. The add chip is named by the kind's full title ("Add reminder to …").
 */
@Composable
private fun DefaultsEditor(
    kind: ReminderKind,
    list: List<Reminder>,
    hour12: Boolean,
    enabled: Boolean,
    onChange: (List<Reminder>) -> Unit
) {
    val timed = kind == ReminderKind.TIMED
    val title = stringResource(if (timed) R.string.settings_reminders_timed else R.string.settings_reminders_all_day)
    val short =
        stringResource(
            if (timed) R.string.settings_reminders_timed_short else R.string.settings_reminders_all_day_short
        )
    var menu by remember { mutableStateOf(false) }
    val addable = presets(kind).filter { p -> list.none { it.code == p.code } }
    Column(Modifier.fillMaxWidth()) {
        SettingsRow(
            short,
            hint = if (list.isEmpty()) stringResource(R.string.settings_reminder_none) else null,
            enabled = enabled
        ) {
            if (list.size < MAX_REMINDERS && addable.isNotEmpty()) {
                val addTo = stringResource(R.string.settings_reminder_add_to, title)
                Box {
                    Chip(
                        onClick = { menu = true },
                        enabled = enabled,
                        modifier = Modifier.semantics { contentDescription = addTo },
                        leading = { Icon(DopeIcons.Plus, size = 16.dp) }
                    ) { Text(stringResource(R.string.settings_add)) }
                    Menu(expanded = menu, onDismissRequest = { menu = false }) {
                        for (p in addable) {
                            MenuItem(reminderLabel(p, hour12), {
                                menu = false
                                canonical(list + p)?.let(onChange)
                            })
                        }
                    }
                }
            }
        }
        for (r in list) {
            val label = reminderLabel(r, hour12)
            Row(
                Modifier
                    .fillMaxWidth()
                    .heightIn(min = TouchTarget)
                    .alpha(if (enabled) 1f else DISABLED_ALPHA)
                    .padding(start = 16.dp, end = 4.dp),
                verticalAlignment = Alignment.CenterVertically
            ) {
                Icon(DopeIcons.Bell, Modifier.padding(end = 10.dp), tint = Dope.colors.mutedForeground, size = 16.dp)
                Text(label, Modifier.weight(1f))
                IconButton(
                    DopeIcons.X,
                    stringResource(R.string.settings_reminder_remove, label),
                    { canonical(list - r)?.let(onChange) },
                    enabled = enabled
                )
            }
        }
        if (list.isNotEmpty()) Spacer(Modifier.height(4.dp))
    }
}

@Composable
private fun ZoneRow(stored: String, device: ZoneId, runner: Runner, enabled: Boolean) {
    val show = stored != device.id && runner.available(SettingsCommands.timeZone, device.id)
    SettingsRow(
        stringResource(R.string.settings_zone),
        hint = stored.ifEmpty { stringResource(R.string.settings_zone_unset) },
        enabled = enabled
    ) {
        if (show) {
            Chip(onClick = { runner.run(SettingsCommands.timeZone, device.id) }) {
                Text(stringResource(R.string.settings_zone_use, device.id))
            }
        }
    }
}

/**
 * `At start`, `1 h 30 min before`, `2 days 3 h before`; `On the day · 09:00`, `The day before · 09:00`,
 * `2 weeks before · 5:00 PM` (the web's `reminderLabel`).
 */
@Composable
internal fun reminderLabel(r: Reminder, hour12: Boolean): String = when (r) {
    is Reminder.Timed -> timedLabel(r.beforeMin)

    is Reminder.AllDay -> {
        val n = r.daysBefore
        val day = when {
            n == 0 -> stringResource(R.string.settings_on_the_day)
            n == 1 -> stringResource(R.string.settings_the_day_before)
            n % 7 == 0 -> pluralStringResource(R.plurals.settings_weeks_before, n / 7, n / 7)
            else -> pluralStringResource(R.plurals.settings_days_before, n, n)
        }
        stringResource(R.string.settings_reminder_at_time, day, formatTime(r.minute, hour12))
    }
}

@Composable
private fun timedLabel(beforeMin: Int): String {
    if (beforeMin == 0) return stringResource(R.string.settings_reminder_at_start)
    val days = beforeMin / 1440
    val hours = beforeMin % 1440 / 60
    val minutes = beforeMin % 60
    val parts = ArrayList<String>(3)
    if (days > 0) parts += pluralStringResource(R.plurals.settings_n_days, days, days)
    if (hours > 0) parts += stringResource(R.string.settings_n_hours, hours)
    if (minutes > 0) parts += stringResource(R.string.settings_n_minutes, minutes)
    return stringResource(R.string.settings_reminder_before, parts.joinToString(" "))
}
