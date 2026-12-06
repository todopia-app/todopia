package com.todopia.auth

/**
 * The outcome of an auth call: the value or a typed failure. Mirrors `Result<T>` of web/src/lib/auth/client.ts.
 * [AuthApi] never throws for an HTTP or a network error; it returns [Failure].
 */
sealed interface AuthResult<out T> {
    data class Ok<out T>(val value: T) : AuthResult<T>

    data class Failure(val error: AuthError) : AuthResult<Nothing>
}

fun <T> AuthResult<T>.getOrNull(): T? = (this as? AuthResult.Ok)?.value

fun <T> AuthResult<T>.errorOrNull(): AuthError? = (this as? AuthResult.Failure)?.error

inline fun <T, R> AuthResult<T>.map(transform: (T) -> R): AuthResult<R> = when (this) {
    is AuthResult.Ok -> AuthResult.Ok(transform(value))
    is AuthResult.Failure -> this
}
