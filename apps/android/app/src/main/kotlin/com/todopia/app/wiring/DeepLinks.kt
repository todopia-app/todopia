package com.todopia.app.wiring

import android.content.Intent
import com.todopia.core.parseIsoDate
import com.todopia.feature.appwidget.WidgetIntents
import java.time.LocalDate
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow

/** Where an outside entry point (a widget row, a notification) asks the app to go. */
sealed interface DeepLink {
    data class OpenTask(val taskId: String, val occurrence: String?) : DeepLink

    data class OpenDay(val day: LocalDate) : DeepLink
}

/** The one pending link; the shell consumes it once it is signed in and showing. Main thread. */
class DeepLinks {
    private val pending = MutableStateFlow<DeepLink?>(null)
    val link: StateFlow<DeepLink?> = pending

    fun consume() {
        pending.value = null
    }

    /** Reads a launch intent; true when it carried a link. */
    fun offer(intent: Intent?): Boolean {
        val link = parse(intent) ?: return false
        pending.value = link
        return true
    }

    private fun parse(intent: Intent?): DeepLink? = when (intent?.action) {
        WidgetIntents.ACTION_OPEN_TASK -> intent.getStringExtra(WidgetIntents.EXTRA_TASK_ID)?.let {
            DeepLink.OpenTask(it, intent.getStringExtra(WidgetIntents.EXTRA_OCCURRENCE))
        }

        WidgetIntents.ACTION_OPEN_DAY -> intent.getStringExtra(WidgetIntents.EXTRA_DAY)?.let(::parseIsoDate)?.let {
            DeepLink.OpenDay(it)
        }

        else -> null
    }
}
