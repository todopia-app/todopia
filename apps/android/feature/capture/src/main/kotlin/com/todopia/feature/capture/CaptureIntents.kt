package com.todopia.feature.capture

import android.app.PendingIntent
import android.content.Context
import android.content.Intent

/** The one way every entry point (tile, widget, shortcut, notification) opens the capture window. */
internal object CaptureIntents {
    /** The action of the window's intent (a launcher shortcut needs one). */
    const val ACTION_CAPTURE = "com.todopia.action.CAPTURE"

    fun open(context: Context): Intent = Intent(ACTION_CAPTURE)
        .setClass(context, CaptureActivity::class.java)
        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_NO_ANIMATION)

    fun pending(context: Context, requestCode: Int): PendingIntent = PendingIntent.getActivity(
        context,
        requestCode,
        open(context),
        PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
    )
}
