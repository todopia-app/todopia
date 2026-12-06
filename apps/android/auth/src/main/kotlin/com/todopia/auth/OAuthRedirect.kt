package com.todopia.auth

import java.net.URI
import java.net.URISyntaxException
import java.net.URLDecoder

/** What the OAuth redirect to the app carried. */
sealed interface OAuthCallback {
    /** A handoff code to trade, with the PKCE verifier, at [AuthApi.exchangeOAuth]. */
    data class Code(val code: String) : OAuthCallback {
        override fun toString(): String = "Code(<redacted>)"
    }

    /** The flow failed; [code] is the server's `error=` value (`oauth_cancelled`, ...), [kind] its known form. */
    data class Error(val kind: OAuthErrorKind, val code: String) : OAuthCallback

    /** A URI that is not the app's OAuth redirect: ignore it. */
    data object NotOurs : OAuthCallback
}

/** The `?error=` codes of the native OAuth redirect (server/internal/api/authapi/oauth.go; web `OAuthErrorCode`). */
enum class OAuthErrorKind { Cancelled, Failed, EmailUnverified, IdentityTaken, Other }

/**
 * Parses the redirect the server sends at the end of a native OAuth sign-in: `<TP_NATIVE_REDIRECT_URI>?code=<code>` or
 * `?error=<code>` (ADR 0044). The default is `com.todopia.app:/oauth`, the server's `TP_NATIVE_REDIRECT_URI`.
 */
object OAuthRedirect {
    const val DEFAULT_SCHEME = "com.todopia.app"
    const val DEFAULT_PATH = "/oauth"

    fun parse(uri: String, scheme: String = DEFAULT_SCHEME, path: String = DEFAULT_PATH): OAuthCallback {
        val parsed = try {
            URI(uri)
        } catch (_: URISyntaxException) {
            return OAuthCallback.NotOurs
        }
        // `scheme:/oauth` has no authority; `scheme://oauth` (an authority, an empty path) is not the redirect.
        if (!scheme.equals(parsed.scheme, ignoreCase = true) || parsed.authority != null || parsed.path != path) {
            return OAuthCallback.NotOurs
        }
        val params = queryOf(parsed.rawQuery)
        val error = params["error"]
        if (error != null) return OAuthCallback.Error(kindOf(error), error)
        val code = params["code"]
        if (code.isNullOrEmpty()) return OAuthCallback.Error(OAuthErrorKind.Other, "missing_code")
        return OAuthCallback.Code(code)
    }

    private fun kindOf(code: String): OAuthErrorKind = when (code) {
        "oauth_cancelled" -> OAuthErrorKind.Cancelled
        "oauth_failed" -> OAuthErrorKind.Failed
        "oauth_email_unverified" -> OAuthErrorKind.EmailUnverified
        "oauth_identity_taken" -> OAuthErrorKind.IdentityTaken
        else -> OAuthErrorKind.Other
    }

    /** The first value of each key of a raw query. */
    private fun queryOf(raw: String?): Map<String, String> {
        val out = LinkedHashMap<String, String>()
        for (pair in raw.orEmpty().split('&')) {
            if (pair.isEmpty()) continue
            val eq = pair.indexOf('=')
            val key = decode(if (eq < 0) pair else pair.substring(0, eq)) ?: continue
            val value = if (eq < 0) "" else decode(pair.substring(eq + 1)) ?: continue
            out.putIfAbsent(key, value)
        }
        return out
    }

    private fun decode(s: String): String? = try {
        URLDecoder.decode(s, Charsets.UTF_8)
    } catch (_: IllegalArgumentException) {
        null
    }
}
