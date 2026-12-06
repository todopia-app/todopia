// No web twin: the widgets' log (logcat tag `tp-widget`). Every pass, render, tap and window of the widgets leaves one line,
// so a report from a phone ("it was slow", "it closed") can be read back with `adb logcat -s tp-widget`. Failures still go
// to the crash journal through Faults; this is the trail around them. The sizes of what is handed to the launcher are
// measured only at DEBUG (`adb shell setprop log.tag.tp-widget DEBUG`): parcelling a widget once more costs time.
package com.todopia.feature.appwidget

import android.os.Parcel
import android.os.SystemClock
import android.util.Log
import android.widget.RemoteViews

internal object WidgetLog {
    const val TAG = "tp-widget"

    /** Whether the costly measures (the parcelled size of a widget's views) are taken. */
    val measuring: Boolean get() = Log.isLoggable(TAG, Log.DEBUG)

    fun i(message: String) {
        Log.i(TAG, message)
    }

    fun w(message: String, error: Throwable? = null) {
        Log.w(TAG, message, error)
    }

    /** Milliseconds since [startNanos] (`SystemClock.elapsedRealtimeNanos`), one decimal. */
    fun ms(startNanos: Long): String {
        val tenths = (SystemClock.elapsedRealtimeNanos() - startNanos) / NANOS_PER_TENTH_MS
        return "${tenths / TENTHS}.${tenths % TENTHS}"
    }

    fun now(): Long = SystemClock.elapsedRealtimeNanos()

    /** The parcelled size of [views] in bytes: what the launcher receives and parses (DEBUG only, see [measuring]). */
    fun bytes(views: RemoteViews): Int {
        val parcel = Parcel.obtain()
        return try {
            views.writeToParcel(parcel, 0)
            parcel.dataSize()
        } finally {
            parcel.recycle()
        }
    }

    private const val NANOS_PER_TENTH_MS = 100_000L
    private const val TENTHS = 10
}
