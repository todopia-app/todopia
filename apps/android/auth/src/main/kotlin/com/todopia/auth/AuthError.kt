package com.todopia.auth

/**
 * Why an auth call failed: the server's error codes (`{"error":"<code>"}`, server/internal/api/authapi) as a closed
 * set, plus [Network] (the request did not complete) and [Server] (an answer that is not the API's JSON, e.g. a
 * proxy's error page). Mirrors `AuthErrorCode` of web/src/lib/auth/client.ts.
 */
sealed interface AuthError {
    data object InvalidRequest : AuthError

    data object InvalidEmail : AuthError

    data object WeakPassword : AuthError

    data object InvalidCode : AuthError

    data object CodeExpired : AuthError

    data object InvalidCredentials : AuthError

    /** The token is not (or no longer) a session: the account is signed out on the server. */
    data object Unauthenticated : AuthError

    data object ForbiddenOrigin : AuthError

    data object NotFound : AuthError

    data object AccountExists : AuthError

    data object NoPassword : AuthError

    data object LastMethod : AuthError

    /** `retryAfterSeconds` is the whole-seconds `Retry-After` header, when the server sent one. */
    data class RateLimited(val retryAfterSeconds: Int?) : AuthError

    data object MailFailed : AuthError

    data object Unavailable : AuthError

    /** A code this client does not know (the server may be newer). */
    data class Unknown(val code: String) : AuthError

    /** The request did not complete (no route, timeout, a dropped connection). */
    data object Network : AuthError

    /** An answer that is not the API's JSON error (a proxy's page, a redirect); [status] is its HTTP status. */
    data class Server(val status: Int) : AuthError
}

/** True when trying the same request again later can succeed (a transient failure, not a refusal of the input). */
val AuthError.isRetryable: Boolean
    get() = when (this) {
        AuthError.Network, AuthError.Unavailable, AuthError.MailFailed, is AuthError.RateLimited -> true
        is AuthError.Server -> status >= 500
        else -> false
    }
