package com.todopia.feature.account

import android.net.Uri
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.todopia.auth.AuthError
import com.todopia.auth.AuthResult
import com.todopia.auth.Pkce
import com.todopia.auth.StoredAccount
import java.io.IOException
import java.util.Collections
import java.util.concurrent.CountDownLatch
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertIs
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.async
import kotlinx.coroutines.cancel
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.emptyFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.receiveAsFlow
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import org.junit.runner.RunWith

private const val SIGNED_OUT_ERROR = """{"error":"unauthenticated"}"""
private const val APP_LINK = "https://todopia.app/api/auth/oauth/native"

@RunWith(AndroidJUnit4::class)
class AccountControllerTest : AccountFixture() {
    private fun signedInStart(owner: String? = "u1"): AccountController {
        sessions.account = storedAccount
        stores.ownerId = owner
        server.route("GET", "me", 200, meJson(token = null))
        return controller().also { it.start() }
    }

    // --- start ---

    @Test
    fun startWithoutAnAccountIsSignedOut() = blocking {
        val controller = controller().also { it.start() }
        controller.await<AccountState.SignedOut>()
        assertEquals(0, server.seen.size)
    }

    @Test
    fun startShowsTheStoredAccountAtOnceWithoutWaitingForTheNetwork() = blocking {
        sessions.account = storedAccount
        stores.ownerId = "u1"
        val held = CountDownLatch(1)
        server.route("GET", "me", 200, meJson(token = null), hold = held)
        val controller = controller().also { it.start() }
        assertEquals(storedAccount, controller.await<AccountState.SignedIn>().account)
        assertEquals(0, wipes)
        held.countDown()
    }

    @Test
    fun theBackgroundRefreshUpdatesTheAccountButKeepsTheSession() = blocking {
        sessions.account = storedAccount
        stores.ownerId = "u1"
        server.route("GET", "me", 200, meJson(email = "new@b.co", token = null))
        val controller = controller().also { it.start() }
        waitUntil { (controller.state.value as? AccountState.SignedIn)?.account?.email == "new@b.co" }
        assertEquals("new@b.co", sessions.account?.email)
        assertEquals(TOKEN_A, sessions.account?.token)
        assertEquals("Bearer $TOKEN_A", server.last("me").authorization)
    }

    @Test
    fun anUnreachableServerKeepsTheSessionAndTheData() = blocking {
        sessions.account = storedAccount
        stores.ownerId = "u1"
        server.unreachable("GET", "me")
        val controller = controller().also { it.start() }
        controller.await<AccountState.SignedIn>()
        waitUntil { server.count("me") == 1 }
        delay(50)
        assertIs<AccountState.SignedIn>(controller.state.value)
        assertEquals(storedAccount, sessions.account)
    }

    @Test
    fun aRejectedTokenIsALostSessionThatKeepsTheLocalData() = blocking {
        sessions.account = storedAccount
        stores.ownerId = "u1"
        server.route("GET", "me", 401, SIGNED_OUT_ERROR)
        val controller = controller().also { it.start() }
        val lost = controller.await<AccountState.SessionLost>()
        assertEquals(storedAccount, lost.account)
        assertEquals(0, wipes)
        waitUntil { sessions.account == null }
        assertEquals("u1", stores.ownerId)
    }

    @Test
    fun theSyncEnginesLossReportBecomesALostSession() = blocking {
        val controller = signedInStart()
        controller.await<AccountState.SignedIn>()
        controller.onSessionLost()
        controller.await<AccountState.SessionLost>()
        assertEquals(0, wipes)
    }

    @Test
    fun leftoverDataOfAnotherUserIsWipedBeforeTheAccountIsShown() = blocking {
        val controller = signedInStart(owner = "someone-else")
        controller.await<AccountState.SignedIn>()
        assertEquals(1, wipes)
        assertEquals("u1", stores.ownerId)
    }

    @Test
    fun aFirstStartWithoutAnOwnerRecordKeepsTheDataAndRecordsTheOwner() = blocking {
        val controller = signedInStart(owner = null)
        controller.await<AccountState.SignedIn>()
        assertEquals(0, wipes)
        assertEquals("u1", stores.ownerId)
    }

    // --- sign in, sign up, reset ---

    @Test
    fun signInStoresTheSessionAndShowsTheAccount() = blocking {
        server.route("POST", "signin", 200, meJson(token = TOKEN_B))
        val controller = controller().also { it.start() }
        controller.await<AccountState.SignedOut>()
        val result = controller.signIn("  A@B.co ", "correct horse")
        assertEquals(AuthResult.Ok(Unit), result)
        assertEquals(
            StoredAccount(TOKEN_B, "u1", "w1", "a@b.co"),
            (controller.state.value as AccountState.SignedIn).account
        )
        assertEquals(TOKEN_B, sessions.account?.token)
        assertEquals("u1", stores.ownerId)
        assertTrue(server.last("signin").body.contains(""""email":"A@B.co""""))
    }

    @Test
    fun aRefusedSignInReturnsTheFailureAndStaysSignedOut() = blocking {
        server.route("POST", "signin", 401, """{"error":"invalid_credentials"}""")
        val controller = controller().also { it.start() }
        controller.await<AccountState.SignedOut>()
        assertEquals(AuthResult.Failure(AuthError.InvalidCredentials), controller.signIn("a@b.co", "nope"))
        assertEquals(AccountState.SignedOut, controller.state.value)
        assertNull(sessions.account)
    }

    @Test
    fun signUpMailsACodeAndTheVerificationSignsIn() = blocking {
        server.route("POST", "signup", 202)
        server.route("POST", "signup/verify", 200, meJson(token = TOKEN_B))
        val controller = controller().also { it.start() }
        controller.await<AccountState.SignedOut>()
        assertEquals(AuthResult.Ok(Unit), controller.signUp("a@b.co", "correct horse battery"))
        assertEquals(AccountState.SignedOut, controller.state.value)
        assertEquals(AuthResult.Ok(Unit), controller.verifySignUp("a@b.co", "123 456"))
        assertIs<AccountState.SignedIn>(controller.state.value)
        assertTrue(server.last("signup/verify").body.contains(""""code":"123456""""))
    }

    @Test
    fun theResetFlowEndsSignedIn() = blocking {
        server.route("POST", "reset", 202)
        server.route("POST", "reset/confirm", 200, meJson(token = TOKEN_B))
        val controller = controller().also { it.start() }
        controller.await<AccountState.SignedOut>()
        assertEquals(AuthResult.Ok(Unit), controller.requestReset("a@b.co"))
        assertEquals(AuthResult.Ok(Unit), controller.confirmReset("a@b.co", "123456", "a new password!"))
        assertIs<AccountState.SignedIn>(controller.state.value)
    }

    // --- sign out ---

    @Test
    fun signOutIsLocalFirst() = blocking {
        val held = CountDownLatch(1)
        server.route("POST", "signout", 204, hold = held)
        val controller = signedInStart()
        controller.await<AccountState.SignedIn>()
        waitUntil { server.count("me") == 1 }
        log.clear()
        controller.signOut()
        // The server has not answered yet, and the device is already signed out and wiped.
        assertEquals(AccountState.SignedOut, controller.state.value)
        assertNull(sessions.account)
        assertNull(stores.ownerId)
        assertEquals(1, wipes)
        // A snapshot first: the server call appends to the shared log from another thread meanwhile.
        assertEquals(listOf("pending", "wipe", "clear"), log.toList().take(3))
        waitUntil { server.count("signout") == 1 }
        assertEquals("Bearer $TOKEN_A", server.last("signout").authorization)
        assertEquals(listOf(PendingSignOut(SignOutKind.This, TOKEN_A)), stores.pendingSignOuts.toList())
        held.countDown()
        controller.awaitServerSignOut()
        assertTrue(stores.pendingSignOuts.isEmpty())
    }

    @Test
    fun aSignOutThatNeverReachedTheServerIsRepeatedAtTheNextStart() = blocking {
        server.unreachable("POST", "signout")
        val first = signedInStart()
        first.await<AccountState.SignedIn>()
        first.signOut()
        first.awaitServerSignOut()
        assertEquals(listOf(PendingSignOut(SignOutKind.This, TOKEN_A)), stores.pendingSignOuts.toList())

        // The next run: the server answers now.
        server.route("POST", "signout", 204)
        val second = controller().also { it.start() }
        second.await<AccountState.SignedOut>()
        waitUntil { stores.pendingSignOuts.isEmpty() }
        assertEquals(2, server.count("signout"))
        assertEquals("Bearer $TOKEN_A", server.last("signout").authorization)
    }

    @Test
    fun aRepeatedSignOutThatIsAnsweredUnauthenticatedIsDone() = blocking {
        stores.pendingSignOuts += PendingSignOut(SignOutKind.All, TOKEN_B)
        server.route("POST", "signout-all", 401, SIGNED_OUT_ERROR)
        val controller = controller().also { it.start() }
        controller.await<AccountState.SignedOut>()
        waitUntil { stores.pendingSignOuts.isEmpty() }
        assertEquals(1, server.count("signout-all"))
    }

    @Test
    fun aStartThatFindsTheSessionStillStoredNextToAPendingSignOutFinishesTheLocalPart() = blocking {
        // The process died between recording the sign-out and clearing the session.
        sessions.account = storedAccount
        stores.ownerId = "u1"
        stores.pendingSignOuts += PendingSignOut(SignOutKind.This, TOKEN_A)
        server.route("POST", "signout", 204)
        val controller = controller().also { it.start() }
        controller.await<AccountState.SignedOut>()
        assertEquals(1, wipes)
        assertNull(sessions.account)
        waitUntil { stores.pendingSignOuts.isEmpty() }
        assertEquals(0, server.count("me"))
    }

    @Test
    fun signOutEverywhereCallsTheOtherEndpoint() = blocking {
        server.route("POST", "signout-all", 204)
        val controller = signedInStart()
        controller.await<AccountState.SignedIn>()
        controller.signOutEverywhere()
        controller.awaitServerSignOut()
        assertEquals(AccountState.SignedOut, controller.state.value)
        assertEquals(1, server.count("signout-all"))
        assertEquals(0, server.count("signout"))
    }

    @Test
    fun aFailedWipeIsNotFatalButMakesTheOwnerUnknown() = blocking {
        wipeFails = true
        server.route("POST", "signout", 204)
        val controller = signedInStart()
        controller.await<AccountState.SignedIn>()
        controller.signOut()
        assertEquals(AccountState.SignedOut, controller.state.value)
        assertEquals(UNKNOWN_OWNER, stores.ownerId)
        assertNull(sessions.account)
    }

    @Test
    fun signingOutAfterALostSessionWipesWithoutCallingTheServer() = blocking {
        val controller = signedInStart()
        controller.await<AccountState.SignedIn>()
        controller.onSessionLost()
        controller.await<AccountState.SessionLost>()
        controller.signOut()
        assertEquals(AccountState.SignedOut, controller.state.value)
        assertEquals(1, wipes)
        assertEquals(0, server.count("signout"))
        assertTrue(stores.pendingSignOuts.isEmpty())
    }

    // --- a lost session, then a sign-in ---

    @Test
    fun theSameUserSigningInAfterALostSessionKeepsTheLocalData() = blocking {
        server.route("POST", "signin", 200, meJson(userId = "u1", token = TOKEN_B))
        val controller = signedInStart()
        controller.await<AccountState.SignedIn>()
        controller.onSessionLost()
        controller.await<AccountState.SessionLost>()
        controller.signIn("a@b.co", "correct horse")
        assertEquals(TOKEN_B, (controller.state.value as AccountState.SignedIn).account.token)
        assertEquals(0, wipes)
    }

    @Test
    fun aDifferentUserSigningInAfterALostSessionWipesFirst() = blocking {
        server.route("POST", "signin", 200, meJson(userId = "u2", email = "c@d.co", workspace = "w2", token = TOKEN_B))
        val controller = signedInStart()
        controller.await<AccountState.SignedIn>()
        controller.onSessionLost()
        controller.await<AccountState.SessionLost>()
        log.clear()
        controller.signIn("c@d.co", "correct horse")
        assertEquals(1, wipes)
        assertTrue(log.indexOf("wipe") in 0 until log.indexOf("save:u2"), "wipe before the new session is stored: $log")
        assertEquals("u2", stores.ownerId)
        assertEquals("u2", (controller.state.value as AccountState.SignedIn).account.userId)
    }

    @Test
    fun aDifferentUserSigningInAfterARestartWithTheOwnerRecordedWipesToo() = blocking {
        stores.ownerId = "u1" // the data of a lost session survives a restart
        server.route("POST", "signin", 200, meJson(userId = "u2", token = TOKEN_B))
        val controller = controller().also { it.start() }
        controller.await<AccountState.SignedOut>()
        controller.signIn("c@d.co", "correct horse")
        assertEquals(1, wipes)
    }

    // --- OAuth ---

    @Test
    fun startOAuthKeepsAVerifierAndOpensTheServersStartUrl() {
        val url = controller().startOAuth("google")
        val pending = assertNotNull(stores.pendingOAuth)
        assertTrue(Pkce.isValidVerifier(pending.verifier))
        assertEquals(clock.millis(), pending.startedAtMillis)
        assertEquals("/api/auth/oauth/google/start", url.path)
        assertEquals("native", url.getQueryParameter("client"))
        assertEquals("signin", url.getQueryParameter("intent"))
        assertEquals(Pkce.challengeFor(pending.verifier), url.getQueryParameter("challenge"))
    }

    @Test
    fun theAppLinkRedirectIsTradedForASessionOnce() = blocking {
        server.route("POST", "oauth/exchange", 200, meJson(token = TOKEN_B))
        val controller = controller().also { it.start() }
        controller.await<AccountState.SignedOut>()
        controller.startOAuth("github")
        val verifier = stores.pendingOAuth!!.verifier
        val redirect = Uri.parse("$APP_LINK?code=${"c".repeat(43)}")
        controller.completeOAuth(redirect)
        assertIs<AccountState.SignedIn>(controller.state.value)
        assertTrue(server.last("oauth/exchange").body.contains(verifier))
        assertNull(stores.pendingOAuth)
        // The same redirect again (a replay) finds no flow in progress.
        controller.completeOAuth(redirect)
        assertEquals(1, server.count("oauth/exchange"))
    }

    @Test
    fun theDevelopmentSchemeRedirectWorksToo() = blocking {
        server.route("POST", "oauth/exchange", 200, meJson(token = TOKEN_B))
        val controller = controller().also { it.start() }
        controller.await<AccountState.SignedOut>()
        controller.startOAuth("google")
        controller.completeOAuth(Uri.parse("com.todopia.app:/oauth?code=abc"))
        assertIs<AccountState.SignedIn>(controller.state.value)
    }

    @Test
    fun aRedirectWithNoFlowInProgressIsIgnored() = blocking {
        val controller = controller().also { it.start() }
        controller.await<AccountState.SignedOut>()
        controller.completeOAuth(Uri.parse("$APP_LINK?code=abc"))
        assertEquals(0, server.seen.size)
        assertEquals(AccountState.SignedOut, controller.state.value)
    }

    @Test
    fun anUnrelatedUriNeitherCompletesNorConsumesTheFlow() = blocking {
        val controller = controller().also { it.start() }
        controller.await<AccountState.SignedOut>()
        controller.startOAuth("google")
        controller.completeOAuth(Uri.parse("https://evil.example/api/auth/oauth/native?code=abc"))
        assertNotNull(stores.pendingOAuth)
        assertEquals(0, server.seen.size)
    }

    @Test
    fun aFlowOlderThanTenMinutesExpires() = blocking {
        val controller = controller().also { it.start() }
        controller.await<AccountState.SignedOut>()
        controller.startOAuth("google")
        clock.now = clock.now.plusSeconds(10 * 60 + 1)
        controller.completeOAuth(Uri.parse("$APP_LINK?code=abc"))
        assertEquals(0, server.seen.size)
        assertNull(stores.pendingOAuth)
        val notice = controller.events.first() as AccountEvent.Notice
        assertTrue(notice.message.isNotEmpty())
    }

    @Test
    fun aFlowJustInsideTenMinutesStillWorks() = blocking {
        server.route("POST", "oauth/exchange", 200, meJson(token = TOKEN_B))
        val controller = controller().also { it.start() }
        controller.await<AccountState.SignedOut>()
        controller.startOAuth("google")
        clock.now = clock.now.plusSeconds(10 * 60)
        controller.completeOAuth(Uri.parse("$APP_LINK?code=abc"))
        assertIs<AccountState.SignedIn>(controller.state.value)
    }

    @Test
    fun anErrorRedirectBecomesANoticeAndEndsTheFlow() = blocking {
        val controller = controller().also { it.start() }
        controller.await<AccountState.SignedOut>()
        controller.startOAuth("google")
        controller.completeOAuth(Uri.parse("$APP_LINK?error=oauth_cancelled"))
        assertEquals(AccountEvent.Notice("Sign-in was cancelled."), controller.events.first())
        assertNull(stores.pendingOAuth)
        assertEquals(0, server.seen.size)
    }

    @Test
    fun aRefusedExchangeBecomesANotice() = blocking {
        server.route("POST", "oauth/exchange", 400, """{"error":"invalid_code"}""")
        val controller = controller().also { it.start() }
        controller.await<AccountState.SignedOut>()
        controller.startOAuth("google")
        controller.completeOAuth(Uri.parse("$APP_LINK?code=abc"))
        assertEquals(AccountState.SignedOut, controller.state.value)
        assertEquals(
            AccountEvent.Notice("That code is not right. Check the email and try again."),
            controller.events.first()
        )
    }

    @Test
    fun theControllerHandlesRedirectsFromItsFlow() = blocking {
        server.route("POST", "oauth/exchange", 200, meJson(token = TOKEN_B))
        val channel = Channel<Uri>(Channel.UNLIMITED)
        val controller = controller(channel.receiveAsFlow()).also { it.start() }
        controller.await<AccountState.SignedOut>()
        controller.startOAuth("google")
        channel.send(Uri.parse("$APP_LINK?code=abc"))
        controller.await<AccountState.SignedIn>()
    }

    // --- deletion ---

    @Test
    fun deletionMailsACodeThenWipesAndSignsOutWithoutASignOutCall() = blocking {
        server.route("POST", "delete", 204)
        server.route("POST", "delete/confirm", 204)
        val controller = signedInStart()
        controller.await<AccountState.SignedIn>()
        assertEquals(AuthResult.Ok(Unit), controller.requestDeletion())
        assertEquals("Bearer $TOKEN_A", server.last("delete").authorization)
        assertEquals(AuthResult.Ok(Unit), controller.confirmDeletion("123 456"))
        assertEquals(AccountState.SignedOut, controller.state.value)
        assertEquals(1, wipes)
        assertNull(sessions.account)
        assertNull(stores.ownerId)
        assertTrue(server.last("delete/confirm").body.contains(""""code":"123456""""))
        assertTrue(stores.pendingSignOuts.isEmpty())
        assertEquals(0, server.count("signout"))
    }

    @Test
    fun aWrongDeletionCodeChangesNothing() = blocking {
        server.route("POST", "delete/confirm", 400, """{"error":"invalid_code"}""")
        val controller = signedInStart()
        controller.await<AccountState.SignedIn>()
        assertEquals(AuthResult.Failure(AuthError.InvalidCode), controller.confirmDeletion("000000"))
        assertIs<AccountState.SignedIn>(controller.state.value)
        assertEquals(0, wipes)
    }

    @Test
    fun aLostSessionReportedWhileDeletingIsAppliedOnlyIfTheDeletionFailed() = blocking {
        val held = CountDownLatch(1)
        server.route("POST", "delete/confirm", 400, """{"error":"invalid_code"}""", hold = held)
        val controller = signedInStart()
        controller.await<AccountState.SignedIn>()
        val deletion = CoroutineScope(Dispatchers.Default).async { controller.confirmDeletion("123456") }
        waitUntil { server.count("delete/confirm") == 1 }
        controller.onSessionLost()
        delay(50)
        assertIs<AccountState.SignedIn>(controller.state.value) // held back while the deletion runs
        held.countDown()
        assertEquals(AuthResult.Failure(AuthError.InvalidCode), deletion.await())
        controller.await<AccountState.SessionLost>()
    }

    @Test
    fun aLostSessionReportedWhileDeletingIsDroppedWhenTheDeletionSucceeds() = blocking {
        val held = CountDownLatch(1)
        server.route("POST", "delete/confirm", 204, hold = held)
        val controller = signedInStart()
        controller.await<AccountState.SignedIn>()
        val deletion = CoroutineScope(Dispatchers.Default).async { controller.confirmDeletion("123456") }
        waitUntil { server.count("delete/confirm") == 1 }
        controller.onSessionLost()
        held.countDown()
        assertEquals(AuthResult.Ok(Unit), deletion.await())
        delay(50)
        assertEquals(AccountState.SignedOut, controller.state.value)
    }
}
