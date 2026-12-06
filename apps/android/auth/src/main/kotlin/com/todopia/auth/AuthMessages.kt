package com.todopia.auth

/**
 * One English sentence per failure, the web's wording (`messageFor` of web/src/lib/commands/messages.ts and
 * notice-messages.ts). The app may localise instead; these are the defaults.
 */
object AuthMessages {
    fun forError(error: AuthError): String = when (error) {
        AuthError.InvalidRequest -> "Something is wrong with that request. Check what you entered and try again."

        AuthError.InvalidEmail -> "That email address does not look right."

        AuthError.WeakPassword -> "Choose a password of 10 to 128 characters."

        AuthError.InvalidCode -> "That code is not right. Check the email and try again."

        AuthError.CodeExpired -> "This code has expired. Send a new one."

        AuthError.InvalidCredentials -> "Wrong email or password."

        AuthError.Unauthenticated -> "You are signed out. Sign in again."

        AuthError.ForbiddenOrigin -> "This request was blocked. Update the app and try again."

        AuthError.NotFound -> "This feature is not available."

        AuthError.AccountExists -> "An account with this email already exists. Sign in instead."

        AuthError.NoPassword -> "This account has no password. Use Forgot password to set one."

        AuthError.LastMethod ->
            "You cannot remove your only way to sign in. Add a password or link another provider first."

        is AuthError.RateLimited -> rateLimited(error.retryAfterSeconds)

        AuthError.MailFailed -> "We could not send the email. Try again in a moment."

        AuthError.Unavailable, is AuthError.Server -> "The server is unavailable. Try again in a moment."

        is AuthError.Unknown -> "Something went wrong. Try again in a moment."

        AuthError.Network -> "Cannot reach the server. Check your connection and try again."
    }

    fun forOAuth(kind: OAuthErrorKind): String = when (kind) {
        OAuthErrorKind.Cancelled -> "Sign-in was cancelled."

        OAuthErrorKind.Failed, OAuthErrorKind.Other ->
            "Signing in with that provider failed. Try again or use another method."

        OAuthErrorKind.EmailUnverified ->
            "That provider has no verified email for you. Verify it there, or use another method."

        OAuthErrorKind.IdentityTaken -> "That account is already linked to another user."
    }

    private fun rateLimited(seconds: Int?): String = if (seconds == null) {
        "Too many attempts. Try again in a moment."
    } else {
        "Too many attempts. Try again in $seconds ${if (seconds == 1) "second" else "seconds"}."
    }
}
