package com.todopia.feature.account

import android.net.Uri
import java.io.IOException
import java.util.Collections
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.emptyFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import org.junit.After

/**
 * An [AccountController] over the fakes: the server as an interceptor, in-memory stores, a movable clock and a local
 * data wipe that is counted (and can fail). Everything is logged in [log] in the order it happened.
 */
abstract class AccountFixture {
    protected val log: MutableList<String> = Collections.synchronizedList(mutableListOf())
    protected val server = FakeServer(log)
    protected val sessions = MemorySessions(log)
    protected val stores = MemoryStores(log)
    protected val clock = MutableClock()
    protected val scope = CoroutineScope(SupervisorJob() + Dispatchers.Unconfined)
    protected var wipes = 0
    protected var wipeFails = false

    @After
    fun tearDownFixture() = scope.cancel()

    protected fun controller(redirects: Flow<Uri> = emptyFlow()) = AccountController(
        api = server.api(),
        sessions = sessions,
        scope = scope,
        wipeLocalData = {
            log += "wipe"
            wipes++
            if (wipeFails) throw IOException("disk")
        },
        stores = stores,
        redirects = redirects,
        clock = clock,
        io = Dispatchers.Unconfined,
        signOutTimeoutMs = 3_000
    )

    protected fun blocking(block: suspend () -> Unit) = runBlocking { withTimeout(10_000) { block() } }

    protected suspend inline fun <reified S : AccountState> AccountController.await(): S = state.first { it is S } as S

    protected suspend fun waitUntil(condition: () -> Boolean) {
        while (!condition()) delay(10)
    }
}
