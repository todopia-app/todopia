package com.todopia.feature.account

import android.net.Uri
import com.todopia.auth.OAuthCallback
import com.todopia.auth.OAuthRedirect
import java.net.URI
import java.net.URISyntaxException
import kotlinx.coroutines.channels.BufferOverflow
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.receiveAsFlow

/**
 * The process-wide hand-off of the OAuth redirect: [OAuthRedirectActivity] [deliver]s the URI it received and the
 * [AccountController] collects [redirects].
 *
 * A channel, not a replaying shared flow: a redirect that arrives before any controller exists (the redirect started the
 * process) waits for it, and is handed over exactly once.
 */
object OAuthRedirects {
    private val channel = Channel<Uri>(capacity = 4, onBufferOverflow = BufferOverflow.DROP_OLDEST)

    val redirects: Flow<Uri> = channel.receiveAsFlow()

    fun deliver(uri: Uri) {
        channel.trySend(uri)
    }
}

/**
 * The two forms of the redirect the server sends at the end of a native OAuth sign-in (ADR 0044, `TP_NATIVE_REDIRECT_URI`):
 * the verified App Link `https://todopia.app/api/auth/oauth/native` in production, and the custom scheme
 * `com.todopia.app:/oauth` in development (debug builds only). The manifests' filters repeat [APP_LINK_HOST] and
 * [APP_LINK_PATH] (a test keeps them equal).
 */
object NativeRedirect {
    const val APP_LINK_HOST = "todopia.app"
    const val APP_LINK_PATH = "/api/auth/oauth/native"

    /**
     * What [uri] carries. `:auth`'s [OAuthRedirect.parse] reads the custom-scheme form only (it rejects a URI with an
     * authority), so an App Link on [host] and [APP_LINK_PATH] is rewritten to the scheme form with its query and parsed
     * by it; any other https URI is not ours.
     */
    fun parse(uri: String, host: String = APP_LINK_HOST): OAuthCallback {
        val parsed = try {
            URI(uri)
        } catch (_: URISyntaxException) {
            return OAuthCallback.NotOurs
        }
        if (!"https".equals(parsed.scheme, ignoreCase = true)) return OAuthRedirect.parse(uri)
        val ours = host.equals(parsed.host, ignoreCase = true) &&
            parsed.port == -1 &&
            parsed.rawUserInfo == null &&
            parsed.path == APP_LINK_PATH
        if (!ours) return OAuthCallback.NotOurs
        val query = parsed.rawQuery?.let { "?$it" }.orEmpty()
        return OAuthRedirect.parse("${OAuthRedirect.DEFAULT_SCHEME}:${OAuthRedirect.DEFAULT_PATH}$query")
    }
}
