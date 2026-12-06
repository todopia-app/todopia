package com.todopia.feature.account

import android.net.Uri
import android.util.Log
import androidx.core.net.toUri
import com.todopia.auth.AuthApi
import com.todopia.auth.AuthError
import com.todopia.auth.AuthInput
import com.todopia.auth.AuthMessages
import com.todopia.auth.AuthResult
import com.todopia.auth.Me
import com.todopia.auth.OAuthCallback
import com.todopia.auth.OAuthErrorKind
import com.todopia.auth.Pkce
import com.todopia.auth.Session
import com.todopia.auth.SessionStore
import com.todopia.auth.StoredAccount
import com.todopia.auth.getOrNull
import com.todopia.auth.isRetryable
import java.time.Clock
import kotlin.coroutines.cancellation.CancellationException
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.async
import kotlinx.coroutines.channels.BufferOverflow
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.receiveAsFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull

/**
 * Who is signed in, and every way of changing that (port of web/src/lib/model/account.svelte.ts, ADR 0003 and 0038).
 *
 * [state] is a main-thread state flow: [start] reads the stored account and shows it at once, with no network; `me()`
 * confirms it in the background. The operations are `suspend` and return the server's [AuthResult] for the form to show
 * (an [AuthMessages] sentence); the ones that change who is signed in run in [scope], so a screen that leaves the
 * composition mid-call cannot lose a session the server already issued.
 *
 * - Sign-out is local-first (ADR 0003): the unconfirmed call is recorded (with the token), the local data is wiped, the
 *   stored session cleared and [AccountState.SignedOut] shown, and only then does the server hear of it. A call that never
 *   landed is repeated at the next [start]. No cookie is shared on Android, so a repeated call cannot end a newer session
 *   and the sign-in never waits for it.
 * - A lost session ([onSessionLost]) keeps the local data; signing in as a different user wipes it first.
 * - OAuth: [startOAuth] keeps the PKCE verifier for 10 minutes; the redirect ([completeOAuth], fed by [redirects]) is
 *   accepted only while a verifier is held, and only once.
 *
 * @param wipeLocalData deletes the device's local data (the database and the attachments' store); the app provides it.
 */
class AccountController(
    private val api: AuthApi,
    private val sessions: SessionStore,
    private val scope: CoroutineScope,
    private val wipeLocalData: suspend () -> Unit,
    private val stores: AccountStores,
    private val redirects: Flow<Uri> = OAuthRedirects.redirects,
    private val clock: Clock = Clock.systemUTC(),
    private val io: CoroutineDispatcher = Dispatchers.IO,
    private val signOutTimeoutMs: Long = SIGN_OUT_TIMEOUT_MS
) {
    private val mutableState = MutableStateFlow<AccountState>(AccountState.Loading)

    val state: StateFlow<AccountState> = mutableState.asStateFlow()

    private val mutableEvents = Channel<AccountEvent>(capacity = 8, onBufferOverflow = BufferOverflow.DROP_OLDEST)

    /** One-off notices (a failed OAuth redirect) for the sign-in screen; each is delivered once. */
    val events: Flow<AccountEvent> = mutableEvents.receiveAsFlow()

    /** Serializes the changes of who is signed in. */
    private val transitions = Mutex()

    private var started = false

    @Volatile
    private var deleting = false

    @Volatile
    private var lostWhileDeleting = false

    @Volatile
    private var serverSignOuts: Job? = null

    /**
     * Reads the stored account: with one, [AccountState.SignedIn] at once and no network (the `me()` refresh is
     * deferred); without, [AccountState.SignedOut]. Sign-outs that never reached the server are repeated, and OAuth
     * redirects start being handled. Call once, from the main thread.
     */
    fun start() {
        if (started) return
        started = true
        scope.launch { redirects.collect { completeOAuth(it) } }
        scope.launch { boot() }
    }

    private suspend fun boot() {
        val stored = onIo { sessions.load() }
        val pending = onIo { stores.signOut.all() }
        if (stored != null && pending.any { it.token == stored.token }) {
            // The process died in the middle of a sign-out's local part: finish it before showing anything.
            transitions.withLock {
                leaveLocally()
                mutableState.value = AccountState.SignedOut
            }
        } else if (stored == null) {
            mutableState.value = AccountState.SignedOut
        } else {
            transitions.withLock {
                ensureOwner(stored)
                mutableState.value = AccountState.SignedIn(stored)
            }
            scope.launch { refresh(stored.token) }
        }
        retryPendingSignOuts()
    }

    /** The sign-in providers the server has configured; none when it cannot be reached (email sign-in still works). */
    suspend fun providers(): List<String> = api.providers().getOrNull().orEmpty()

    suspend fun signIn(email: String, password: String): AuthResult<Unit> = inScope {
        establishFrom(api.signIn(AuthInput.normalizeEmail(email), password))
    }

    /** Mails a code; the account exists once [verifySignUp] confirms it. */
    suspend fun signUp(email: String, password: String): AuthResult<Unit> =
        api.signUp(AuthInput.normalizeEmail(email), password)

    suspend fun verifySignUp(email: String, code: String): AuthResult<Unit> = inScope {
        establishFrom(api.verifySignUp(AuthInput.normalizeEmail(email), AuthInput.normalizeCode(code)))
    }

    suspend fun requestReset(email: String): AuthResult<Unit> = api.requestReset(AuthInput.normalizeEmail(email))

    /** Sets the new password and signs in (the server ends every other session of the user). */
    suspend fun confirmReset(email: String, code: String, password: String): AuthResult<Unit> = inScope {
        establishFrom(api.confirmReset(AuthInput.normalizeEmail(email), AuthInput.normalizeCode(code), password))
    }

    /**
     * Begins an OAuth sign-in: keeps a fresh PKCE verifier and returns the URL to open in a Custom Tab. A second call
     * replaces the first flow.
     */
    fun startOAuth(provider: String): Uri {
        val pkce = Pkce.generate()
        stores.oauth.save(PendingOAuth(pkce.verifier, clock.millis()))
        return api.oauthStartUrl(provider, pkce.challenge).toUri()
    }

    /**
     * Handles the redirect that ends an OAuth sign-in. A URI that is not the redirect, or one that arrives with no flow
     * in progress, is ignored; an expired flow, an `?error=` and a failed exchange become an [AccountEvent.Notice].
     */
    suspend fun completeOAuth(redirect: Uri): Unit = inScope {
        val callback = NativeRedirect.parse(redirect.toString())
        if (callback is OAuthCallback.NotOurs) return@inScope
        val pending = onIo { stores.oauth.take() } ?: return@inScope
        if (clock.millis() - pending.startedAtMillis > OAUTH_TTL_MS) {
            notice(AuthMessages.forOAuth(OAuthErrorKind.Failed))
            return@inScope
        }
        when (callback) {
            is OAuthCallback.Error -> notice(AuthMessages.forOAuth(callback.kind))

            is OAuthCallback.Code -> {
                val result = establishFrom(api.exchangeOAuth(callback.code, pending.verifier))
                if (result is AuthResult.Failure) notice(AuthMessages.forError(result.error))
            }

            OAuthCallback.NotOurs -> Unit
        }
    }

    /** Signs out of this device (local-first, see the class comment). Returns once the local part is done. */
    suspend fun signOut(): Unit = leave(SignOutKind.This)

    /** Signs out of every device, then as [signOut]. */
    suspend fun signOutEverywhere(): Unit = leave(SignOutKind.All)

    /** Mails the account deletion's confirmation code to the account's email. */
    suspend fun requestDeletion(): AuthResult<Unit> {
        val token = currentToken() ?: return AuthResult.Failure(AuthError.Unauthenticated)
        return api.requestAccountDeletion(token).also { if (it.isUnauthenticated()) onSessionLost() }
    }

    /**
     * Deletes the account with the mailed [code]; on success the local data is wiped and the state is
     * [AccountState.SignedOut] (no sign-out call: the session is gone with the account). A session loss reported by the
     * sync engine meanwhile (the server closes this session's socket as the delete commits) is held back and applied only
     * if the deletion failed.
     */
    suspend fun confirmDeletion(code: String): AuthResult<Unit> = inScope {
        val token = currentToken() ?: return@inScope AuthResult.Failure(AuthError.Unauthenticated)
        deleting = true
        lostWhileDeleting = false
        var result: AuthResult<Unit> = AuthResult.Failure(AuthError.Network)
        try {
            result = api.confirmAccountDeletion(token, AuthInput.normalizeCode(code))
            if (result is AuthResult.Ok) {
                transitions.withLock {
                    leaveLocally()
                    mutableState.value = AccountState.SignedOut
                }
            }
            result
        } finally {
            val lost = lostWhileDeleting
            deleting = false
            lostWhileDeleting = false
            if (result !is AuthResult.Ok && (lost || result.isUnauthenticated())) onSessionLost()
        }
    }

    /**
     * The sync engine (or any call) found the token rejected: the local data stays, the state becomes
     * [AccountState.SessionLost] and the stored session is cleared. Call it from the main thread.
     */
    fun onSessionLost() {
        if (deleting) {
            lostWhileDeleting = true
            return
        }
        scope.launch {
            transitions.withLock {
                val account = (mutableState.value as? AccountState.SignedIn)?.account ?: return@withLock
                mutableState.value = AccountState.SessionLost(account)
                onIo { sessions.clear() }
            }
        }
    }

    // --- sign-in ---

    private suspend fun establishFrom(result: AuthResult<Session>): AuthResult<Unit> = when (result) {
        is AuthResult.Ok -> {
            establish(result.value.toStoredAccount(), requireCurrent = null)
            AuthResult.Ok(Unit)
        }

        is AuthResult.Failure -> result
    }

    /**
     * Makes [account] the signed-in one: another user's local data is wiped first (the owner record, or the lost
     * session's user), then the session is stored and shown. [requireCurrent] (a refresh) applies only while that token
     * is still the signed-in one.
     */
    private suspend fun establish(account: StoredAccount, requireCurrent: String?) {
        transitions.withLock {
            val current = (mutableState.value as? AccountState.SignedIn)?.account
            if (requireCurrent != null && current?.token != requireCurrent) return
            if (current == account) return
            val previous =
                onIo { stores.owner.get() } ?: (mutableState.value as? AccountState.SessionLost)?.account?.userId
            var owner = account.userId
            if (previous != null && previous != account.userId && !wipe()) owner = UNKNOWN_OWNER
            onIo {
                sessions.save(account)
                stores.owner.set(owner)
            }
            mutableState.value = AccountState.SignedIn(account)
        }
    }

    /** The first start after an update, or leftover data of someone else: settle whose data the device holds. */
    private suspend fun ensureOwner(account: StoredAccount) {
        val owner = onIo { stores.owner.get() }
        when {
            owner == account.userId -> Unit

            owner == null -> onIo { stores.owner.set(account.userId) }

            else -> {
                val wiped = wipe()
                onIo { stores.owner.set(if (wiped) account.userId else UNKNOWN_OWNER) }
            }
        }
    }

    private suspend fun refresh(token: String) {
        when (val result = api.me(token)) {
            is AuthResult.Ok -> {
                val me: Me = result.value
                establish(Session(token, me).toStoredAccount(), requireCurrent = token)
            }

            is AuthResult.Failure ->
                if (result.error == AuthError.Unauthenticated && currentToken() == token) onSessionLost()
        }
    }

    // --- sign-out ---

    private suspend fun leave(kind: SignOutKind): Unit = inScope {
        val pending = transitions.withLock {
            val live = mutableState.value as? AccountState.SignedIn
            val account = live?.account ?: (mutableState.value as? AccountState.SessionLost)?.account
            if (account == null) return@withLock null
            // A lost session has nothing to end on the server.
            val pending = live?.let { PendingSignOut(kind, it.account.token) }
            // Recorded before anything is deleted: if the process dies now, the next start finishes the job.
            if (pending != null) onIo { stores.signOut.add(pending) }
            leaveLocally()
            mutableState.value = AccountState.SignedOut
            pending
        }
        if (pending != null) serverSignOuts = scope.launch { sendSignOut(pending) }
    }

    /** The local part of every sign-out and of a deletion: wipe the data, then forget the session and the owner. */
    private suspend fun leaveLocally() {
        val wiped = wipe()
        onIo {
            sessions.clear()
            stores.oauth.clear()
            if (wiped) stores.owner.clear() else stores.owner.set(UNKNOWN_OWNER)
        }
    }

    private suspend fun retryPendingSignOuts() {
        for (pending in onIo { stores.signOut.all() }) sendSignOut(pending)
    }

    /** Calls the server (at most [signOutTimeoutMs]); the record goes once the server answered, or refused for good. */
    private suspend fun sendSignOut(pending: PendingSignOut) {
        val result = withTimeoutOrNull(signOutTimeoutMs) {
            when (pending.kind) {
                SignOutKind.This -> api.signOut(pending.token)
                SignOutKind.All -> api.signOutEverywhere(pending.token)
            }
        } ?: return
        // 401 means the session was already gone; a refusal that is not transient would never succeed.
        val landed = result is AuthResult.Ok || (result is AuthResult.Failure && !result.error.isRetryable)
        if (landed) onIo { stores.signOut.remove(pending) }
    }

    // --- helpers ---

    private fun currentToken(): String? = (mutableState.value as? AccountState.SignedIn)?.account?.token

    private fun AuthResult<*>.isUnauthenticated() = this is AuthResult.Failure && error == AuthError.Unauthenticated

    private fun notice(message: String) {
        mutableEvents.trySend(AccountEvent.Notice(message))
    }

    /** Deletes the local data. A failure does not stop the caller: it returns false and the owner becomes unknown. */
    private suspend fun wipe(): Boolean = try {
        wipeLocalData()
        true
    } catch (e: CancellationException) {
        throw e
    } catch (e: Exception) {
        Log.w(TAG, "could not delete the local data", e)
        false
    }

    private suspend fun <T> onIo(block: () -> T): T = withContext(io) { block() }

    /** Runs [block] in the controller's scope and waits for it: a caller that is cancelled does not abandon it. */
    private suspend fun <T> inScope(block: suspend () -> T): T = scope.async { block() }.await()

    /** Test hook: waits for the server calls of the last sign-out. */
    internal suspend fun awaitServerSignOut() {
        serverSignOuts?.join()
    }

    private companion object {
        const val TAG = "AccountController"
        const val SIGN_OUT_TIMEOUT_MS = 5_000L
        const val OAUTH_TTL_MS = 10 * 60 * 1000L
    }
}
