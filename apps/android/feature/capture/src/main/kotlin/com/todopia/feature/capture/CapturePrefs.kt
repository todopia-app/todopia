package com.todopia.feature.capture

import android.content.Context
import android.content.SharedPreferences
import androidx.core.content.edit

/**
 * The module's one SharedPreferences file (the palette, the settings, the notification flag). Loaded once per
 * process: [prewarm] moves that first disk read off the capture window's start path.
 */
internal object CapturePrefs {
    private const val FILE = "todopia_capture"

    fun of(context: Context): SharedPreferences =
        context.applicationContext.getSharedPreferences(FILE, Context.MODE_PRIVATE)
}

/** Capture's synced-by-hand device settings (Settings in the app writes them; the window reads them). */
object CaptureSettings {
    private const val KEY_WITHOUT_UNLOCKING = "capture_without_unlocking"

    /**
     * "Capture without unlocking" (default on): the capture window opens over the lock screen. When off, a locked
     * device is asked to unlock first and the input appears only after it did.
     */
    fun captureWithoutUnlocking(context: Context): Boolean =
        CapturePrefs.of(context).getBoolean(KEY_WITHOUT_UNLOCKING, true)

    fun setCaptureWithoutUnlocking(context: Context, enabled: Boolean) {
        CapturePrefs.of(context).edit { putBoolean(KEY_WITHOUT_UNLOCKING, enabled) }
    }
}
