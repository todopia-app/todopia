package com.todopia.feature.account

import android.app.Activity
import android.content.Intent
import android.os.Bundle

/**
 * Receives the OAuth redirect (the App Link, and the custom scheme in debug builds), hands it to
 * [OAuthRedirects] and brings the app's main activity to the front, which also closes the Custom Tab above it.
 * Translucent and finished at once: it never draws.
 */
class OAuthRedirectActivity : Activity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        forward(intent)
        finish()
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        forward(intent)
        finish()
    }

    private fun forward(intent: Intent?) {
        intent?.data?.let(OAuthRedirects::deliver)
        val main = packageManager.getLaunchIntentForPackage(packageName) ?: return
        // The main activity is already below the Custom Tab: single-top + clear-top brings it back and closes the tab.
        startActivity(main.addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP))
    }
}
