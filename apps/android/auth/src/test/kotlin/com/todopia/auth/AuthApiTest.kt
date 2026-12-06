package com.todopia.auth

import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertIs
import kotlin.test.assertNull
import kotlin.test.assertTrue
import kotlinx.coroutines.runBlocking
import mockwebserver3.MockResponse
import mockwebserver3.MockWebServer
import mockwebserver3.RecordedRequest
import okhttp3.Cookie
import okhttp3.CookieJar
import okhttp3.HttpUrl
import okhttp3.OkHttpClient
import org.junit.After
import org.junit.Before
import org.junit.Test

class AuthApiTest {
    private val server = MockWebServer()
    private lateinit var api: AuthApi

    private val token = "t".repeat(43)

    @Before
    fun setUp() {
        server.start()
        api = AuthApi(server.url("/").toString(), OkHttpClient())
    }

    @After
    fun tearDown() {
        server.close()
    }

    private fun reply(status: Int, body: String = "", vararg headers: Pair<String, String>) {
        val builder = MockResponse.Builder().code(status).body(body)
        for ((name, value) in headers) builder.addHeader(name, value)
        server.enqueue(builder.build())
    }

    private fun next(): RecordedRequest = server.takeRequest()

    private fun RecordedRequest.bodyText(): String = body?.utf8().orEmpty()

    /** Every request: the native header, never an Origin, never a Cookie. */
    private fun RecordedRequest.assertNative(bearer: String?) {
        assertEquals("native", headers["X-TP-Client"])
        assertNull(headers["Origin"], "Origin")
        assertNull(headers["Cookie"], "Cookie")
        assertEquals(bearer?.let { "Bearer $it" }, headers["Authorization"])
    }

    private fun meJson(extra: String = ""): String =
        """{"user":{"id":"u-1","email":"a@b.co","hasPassword":true,"providers":["google"]},""" +
            """"workspaceId":"w-1","attachments":true,"storage_quota":1073741824$extra}"""

    private val expectedMe = Me("u-1", "a@b.co", true, listOf("google"), "w-1", true, 1_073_741_824L)

    private fun <T> AuthResult<T>.ok(): T {
        assertIs<AuthResult.Ok<T>>(this, "expected Ok, got $this")
        return value
    }

    private fun AuthResult<*>.failure(): AuthError {
        assertIs<AuthResult.Failure>(this, "expected Failure, got $this")
        return error
    }

    // Endpoints.

    @Test
    fun providers() = runBlocking {
        reply(200, """{"providers":["github","google"]}""")
        assertEquals(listOf("github", "google"), api.providers().ok())
        val r = next()
        assertEquals("GET", r.method)
        assertEquals("/api/auth/providers", r.url.encodedPath)
        r.assertNative(null)
    }

    @Test
    fun signInReturnsTheSession() = runBlocking {
        reply(200, meJson(""","token":"$token""""))
        val session = api.signIn("a@b.co", "secret-password").ok()
        assertEquals(Session(token, expectedMe), session)
        val r = next()
        assertEquals("POST", r.method)
        assertEquals("/api/auth/signin", r.url.encodedPath)
        assertEquals("""{"email":"a@b.co","password":"secret-password"}""", r.bodyText())
        assertTrue(r.headers["Content-Type"]!!.startsWith("application/json"))
        r.assertNative(null)
    }

    @Test
    fun signUpAndVerify() = runBlocking {
        reply(202, "{}")
        assertEquals(Unit, api.signUp("a@b.co", "secret-password").ok())
        next().let {
            assertEquals("/api/auth/signup", it.url.encodedPath)
            assertEquals("""{"email":"a@b.co","password":"secret-password"}""", it.bodyText())
            it.assertNative(null)
        }

        reply(200, meJson(""","token":"$token""""))
        assertEquals(Session(token, expectedMe), api.verifySignUp("a@b.co", "123456").ok())
        next().let {
            assertEquals("POST", it.method)
            assertEquals("/api/auth/signup/verify", it.url.encodedPath)
            assertEquals("""{"email":"a@b.co","code":"123456"}""", it.bodyText())
            it.assertNative(null)
        }
    }

    @Test
    fun resetRequestAndConfirm() = runBlocking {
        reply(202, "{}")
        assertEquals(Unit, api.requestReset("a@b.co").ok())
        next().let {
            assertEquals("/api/auth/reset", it.url.encodedPath)
            assertEquals("""{"email":"a@b.co"}""", it.bodyText())
            it.assertNative(null)
        }

        reply(200, meJson(""","token":"$token""""))
        assertEquals(Session(token, expectedMe), api.confirmReset("a@b.co", "123456", "new-password-1").ok())
        next().let {
            assertEquals("/api/auth/reset/confirm", it.url.encodedPath)
            assertEquals("""{"email":"a@b.co","code":"123456","password":"new-password-1"}""", it.bodyText())
            it.assertNative(null)
        }
    }

    @Test
    fun meIgnoresUnknownFieldsAndSendsTheBearer() = runBlocking {
        reply(200, meJson(""","future":{"x":1}"""))
        assertEquals(expectedMe, api.me(token).ok())
        val r = next()
        assertEquals("GET", r.method)
        assertEquals("/api/auth/me", r.url.encodedPath)
        r.assertNative(token)
    }

    @Test
    fun meWithoutTheOptionalFieldsDefaultsThem() = runBlocking {
        reply(200, """{"user":{"id":"u-1","email":"a@b.co","hasPassword":false,"providers":[]},"workspaceId":"w-1"}""")
        assertEquals(Me("u-1", "a@b.co", false, emptyList(), "w-1", false, 0), api.me(token).ok())
    }

    @Test
    fun signOutAndSignOutEverywhere() = runBlocking {
        reply(204)
        assertEquals(Unit, api.signOut(token).ok())
        next().let {
            assertEquals("POST", it.method)
            assertEquals("/api/auth/signout", it.url.encodedPath)
            assertEquals("", it.bodyText())
            it.assertNative(token)
        }

        reply(204)
        assertEquals(Unit, api.signOutEverywhere(token).ok())
        next().let {
            assertEquals("POST", it.method)
            assertEquals("/api/auth/signout-all", it.url.encodedPath)
            it.assertNative(token)
        }
    }

    @Test
    fun changePassword() = runBlocking {
        reply(204)
        assertEquals(Unit, api.changePassword(token, "old-password-1", "new-password-1").ok())
        val r = next()
        assertEquals("/api/auth/password", r.url.encodedPath)
        assertEquals("""{"current":"old-password-1","password":"new-password-1"}""", r.bodyText())
        r.assertNative(token)
    }

    @Test
    fun aWrongCurrentPasswordIsNotALostSession() = runBlocking {
        reply(401, """{"error":"invalid_credentials"}""")
        assertEquals(AuthError.InvalidCredentials, api.changePassword(token, "x", "new-password-1").failure())
    }

    @Test
    fun accountDeletion() = runBlocking {
        reply(202, "{}")
        assertEquals(Unit, api.requestAccountDeletion(token).ok())
        next().let {
            assertEquals("POST", it.method)
            assertEquals("/api/auth/delete", it.url.encodedPath)
            it.assertNative(token)
        }

        reply(204)
        assertEquals(Unit, api.confirmAccountDeletion(token, "123456").ok())
        next().let {
            assertEquals("/api/auth/delete/confirm", it.url.encodedPath)
            assertEquals("""{"code":"123456"}""", it.bodyText())
            it.assertNative(token)
        }
    }

    @Test
    fun oauthStartUrl() {
        val challenge = "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM"
        assertEquals(
            "https://todopia.app/api/auth/oauth/google/start?intent=signin&client=native&challenge=$challenge",
            AuthApi("https://todopia.app/", OkHttpClient()).oauthStartUrl("google", challenge)
        )
    }

    @Test
    fun exchangeOAuth() = runBlocking {
        reply(200, meJson(""","token":"$token""""))
        val verifier = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk"
        assertEquals(Session(token, expectedMe), api.exchangeOAuth("the-code", verifier).ok())
        val r = next()
        assertEquals("POST", r.method)
        assertEquals("/api/auth/oauth/exchange", r.url.encodedPath)
        assertEquals("""{"code":"the-code","verifier":"$verifier"}""", r.bodyText())
        r.assertNative(null)
    }

    @Test
    fun exchangeErrors() = runBlocking {
        reply(400, """{"error":"invalid_code"}""")
        assertEquals(AuthError.InvalidCode, api.exchangeOAuth("c", "v").failure())
        reply(400, """{"error":"code_expired"}""")
        assertEquals(AuthError.CodeExpired, api.exchangeOAuth("c", "v").failure())
    }

    @Test
    fun aBaseUrlWithAPathPrefixAndATrailingSlash() = runBlocking {
        reply(200, meJson())
        val prefixed = AuthApi(server.url("/dp/").toString(), OkHttpClient())
        prefixed.me(token).ok()
        assertEquals("/dp/api/auth/me", next().url.encodedPath)
    }

    // Errors.

    @Test
    fun everyServerCodeMapsToItsError() = runBlocking {
        val table = listOf(
            Triple(400, "invalid_request", AuthError.InvalidRequest),
            Triple(400, "invalid_email", AuthError.InvalidEmail),
            Triple(400, "weak_password", AuthError.WeakPassword),
            Triple(400, "invalid_code", AuthError.InvalidCode),
            Triple(400, "code_expired", AuthError.CodeExpired),
            Triple(401, "invalid_credentials", AuthError.InvalidCredentials),
            Triple(401, "unauthenticated", AuthError.Unauthenticated),
            Triple(403, "forbidden_origin", AuthError.ForbiddenOrigin),
            Triple(404, "not_found", AuthError.NotFound),
            Triple(409, "account_exists", AuthError.AccountExists),
            Triple(409, "no_password", AuthError.NoPassword),
            Triple(409, "last_method", AuthError.LastMethod),
            Triple(503, "mail_failed", AuthError.MailFailed),
            Triple(503, "unavailable", AuthError.Unavailable)
        )
        for ((status, code, expected) in table) {
            reply(status, """{"error":"$code"}""")
            assertEquals(expected, api.signIn("a@b.co", "secret-password").failure(), code)
        }
    }

    @Test
    fun anUnknownCodeIsKept() = runBlocking {
        reply(405, """{"error":"method_not_allowed"}""")
        assertEquals(AuthError.Unknown("method_not_allowed"), api.providers().failure())
    }

    @Test
    fun rateLimitedKeepsRetryAfter() = runBlocking {
        reply(429, """{"error":"rate_limited"}""", "Retry-After" to "42")
        assertEquals(AuthError.RateLimited(42), api.signIn("a@b.co", "secret-password").failure())
        reply(429, """{"error":"rate_limited"}""")
        assertEquals(AuthError.RateLimited(null), api.signIn("a@b.co", "secret-password").failure())
        reply(429, """{"error":"rate_limited"}""", "Retry-After" to "Wed, 21 Oct 2026 07:28:00 GMT")
        assertEquals(AuthError.RateLimited(null), api.signIn("a@b.co", "secret-password").failure())
        reply(429, "slow down", "Retry-After" to "7")
        assertEquals(AuthError.RateLimited(7), api.signIn("a@b.co", "secret-password").failure())
    }

    @Test
    fun a401OfAnAuthenticatedCallIsUnauthenticated() = runBlocking {
        reply(401, """{"error":"unauthenticated"}""")
        assertEquals(AuthError.Unauthenticated, api.me(token).failure())
        reply(401, "<html>nope</html>")
        assertEquals(AuthError.Unauthenticated, api.signOut(token).failure())
        reply(401, """{"error":"something_new"}""")
        assertEquals(AuthError.Unauthenticated, api.signOutEverywhere(token).failure())
    }

    @Test
    fun aMalformedTokenIsUnauthenticatedWithoutARequest() = runBlocking {
        assertEquals(AuthError.Unauthenticated, api.me("bad token\nX-Evil: 1").failure())
        assertEquals(AuthError.Unauthenticated, api.signOut("").failure())
        assertEquals(0, server.requestCount)
    }

    @Test
    fun aServerErrorPageIsRetryable() = runBlocking {
        reply(502, "<html>Bad Gateway</html>")
        val error = api.signIn("a@b.co", "secret-password").failure()
        assertEquals(AuthError.Server(502), error)
        assertTrue(error.isRetryable)
    }

    @Test
    fun retryability() {
        assertTrue(AuthError.Network.isRetryable)
        assertTrue(AuthError.Unavailable.isRetryable)
        assertTrue(AuthError.MailFailed.isRetryable)
        assertTrue(AuthError.RateLimited(1).isRetryable)
        assertTrue(AuthError.Server(503).isRetryable)
        assertFalse(AuthError.Server(302).isRetryable)
        assertFalse(AuthError.InvalidCredentials.isRetryable)
        assertFalse(AuthError.Unauthenticated.isRetryable)
    }

    @Test
    fun aSuccessTheClientCannotReadIsUnavailable() = runBlocking {
        reply(200, "not json")
        assertEquals(AuthError.Unavailable, api.me(token).failure())
        reply(200, meJson()) // a sign-in answer without a token
        assertEquals(AuthError.Unavailable, api.signIn("a@b.co", "secret-password").failure())
        reply(200, """{"user":{"id":"","email":"a@b.co"},"workspaceId":"w-1","token":"$token"}""")
        assertEquals(AuthError.Unavailable, api.signIn("a@b.co", "secret-password").failure())
    }

    @Test
    fun aDroppedConnectionIsNetwork() = runBlocking {
        val dead = AuthApi(server.url("/").toString(), OkHttpClient())
        server.close()
        assertEquals(AuthError.Network, dead.providers().failure())
        assertEquals(AuthError.Network, dead.me(token).failure())
    }

    // Transport rules.

    @Test
    fun noCookieIsKeptEvenWithACookieJarOnTheClient() = runBlocking {
        val jar = object : CookieJar {
            val saved = mutableListOf<Cookie>()

            override fun saveFromResponse(url: HttpUrl, cookies: List<Cookie>) {
                saved += cookies
            }

            override fun loadForRequest(url: HttpUrl): List<Cookie> = saved
        }
        val jarred = AuthApi(server.url("/").toString(), OkHttpClient.Builder().cookieJar(jar).build())
        reply(200, """{"providers":[]}""", "Set-Cookie" to "tp_session=abc; Path=/")
        jarred.providers().ok()
        reply(200, """{"providers":[]}""")
        jarred.providers().ok()
        next()
        next().assertNative(null)
        assertTrue(jar.saved.isEmpty())
    }

    @Test
    fun redirectsAreNotFollowed() = runBlocking {
        reply(302, "", "Location" to "/elsewhere")
        assertEquals(AuthError.Server(302), api.me(token).failure())
        assertEquals(1, server.requestCount)
    }
}
