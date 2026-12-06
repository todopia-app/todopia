// Port of web/src/lib/commands/types.ts `CommandContext`: what a command reads. The web's context also carries the
// UI ports (selection, editor, notices); on Android a command returns what the UI should do instead (`Info.kt`).
package com.todopia.appmands

import com.todopia.core.Clock
import com.todopia.core.localDay
import com.todopia.model.reminders.ReminderDefaults
import com.todopia.model.reminders.reminderDefaults
import com.todopia.model.schedule.ScheduleCtx
import com.todopia.model.settings.Preferences
import com.todopia.model.settings.ThemeScheme
import com.todopia.model.settings.preferences
import com.todopia.model.store.PlannerReader
import com.todopia.model.tasktag.UuidV5
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.util.Locale
import todopia.sync.v1.ListKind

/** The side panel in view (the web's `ui.panel()`): a reopen in the backlog panel keeps an undated task there. */
enum class Panel { LISTS, BACKLOG, TRASH }

/**
 * The device and UI state commands read, which the store does not hold: the device [zone] and [locale] (a
 * preference the row leaves unset follows it), the [panel] in view, the sidebar's "hide scheduled" view state, and the
 * theme catalogue ([themeScheme]: the scheme of a catalogue id, null for an unknown one; the catalogue is `:ui`'s).
 */
class CommandEnvironment(
    val zone: ZoneId,
    val locale: Locale,
    val themeScheme: (String) -> ThemeScheme?,
    val panel: Panel = Panel.LISTS,
    val hideScheduled: Boolean = true
)

/**
 * One run's view of the world, built by the [Runner] per run: the visible state [reader] (never written: a command
 * returns mutations), the clock and device zone, the user's [prefs] (locale defaults where the row is silent), the id
 * sources ([idGen] a fresh UUIDv7, [uuidv5] for link ids) and the device's [today].
 */
class CommandContext(
    val reader: PlannerReader,
    val clock: Clock,
    val env: CommandEnvironment,
    val idGen: () -> String,
    val uuidv5: UuidV5
) {
    val zone: ZoneId get() = env.zone

    /** The run's instant (read once: every rule of one run sees the same now). */
    val now: Instant = clock.now()

    val today: LocalDate = localDay(now, env.zone)

    val prefs: Preferences by lazy { preferences(reader.settings, env.locale) }

    /** The user's default reminders (M5c A3): what a create or a first date writes. */
    val defaults: ReminderDefaults by lazy { reminderDefaults(reader.settings) }

    /** The transitions' context (the date panel's quick buttons). */
    val scheduleCtx: ScheduleCtx get() = ScheduleCtx(env.zone, now, prefs.defaultDurationMin, prefs.weekStart)

    /** The live Inbox, where a task without a target goes; null before the bootstrap delivered it. */
    val inboxId: String? by lazy {
        reader.lists.values.firstOrNull { it.kind == ListKind.LIST_KIND_INBOX && it.deleted_at == null }?.id
    }
}
