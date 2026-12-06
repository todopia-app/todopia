package com.todopia.feature.capture

import android.content.Context
import androidx.core.content.pm.ShortcutInfoCompat
import androidx.core.content.pm.ShortcutManagerCompat
import androidx.core.graphics.drawable.IconCompat

/** The launcher shortcut (long-press the icon → New task). */
object CaptureShortcuts {
    private const val ID = "capture_new_task"

    /** Publishes the dynamic shortcut; safe to call on every app start (it replaces itself). */
    fun publish(context: Context): Boolean {
        val shortcut = ShortcutInfoCompat.Builder(context, ID)
            .setShortLabel(context.getString(R.string.shortcut_short_label))
            .setLongLabel(context.getString(R.string.shortcut_long_label))
            .setIcon(IconCompat.createWithResource(context, R.drawable.ic_capture_shortcut))
            .setIntent(CaptureIntents.open(context))
            .setRank(0)
            .build()
        return ShortcutManagerCompat.setDynamicShortcuts(context, listOf(shortcut))
    }
}
