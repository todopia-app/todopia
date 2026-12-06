package com.todopia.feature.account

import android.content.ActivityNotFoundException
import android.content.Context
import android.net.Uri
import androidx.browser.customtabs.CustomTabsIntent

/**
 * Opens [uri] in a Custom Tab (the browser's own session, passkeys and password manager). Without a Custom Tabs provider
 * the intent is a plain `VIEW` and opens the default browser. Returns false when nothing can open it.
 */
fun openCustomTab(context: Context, uri: Uri): Boolean = try {
    CustomTabsIntent.Builder()
        .setShareState(CustomTabsIntent.SHARE_STATE_OFF)
        .build()
        .launchUrl(context, uri)
    true
} catch (_: ActivityNotFoundException) {
    false
}
