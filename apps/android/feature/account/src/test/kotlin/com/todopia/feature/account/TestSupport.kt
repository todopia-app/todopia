package com.todopia.feature.account

import com.todopia.auth.AuthApi
import com.todopia.auth.SessionStore
import com.todopia.auth.StoredAccount
import java.io.IOException
import java.time.Clock
import java.time.Instant
import java.time.ZoneOffset
import java.util.Collections
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import okhttp3.Interceptor
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Protocol
import okhttp3.Response
import okhttp3.ResponseBody.Companion.toResponseBody
import okio.Buffer

const val TOKEN_A = "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA"
const val TOKEN_B = "BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB"

/** What the fake server saw. */
class Seen(val method: String, val path: String, val query: String?, val authorization: String?, val body: String)

/** The server's answer to one route; [hold] makes the request wait (on its own thread) until released. */
class Route(val code: Int, val body: String = "{}", val hold: CountDownLatch? = null, val fail: Boolean = false)

/**
 * A stand-in for the server as an OkHttp interceptor: no sockets, so the controller and the screens run against the
 * real [AuthApi] with canned answers. Every call is recorded in [seen] and, with its path, in the shared [log].
 */
class FakeServer(private val log: MutableList<String> = Collections.synchronizedList(mutableListOf())) : Interceptor {
    val seen = CopyOnWriteArrayList<Seen>()
    private val routes = HashMap<String, Route>()

    /** `route("POST", "signin", ...)`; an unknown route answers 404 `not_found`. */
    fun route(method: String, path: String, code: Int, body: String = "{}", hold: CountDownLatch? = null) {
        synchronized(routes) { routes["$method $path"] = Route(code, body, hold) }
    }

    fun unreachable(method: String, path: String) {
        synchronized(routes) { routes["$method $path"] = Route(0, fail = true) }
    }

    fun count(path: String) = seen.count { it.path == path }

    fun last(path: String) = seen.last { it.path == path }

    override fun intercept(chain: Interceptor.Chain): Response {
        val request = chain.request()
        val path = request.url.encodedPath.removePrefix("/api/auth/")
        val buffer = Buffer().also { request.body?.writeTo(it) }
        seen += Seen(request.method, path, request.url.query, request.header("Authorization"), buffer.readUtf8())
        log += "server:$path"
        val route =
            synchronized(routes) { routes["${request.method} $path"] } ?: Route(404, """{"error":"not_found"}""")
        route.hold?.await(10, TimeUnit.SECONDS)
        if (route.fail) throw IOException("unreachable")
        return Response.Builder()
            .request(request)
            .protocol(Protocol.HTTP_1_1)
            .code(route.code)
            .message("fake")
            .body(route.body.toResponseBody("application/json".toMediaType()))
            .build()
    }

    fun api(): AuthApi = AuthApi("http://dope.test", OkHttpClient.Builder().addInterceptor(this).build())
}

fun meJson(
    userId: String = "u1",
    email: String = "a@b.co",
    workspace: String = "w1",
    token: String? = TOKEN_A
): String =
    """{"user":{"id":"$userId","email":"$email","hasPassword":true,"providers":[]},"workspaceId":"$workspace",""" +
        """"attachments":false,"storage_quota":1000${token?.let { ""","token":"$it"""" }.orEmpty()}}"""

class MemorySessions(private val log: MutableList<String>, var account: StoredAccount? = null) : SessionStore {
    override fun load(): StoredAccount? = account

    override fun save(account: StoredAccount) {
        log += "save:${account.userId}"
        this.account = account
    }

    override fun clear() {
        log += "clear"
        account = null
    }
}

class MemoryStores(private val log: MutableList<String>) : AccountStores {
    val pendingSignOuts = CopyOnWriteArrayList<PendingSignOut>()

    @Volatile
    var pendingOAuth: PendingOAuth? = null

    @Volatile
    var ownerId: String? = null

    override val signOut = object : PendingSignOutStore {
        override fun all(): List<PendingSignOut> = pendingSignOuts.toList()

        override fun add(pending: PendingSignOut) {
            log += "pending"
            pendingSignOuts += pending
        }

        override fun remove(pending: PendingSignOut) {
            pendingSignOuts -= pending
        }
    }
    override val oauth = object : PendingOAuthStore {
        override fun save(pending: PendingOAuth) {
            pendingOAuth = pending
        }

        override fun take(): PendingOAuth? = pendingOAuth.also { pendingOAuth = null }

        override fun clear() {
            pendingOAuth = null
        }
    }
    override val owner = object : DataOwnerStore {
        override fun get(): String? = ownerId

        override fun set(userId: String) {
            ownerId = userId
        }

        override fun clear() {
            ownerId = null
        }
    }
}

class MutableClock(var now: Instant = Instant.parse("2026-11-22T10:00:00Z")) : Clock() {
    override fun getZone() = ZoneOffset.UTC

    override fun withZone(zone: java.time.ZoneId?): Clock = this

    override fun instant(): Instant = now
}

val storedAccount = StoredAccount(TOKEN_A, "u1", "w1", "a@b.co")

/** A window tall enough for a whole screen: a test clicks what is on it without scrolling. */
const val TALL_WINDOW = "w400dp-h1400dp"
