package com.todopia.feature.account

import androidx.compose.runtime.State
import androidx.compose.runtime.mutableStateOf
import com.todopia.appmands.CommandEnvironment
import com.todopia.appmands.MutationSink
import com.todopia.appmands.Runner
import com.todopia.appponents.PlannerSnapshot
import com.todopia.core.Clock
import com.todopia.model.settings.ThemeScheme
import com.todopia.model.settings.preferences
import com.todopia.model.store.MapPlannerReader
import com.todopia.sync.Rebase
import com.todopia.ui.theme.ThemeId
import java.time.Instant
import java.time.ZoneId
import java.util.Locale
import todopia.sync.v1.EntityKind
import todopia.sync.v1.Mutation
import todopia.sync.v1.UserSettings

val SETTINGS_NOW: Instant = Instant.parse("2026-11-23T09:00:00Z")
val SETTINGS_ZONE: ZoneId = ZoneId.of("Europe/Berlin")

/** The catalogue's scheme of a theme id, as the app wires it into the command environment. */
fun catalogueScheme(id: String): ThemeScheme? = ThemeId.byId(id)?.let {
    if (it.scheme == com.todopia.ui.theme.ThemeScheme.Dark) ThemeScheme.DARK else ThemeScheme.LIGHT
}

/**
 * A store holding the user's settings row: the runner's mutations are applied with the sync layer's pure rebase and a new
 * snapshot is published after each, as the app does when the engine's revision moves. [row] is the visible row.
 */
class SettingsStore(initial: UserSettings? = UserSettings(id = "s1", user_id = "u1")) : MutationSink {
    var row: UserSettings? = initial
        private set
    private var revision = 1L
    val planner = mutableStateOf(snapshot())
    val sent = ArrayList<Mutation>()

    val runner = Runner(
        sink = this,
        reader = { snapshot().reader },
        rejections = { AutoCloseable { } },
        clock = Clock { SETTINGS_NOW },
        environment = { CommandEnvironment(SETTINGS_ZONE, Locale.US, ::catalogueScheme) }
    )

    val state: State<PlannerSnapshot> get() = planner

    fun snapshot() = PlannerSnapshot(
        MapPlannerReader(settings = row, revision = revision),
        preferences(row, Locale.US),
        SETTINGS_ZONE,
        Locale.US,
        SETTINGS_NOW
    )

    override fun mutate(m: List<Mutation>) {
        sent += m
        for (x in m) {
            if (x.entity == EntityKind.ENTITY_KIND_USER_SETTINGS) row = Rebase.rebase(row, listOf(x)) as UserSettings?
        }
        revision++
        planner.value = snapshot()
    }
}
