package com.todopia.auth

import java.io.IOException
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withContext
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.SerializationException
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.put
import okhttp3.Call
import okhttp3.Callback
import okhttp3.CookieJar
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.Response

/**
 * The account API of the server (`/api/auth/...`, JSON; server/internal/api/authapi, ADR 0044) for a native client.
 * Mirrors web/src/lib/auth/client.ts: every call returns an [AuthResult] and never throws for an HTTP or a network
 * error (a cancelled coroutine still throws `CancellationException`).
 *
 * Every request carries `X-TP-Client: native` (the server then answers a token instead of a cookie and skips the
 * Origin check); authenticated calls carry `Authorization: Bearer <token>`. It never sends an `Origin` header and
 * never keeps a cookie: [client] is used with a cookie-less, non-redirecting copy of itself.
 */
class AuthApi(baseUrl: String, client: OkHttpClient) {
    private val base: String = baseUrl.trim().trimEnd('/')

    private val http: OkHttpClient = client.newBuilder()
        .cookieJar(CookieJar.NO_COOKIES)
        .followRedirects(false)
        .followSslRedirects(false)
        .build()

    init {
        "$base/".toHttpUrl() // fails fast on a malformed base URL
    }

    /** The sign-in providers the server has configured (`google`, `github`, `linkedin`), sorted. */
    suspend fun providers(): AuthResult<List<String>> =
        get("providers", token = null) { json.decodeFromString<ProvidersDto>(it).providers }

    suspend fun signIn(email: String, password: String): AuthResult<Session> =
        post("signin", body = obj("email" to email, "password" to password), parse = ::session)

    /** Sends a verification code to [email]; the account exists only after [verifySignUp]. */
    suspend fun signUp(email: String, password: String): AuthResult<Unit> =
        post("signup", body = obj("email" to email, "password" to password), parse = ::ignore)

    suspend fun verifySignUp(email: String, code: String): AuthResult<Session> =
        post("signup/verify", body = obj("email" to email, "code" to code), parse = ::session)

    /** Sends a reset code to [email] (always succeeds for a well-formed email). */
    suspend fun requestReset(email: String): AuthResult<Unit> =
        post("reset", body = obj("email" to email), parse = ::ignore)

    /** Sets a new password and signs in; the server ends every other session of the user. */
    suspend fun confirmReset(email: String, code: String, password: String): AuthResult<Session> =
        post("reset/confirm", body = obj("email" to email, "code" to code, "password" to password), parse = ::session)

    /** The account of [token]; [AuthError.Unauthenticated] when it is no longer a session. */
    suspend fun me(token: String): AuthResult<Me> = get("me", token) { me(json.decodeFromString<MeDto>(it)) }

    /** Ends the session of [token] on the server. [AuthError.Unauthenticated] means it was already gone. */
    suspend fun signOut(token: String): AuthResult<Unit> = post("signout", token = token, parse = ::ignore)

    /** Ends every session of the user, this one included. */
    suspend fun signOutEverywhere(token: String): AuthResult<Unit> =
        post("signout-all", token = token, parse = ::ignore)

    /** A wrong [current] password is [AuthError.InvalidCredentials], not [AuthError.Unauthenticated]. */
    suspend fun changePassword(token: String, current: String, new: String): AuthResult<Unit> =
        post("password", token = token, body = obj("current" to current, "password" to new), parse = ::ignore)

    /** Mails a confirmation code to the account's email. */
    suspend fun requestAccountDeletion(token: String): AuthResult<Unit> =
        post("delete", token = token, parse = ::ignore)

    /** Deletes the account for good. */
    suspend fun confirmAccountDeletion(token: String, code: String): AuthResult<Unit> =
        post("delete/confirm", token = token, body = obj("code" to code), parse = ::ignore)

    /**
     * The URL to open in a Custom Tab to sign in with [provider]; the server redirects to the provider and, at the end,
     * to the app's redirect URI (see [OAuthRedirect]). [challenge] is [PkcePair.challenge].
     */
    fun oauthStartUrl(provider: String, challenge: String): String = "$base/".toHttpUrl().newBuilder()
        .addPathSegments("api/auth/oauth")
        .addPathSegment(provider)
        .addPathSegment("start")
        .addQueryParameter("intent", "signin")
        .addQueryParameter("client", "native")
        .addQueryParameter("challenge", challenge)
        .build()
        .toString()

    /** Trades the redirect's handoff [code] and the PKCE [verifier] for a session. The code works once. */
    suspend fun exchangeOAuth(code: String, verifier: String): AuthResult<Session> =
        post("oauth/exchange", body = obj("code" to code, "verifier" to verifier), parse = ::session)

    private suspend fun <T> get(path: String, token: String?, parse: (String) -> T): AuthResult<T> {
        if (token != null && !isHeaderSafe(token)) return AuthResult.Failure(AuthError.Unauthenticated)
        return send(request(path, token).get(), authenticated = token != null, parse)
    }

    private suspend fun <T> post(
        path: String,
        token: String? = null,
        body: String? = null,
        parse: (String) -> T
    ): AuthResult<T> {
        if (token != null && !isHeaderSafe(token)) return AuthResult.Failure(AuthError.Unauthenticated)
        val requestBody: RequestBody = body?.toRequestBody(JSON_TYPE) ?: EMPTY_BODY
        return send(request(path, token).post(requestBody), authenticated = token != null, parse)
    }

    /** A token is base64url; anything else cannot be a session (and must not reach a header). */
    private fun isHeaderSafe(token: String): Boolean =
        token.isNotEmpty() && token.all { it in 'A'..'Z' || it in 'a'..'z' || it in '0'..'9' || it == '-' || it == '_' }

    private fun request(path: String, token: String?): Request.Builder {
        val builder = Request.Builder()
            .url("$base/api/auth/$path".toHttpUrl())
            .header("X-TP-Client", "native")
            .header("Accept", "application/json")
        if (token != null) builder.header("Authorization", "Bearer $token")
        return builder
    }

    private suspend fun <T> send(
        builder: Request.Builder,
        authenticated: Boolean,
        parse: (String) -> T
    ): AuthResult<T> {
        val raw = try {
            execute(builder.build())
        } catch (_: IOException) {
            return AuthResult.Failure(AuthError.Network)
        }
        if (raw.status !in 200..299) return AuthResult.Failure(errorOf(raw, authenticated))
        return try {
            AuthResult.Ok(parse(raw.body))
        } catch (_: SerializationException) {
            AuthResult.Failure(AuthError.Unavailable) // a 2xx the client cannot read is not a success
        } catch (_: IllegalArgumentException) {
            AuthResult.Failure(AuthError.Unavailable)
        }
    }

    private suspend fun execute(request: Request): Raw {
        val response = http.newCall(request).await()
        return withContext(Dispatchers.IO) {
            response.use { Raw(it.code, it.header("Retry-After"), it.body.string()) }
        }
    }

    private class Raw(val status: Int, val retryAfter: String?, val body: String)

    private fun session(body: String): Session {
        val dto = json.decodeFromString<MeDto>(body)
        val token = dto.token
        require(!token.isNullOrEmpty()) { "no token" }
        return Session(token, me(dto))
    }

    private fun me(dto: MeDto): Me {
        require(dto.user.id.isNotEmpty() && dto.workspaceId.isNotEmpty()) { "bad Me" }
        return Me(
            userId = dto.user.id,
            email = dto.user.email,
            hasPassword = dto.user.hasPassword,
            providers = dto.user.providers,
            workspaceId = dto.workspaceId,
            attachments = dto.attachments,
            storageQuota = dto.storageQuota
        )
    }

    @Suppress("UNUSED_PARAMETER")
    private fun ignore(body: String) = Unit

    private fun obj(vararg fields: Pair<String, String>): String = buildJsonObject {
        for ((key, value) in fields) put(key, value)
    }.toString()

    private fun errorOf(raw: Raw, authenticated: Boolean): AuthError {
        val code = errorCode(raw.body)
        val retryAfter = raw.retryAfter?.trim()?.takeIf {
            it.isNotEmpty() && it.all { c -> c in '0'..'9' }
        }?.toIntOrNull()
        // A 401 of an authenticated call is a lost session, except the wrong current password of `password`
        // (401 invalid_credentials).
        if (authenticated && raw.status == 401 && code != "invalid_credentials") return AuthError.Unauthenticated
        return when (code) {
            null -> if (raw.status == 429) AuthError.RateLimited(retryAfter) else AuthError.Server(raw.status)
            "invalid_request" -> AuthError.InvalidRequest
            "invalid_email" -> AuthError.InvalidEmail
            "weak_password" -> AuthError.WeakPassword
            "invalid_code" -> AuthError.InvalidCode
            "code_expired" -> AuthError.CodeExpired
            "invalid_credentials" -> AuthError.InvalidCredentials
            "unauthenticated" -> AuthError.Unauthenticated
            "forbidden_origin" -> AuthError.ForbiddenOrigin
            "not_found" -> AuthError.NotFound
            "account_exists" -> AuthError.AccountExists
            "no_password" -> AuthError.NoPassword
            "last_method" -> AuthError.LastMethod
            "rate_limited" -> AuthError.RateLimited(retryAfter)
            "mail_failed" -> AuthError.MailFailed
            "unavailable" -> AuthError.Unavailable
            else -> AuthError.Unknown(code)
        }
    }

    /** The `error` string of `{"error":"<code>"}`, or null when the body is anything else. */
    private fun errorCode(body: String): String? = try {
        ((json.parseToJsonElement(body) as? JsonObject)?.get("error") as? JsonPrimitive)?.takeIf {
            it.isString
        }?.contentOrNull
    } catch (_: SerializationException) {
        null
    }

    @Serializable
    private class UserDto(
        val id: String,
        val email: String = "",
        val hasPassword: Boolean = false,
        val providers: List<String> = emptyList()
    )

    @Serializable
    private class MeDto(
        val user: UserDto,
        val workspaceId: String,
        val attachments: Boolean = false,
        @SerialName("storage_quota") val storageQuota: Long = 0,
        val token: String? = null
    )

    @Serializable
    private class ProvidersDto(val providers: List<String>)

    private companion object {
        val json = Json { ignoreUnknownKeys = true }
        val JSON_TYPE = "application/json; charset=utf-8".toMediaType()
        val EMPTY_BODY: RequestBody = ByteArray(0).toRequestBody()
    }
}

/** Suspends until the call answers; cancelling the coroutine cancels the call. */
internal suspend fun Call.await(): Response = suspendCancellableCoroutine { continuation ->
    continuation.invokeOnCancellation { cancel() }
    enqueue(
        object : Callback {
            override fun onFailure(call: Call, e: IOException) {
                continuation.resumeWithException(e)
            }

            override fun onResponse(call: Call, response: Response) {
                continuation.resume(response) { _, value, _ -> value.close() }
            }
        }
    )
}
