package com.todopia.appponents

import androidx.compose.runtime.Immutable
import androidx.compose.runtime.State
import androidx.compose.runtime.staticCompositionLocalOf
import com.todopia.model.settings.Preferences
import com.todopia.model.store.PlannerReader
import java.time.Instant
import java.time.ZoneId
import java.util.Locale

/**
 * What every screen reads: the visible store (through the model's [PlannerReader]), the synced preferences, the
 * device zone and locale, and "now". The app publishes a new snapshot whenever the store's revision moves (at most
 * once per frame), the zone changes or the minute ticks; screens read it and never write it. Writes go through the
 * commands (apps/android/AGENTS.md invariant 3).
 *
 * The reader keeps the engine's own maps (no copy): a snapshot is only valid on the main thread and for the frame it
 * was published in. [revision] is the memoisation key for derived views.
 */
@Immutable
class PlannerSnapshot(
    val reader: PlannerReader,
    val prefs: Preferences,
    val zone: ZoneId,
    val locale: Locale,
    val now: Instant
) {
    val revision: Long get() = reader.revision
}

/** The current snapshot, provided by the app's root. */
val LocalPlanner = staticCompositionLocalOf<State<PlannerSnapshot>> {
    error("LocalPlanner is not provided: wrap the screen in the app's planner provider")
}
