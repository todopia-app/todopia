// Port of apps/android/feature/account/src/test/kotlin/com/todopia/feature/account/AccountControllerTest.kt
import Foundation
import TPAuth
import Testing

@testable import TPAccount

struct AccountControllerTests {
    // MARK: - start

    @Test func startWithoutAnAccountIsSignedOut() async {
        let f = Fixture()
        let controller = f.controller()
        #expect(controller.state == .loading)
        await controller.start()
        #expect(controller.state == .signedOut)
        #expect(f.server.seen.isEmpty)
    }

    @Test func startShowsTheStoredAccountAtOnceWithoutWaitingForTheNetwork() async {
        let f = Fixture()
        f.sessions.account = storedAccount
        f.ownerID = "u1"
        let held = Latch()
        f.server.route("GET", "me", 200, meJSON(token: nil), hold: held)
        let controller = f.controller()
        await controller.start() // returns while the server's answer is held
        #expect(controller.state == .signedIn(storedAccount))
        #expect(f.wipes == 0)
        held.open()
        await controller.settle()
    }

    @Test func theBackgroundRefreshUpdatesTheAccountButKeepsTheSession() async throws {
        let f = Fixture()
        f.sessions.account = storedAccount
        f.ownerID = "u1"
        f.server.route("GET", "me", 200, meJSON(email: "new@b.co", token: nil))
        let controller = f.controller()
        await controller.start()
        await controller.settle()
        #expect(controller.state.signedInAccount?.email == "new@b.co")
        #expect(f.sessions.account?.email == "new@b.co")
        #expect(f.sessions.account?.token == tokenA)
        #expect(try f.server.last("me").authorization == "Bearer \(tokenA)")
    }

    @Test func anUnreachableServerKeepsTheSessionAndTheData() async {
        let f = Fixture()
        f.sessions.account = storedAccount
        f.ownerID = "u1"
        f.server.unreachable("GET", "me")
        let controller = f.controller()
        await controller.start()
        await controller.settle()
        #expect(f.server.count("me") == 1)
        #expect(controller.state == .signedIn(storedAccount))
        #expect(f.sessions.account == storedAccount)
        #expect(f.wipes == 0)
    }

    @Test func aRejectedTokenIsALostSessionThatKeepsTheLocalData() async {
        let f = Fixture()
        f.sessions.account = storedAccount
        f.ownerID = "u1"
        f.server.route("GET", "me", 401, signedOutError)
        let controller = f.controller()
        await controller.start()
        await controller.settle()
        #expect(controller.state == .sessionLost(storedAccount))
        #expect(f.wipes == 0)
        #expect(f.sessions.account == nil)
        #expect(f.ownerID == "u1")
    }

    @Test func theSyncEnginesLossReportBecomesALostSession() async {
        let f = Fixture()
        let controller = await f.signedInController()
        controller.onSessionLost()
        await controller.settle()
        #expect(controller.state == .sessionLost(storedAccount))
        #expect(f.wipes == 0)
        #expect(f.sessions.account == nil)
    }

    @Test func aLateLossReportAboutAnEarlierSessionDoesNotEndTheNewOne() async {
        let f = Fixture()
        f.server.route("POST", "signin", 200, meJSON(userId: "u1", token: tokenB))
        let controller = await f.signedInController()
        controller.onSessionLost()
        await controller.settle()
        _ = await controller.signIn(email: "a@b.co", password: "correct horse")
        #expect(controller.state.signedInAccount?.token == tokenB)
        controller.onSessionLost(token: storedAccount.token) // the first engine's 401, arriving late
        await controller.settle()
        #expect(controller.state.signedInAccount?.token == tokenB)
        #expect(f.sessions.account?.token == tokenB)
        controller.onSessionLost(token: tokenB)
        await controller.settle()
        #expect(controller.state.lostAccount?.token == tokenB)
    }

    @Test func aLossReportOfAnUnknownTokenIsIgnored() async {
        let f = Fixture()
        let controller = await f.signedInController()
        controller.onSessionLost(token: tokenB)
        await controller.settle()
        #expect(controller.state == .signedIn(storedAccount))
    }

    @Test func leftoverDataOfAnotherUserIsWipedBeforeTheAccountIsShown() async {
        let f = Fixture()
        let controller = await f.signedInController(owner: "someone-else")
        #expect(controller.state == .signedIn(storedAccount))
        #expect(f.wipes == 1)
        #expect(f.ownerID == "u1")
    }

    @Test func aFirstStartWithoutAnOwnerRecordKeepsTheDataAndRecordsTheOwner() async {
        let f = Fixture()
        _ = await f.signedInController(owner: nil)
        #expect(f.wipes == 0)
        #expect(f.ownerID == "u1")
    }

    @Test func aFailedWipeAtStartMakesTheOwnerUnknownButShowsTheAccount() async {
        let f = Fixture()
        f.wipeFails = true
        let controller = await f.signedInController(owner: "someone-else")
        #expect(controller.state == .signedIn(storedAccount))
        #expect(f.ownerID == unknownOwner)
    }

    @Test func anUnreadableSessionStoreIsReportedAndAsksForASignIn() async {
        let f = Fixture()
        f.sessions.account = storedAccount
        f.sessions.loadError = StoreFailure(name: "load-fails")
        let controller = f.controller()
        await controller.start()
        #expect(controller.state == .signedOut)
        #expect(controller.notice == AccountStrings.sessionUnreadable)
        #expect(FaultRecorder.shared.areas(for: "load-fails") == ["account.restore"])
        #expect(f.sessions.clearCalls == 0, "a transient failure must not destroy the stored session")
        #expect(f.server.seen.isEmpty)
    }

    // MARK: - retryStart

    @Test func aKeychainThatIsLockedAtLaunchIsReadAgainByRetryStart() async {
        let f = Fixture()
        f.sessions.account = storedAccount
        f.ownerID = "u1"
        f.server.route("GET", "me", 200, meJSON(token: nil))
        f.sessions.loadError = StoreFailure(name: "locked-then-open")
        let controller = f.controller()
        await controller.start()
        #expect(controller.state == .signedOut)
        #expect(controller.notice == AccountStrings.sessionUnreadable)
        f.sessions.loadError = nil // the first unlock
        await controller.retryStart()
        await controller.settle()
        #expect(controller.state == .signedIn(storedAccount))
        #expect(controller.notice == nil)
        #expect(controller.tokens.token == storedAccount.token)
        #expect(f.sessions.clearCalls == 0, "nothing is cleared on a failed read")
        #expect(f.wipes == 0)
        #expect(f.server.count("me") == 1)
    }

    @Test func retryStartKeepsTryingWhileTheReadKeepsFailing() async {
        let f = Fixture()
        f.sessions.account = storedAccount
        f.ownerID = "u1"
        f.server.route("GET", "me", 200, meJSON(token: nil))
        f.sessions.loadError = StoreFailure(name: "still-locked")
        let controller = f.controller()
        await controller.start()
        await controller.retryStart()
        #expect(controller.state == .signedOut)
        #expect(controller.notice == AccountStrings.sessionUnreadable)
        f.sessions.loadError = nil
        await controller.retryStart()
        #expect(controller.state == .signedIn(storedAccount))
        #expect(f.sessions.clearCalls == 0)
    }

    @Test func retryStartDoesNothingWhenTheStartFoundNothingOrBeforeStart() async {
        let f = Fixture()
        let controller = f.controller()
        await controller.retryStart() // before start
        #expect(controller.state == .loading)
        await controller.start() // no item: not a failure
        f.sessions.account = storedAccount // appears later: not this method's business
        await controller.retryStart()
        #expect(controller.state == .signedOut)
    }

    @Test func aSignInBetweenIsNotOverriddenByTheRetry() async {
        let f = Fixture()
        f.server.route("POST", "signin", 200, meJSON(userId: "u1", token: tokenB))
        f.server.route("GET", "me", 200, meJSON(token: nil))
        f.sessions.loadError = StoreFailure(name: "locked-signin")
        let controller = f.controller()
        await controller.start()
        _ = await controller.signIn(email: "a@b.co", password: "correct horse")
        #expect(controller.state.signedInAccount?.token == tokenB)
        f.sessions.loadError = nil
        f.sessions.account = storedAccount // an older session the Keychain still held
        await controller.retryStart()
        await controller.settle()
        #expect(controller.state.signedInAccount?.token == tokenB)
        #expect(f.server.count("me") == 0)
    }

    // MARK: - sign in, sign up, reset

    @Test func signInStoresTheSessionAndShowsTheAccount() async throws {
        let f = Fixture()
        f.server.route("POST", "signin", 200, meJSON(token: tokenB))
        let controller = f.controller()
        await controller.start()
        let result = await controller.signIn(email: "  A@B.co ", password: "correct horse")
        #expect(result.value != nil)
        let expected = StoredAccount(token: tokenB, userId: "u1", workspaceId: "w1", email: "a@b.co")
        #expect(controller.state == .signedIn(expected))
        #expect(f.sessions.account == expected)
        #expect(f.ownerID == "u1")
        #expect(try f.server.last("signin").body.contains(#""email":"A@B.co""#))
    }

    @Test func aRefusedSignInReturnsTheFailureAndStaysSignedOut() async {
        let f = Fixture()
        f.server.route("POST", "signin", 401, #"{"error":"invalid_credentials"}"#)
        let controller = f.controller()
        await controller.start()
        let result = await controller.signIn(email: "a@b.co", password: "nope")
        #expect(result.error == .invalidCredentials)
        #expect(controller.state == .signedOut)
        #expect(f.sessions.account == nil)
    }

    @Test func anUnreachableServerIsANetworkFailure() async {
        let f = Fixture()
        f.server.unreachable("POST", "signin")
        let controller = f.controller()
        await controller.start()
        let result = await controller.signIn(email: "a@b.co", password: "correct horse")
        #expect(result.error == .network)
        #expect(controller.state == .signedOut)
    }

    @Test func aSessionThatCannotBeStoredIsAFailureAndTheServerSessionIsEnded() async throws {
        let f = Fixture()
        f.sessions.saveError = StoreFailure(name: "save-fails")
        f.server.route("POST", "signin", 200, meJSON(token: tokenB))
        f.server.route("POST", "signout", 204)
        let controller = f.controller()
        await controller.start()
        let result = await controller.signIn(email: "a@b.co", password: "correct horse")
        #expect(result.error == .unknown(code: "session_store"))
        #expect(controller.state == .signedOut)
        #expect(f.sessions.account == nil)
        await controller.settle()
        #expect(try f.server.last("signout").authorization == "Bearer \(tokenB)")
        #expect(FaultRecorder.shared.areas(for: "save-fails") == ["account.session.save"])
    }

    @Test func signUpMailsACodeAndTheVerificationSignsIn() async throws {
        let f = Fixture()
        f.server.route("POST", "signup", 202)
        f.server.route("POST", "signup/verify", 200, meJSON(token: tokenB))
        let controller = f.controller()
        await controller.start()
        let mailed = try await controller.signUp(email: "a@b.co", password: "correct horse battery")
        #expect(mailed.value != nil)
        #expect(controller.state == .signedOut)
        let verified = await controller.verifySignUp(email: "a@b.co", code: "123 456")
        #expect(verified.value != nil)
        #expect(controller.state.isSignedIn)
        #expect(try f.server.last("signup/verify").body.contains(#""code":"123456""#))
    }

    @Test func theResetFlowEndsSignedIn() async throws {
        let f = Fixture()
        f.server.route("POST", "reset", 202)
        f.server.route("POST", "reset/confirm", 200, meJSON(token: tokenB))
        let controller = f.controller()
        await controller.start()
        let mailed = try await controller.requestReset(email: "a@b.co")
        #expect(mailed.value != nil)
        let confirmed = await controller.confirmReset(email: "a@b.co", code: "123456", password: "a new password!")
        #expect(confirmed.value != nil)
        #expect(controller.state.isSignedIn)
    }

    @Test func theProvidersComeFromTheServerAndAnUnreachableServerHasNone() async throws {
        let f = Fixture()
        f.server.route("GET", "providers", 200, #"{"providers":["github","google"]}"#)
        let controller = f.controller()
        #expect(try await controller.providers() == ["github", "google"])
        f.server.unreachable("GET", "providers")
        #expect(try await controller.providers() == [])
    }

    // MARK: - sign out

    @Test func signOutIsLocalFirst() async throws {
        let f = Fixture()
        let held = Latch()
        f.server.route("POST", "signout", 204, hold: held)
        let controller = await f.signedInController()
        f.log.clear()
        await controller.signOut()
        // The server has not answered yet, and the device is already signed out and wiped.
        #expect(controller.state == .signedOut)
        #expect(f.sessions.account == nil)
        #expect(f.ownerID == nil)
        #expect(f.wipes == 1)
        #expect(Array(f.log.all.prefix(3)) == ["pending", "wipe", "clear"])
        await waitUntil("the sign-out request") { f.server.count("signout") == 1 }
        #expect(try f.server.last("signout").authorization == "Bearer \(tokenA)")
        #expect(f.signOuts.all() == [PendingSignOut(kind: .this, token: tokenA)])
        held.open()
        await controller.settle()
        #expect(f.signOuts.all().isEmpty)
    }

    @Test func aSignOutThatNeverReachedTheServerIsRepeatedAtTheNextStart() async throws {
        let f = Fixture()
        f.server.unreachable("POST", "signout")
        let first = await f.signedInController()
        await first.signOut()
        await first.settle()
        #expect(f.signOuts.all() == [PendingSignOut(kind: .this, token: tokenA)])
        #expect(first.state == .signedOut)

        // The next run: the server answers now.
        f.server.route("POST", "signout", 204)
        let second = f.controller()
        await second.start()
        await second.settle()
        #expect(second.state == .signedOut)
        #expect(f.signOuts.all().isEmpty)
        #expect(f.server.count("signout") == 2)
        #expect(try f.server.last("signout").authorization == "Bearer \(tokenA)")
    }

    @Test func aSignOutTheServerDoesNotAnswerInTimeStaysRecorded() async {
        let f = Fixture()
        f.server.hang("POST", "signout")
        f.sessions.account = storedAccount
        f.ownerID = "u1"
        f.server.route("GET", "me", 200, meJSON(token: nil))
        let controller = f.controller(signOutTimeout: .milliseconds(50))
        await controller.start()
        await controller.settle()
        await controller.signOut()
        await controller.settle()
        #expect(controller.state == .signedOut)
        #expect(f.signOuts.all() == [PendingSignOut(kind: .this, token: tokenA)])
    }

    @Test func aRepeatedSignOutThatIsAnsweredUnauthenticatedIsDone() async throws {
        let f = Fixture()
        try f.signOuts.add(PendingSignOut(kind: .all, token: tokenB))
        f.server.route("POST", "signout-all", 401, signedOutError)
        let controller = f.controller()
        await controller.start()
        await controller.settle()
        #expect(controller.state == .signedOut)
        #expect(f.signOuts.all().isEmpty)
        #expect(f.server.count("signout-all") == 1)
    }

    @Test func aRefusalThatIsTransientKeepsTheRecord() async throws {
        let f = Fixture()
        try f.signOuts.add(PendingSignOut(kind: .this, token: tokenB))
        f.server.route("POST", "signout", 503, #"{"error":"unavailable"}"#)
        let controller = f.controller()
        await controller.start()
        await controller.settle()
        #expect(f.signOuts.all() == [PendingSignOut(kind: .this, token: tokenB)])
    }

    @Test func aStartThatFindsTheSessionStillStoredNextToAPendingSignOutFinishesTheLocalPart() async throws {
        // The process died between recording the sign-out and clearing the session.
        let f = Fixture()
        f.sessions.account = storedAccount
        f.ownerID = "u1"
        try f.signOuts.add(PendingSignOut(kind: .this, token: tokenA))
        f.server.route("POST", "signout", 204)
        let controller = f.controller()
        await controller.start()
        await controller.settle()
        #expect(controller.state == .signedOut)
        #expect(f.wipes == 1)
        #expect(f.sessions.account == nil)
        #expect(f.signOuts.all().isEmpty)
        #expect(f.server.count("me") == 0)
    }

    @Test func signOutEverywhereCallsTheOtherEndpoint() async {
        let f = Fixture()
        f.server.route("POST", "signout-all", 204)
        let controller = await f.signedInController()
        await controller.signOutEverywhere()
        await controller.settle()
        #expect(controller.state == .signedOut)
        #expect(f.server.count("signout-all") == 1)
        #expect(f.server.count("signout") == 0)
    }

    @Test func aFailedWipeIsNotFatalButMakesTheOwnerUnknown() async {
        let f = Fixture()
        f.server.route("POST", "signout", 204)
        let controller = await f.signedInController()
        f.wipeFails = true
        await controller.signOut()
        #expect(controller.state == .signedOut)
        #expect(f.ownerID == unknownOwner)
        #expect(f.sessions.account == nil)
    }

    @Test func aRecordThatCannotBeKeptDoesNotStopTheSignOutOrTheServerCall() async {
        let f = Fixture()
        f.server.route("POST", "signout", 204)
        let controller = await f.signedInController()
        f.signOuts.addError = StoreFailure(name: "record-fails")
        await controller.signOut()
        await controller.settle()
        #expect(controller.state == .signedOut)
        #expect(f.wipes == 1)
        #expect(f.server.count("signout") == 1)
        #expect(FaultRecorder.shared.areas(for: "record-fails") == ["account.signout.record"])
    }

    @Test func aSessionThatCannotBeClearedIsReportedAndTheRecordKeepsItFromComingBack() async throws {
        let f = Fixture()
        f.server.route("POST", "signout", 204)
        let controller = await f.signedInController()
        f.sessions.clearError = StoreFailure(name: "clear-fails")
        await controller.signOut()
        await controller.settle()
        #expect(controller.state == .signedOut)
        #expect(FaultRecorder.shared.areas(for: "clear-fails") == ["account.session.clear"])
        // The session is still stored, but the next start finds its sign-out recorded and finishes it.
        f.sessions.clearError = nil
        try f.signOuts.add(PendingSignOut(kind: .this, token: tokenA))
        let next = f.controller()
        await next.start()
        await next.settle()
        #expect(next.state == .signedOut)
        #expect(f.sessions.account == nil)
    }

    @Test func signingOutWhileSignedOutDoesNothing() async {
        let f = Fixture()
        let controller = f.controller()
        await controller.start()
        await controller.signOut()
        #expect(f.wipes == 0)
        #expect(f.server.seen.isEmpty)
    }

    @Test func signingOutAfterALostSessionWipesWithoutCallingTheServer() async {
        let f = Fixture()
        let controller = await f.signedInController()
        controller.onSessionLost()
        await controller.settle()
        await controller.signOut()
        #expect(controller.state == .signedOut)
        #expect(f.wipes == 1)
        #expect(f.server.count("signout") == 0)
        #expect(f.signOuts.all().isEmpty)
    }

    // MARK: - a lost session, then a sign-in

    @Test func theSameUserSigningInAfterALostSessionKeepsTheLocalData() async {
        let f = Fixture()
        f.server.route("POST", "signin", 200, meJSON(userId: "u1", token: tokenB))
        let controller = await f.signedInController()
        controller.onSessionLost()
        await controller.settle()
        _ = await controller.signIn(email: "a@b.co", password: "correct horse")
        #expect(controller.state.signedInAccount?.token == tokenB)
        #expect(f.wipes == 0)
    }

    @Test func aDifferentUserSigningInAfterALostSessionWipesFirst() async throws {
        let f = Fixture()
        f.server.route("POST", "signin", 200, meJSON(userId: "u2", email: "c@d.co", workspace: "w2", token: tokenB))
        let controller = await f.signedInController()
        controller.onSessionLost()
        await controller.settle()
        f.log.clear()
        _ = await controller.signIn(email: "c@d.co", password: "correct horse")
        #expect(f.wipes == 1)
        let wipe = try #require(f.log.index(of: "wipe"))
        let save = try #require(f.log.index(of: "save:u2"))
        #expect(wipe < save, "wipe before the new session is stored: \(f.log.all)")
        #expect(f.ownerID == "u2")
        #expect(controller.state.signedInAccount?.userId == "u2")
    }

    @Test func aDifferentUserSigningInAfterARestartWithTheOwnerRecordedWipesToo() async {
        let f = Fixture()
        f.ownerID = "u1" // the data of a lost session survives a restart
        f.server.route("POST", "signin", 200, meJSON(userId: "u2", token: tokenB))
        let controller = f.controller()
        await controller.start()
        _ = await controller.signIn(email: "c@d.co", password: "correct horse")
        #expect(f.wipes == 1)
    }

    @Test func aFailedWipeBeforeADifferentUsersSignInLeavesTheOwnerUnknown() async {
        let f = Fixture()
        f.ownerID = "u1"
        f.wipeFails = true
        f.server.route("POST", "signin", 200, meJSON(userId: "u2", token: tokenB))
        let controller = f.controller()
        await controller.start()
        _ = await controller.signIn(email: "c@d.co", password: "correct horse")
        #expect(controller.state.isSignedIn)
        #expect(f.ownerID == unknownOwner)
    }

    // MARK: - deletion

    @Test func deletionMailsACodeThenWipesAndSignsOutWithoutASignOutCall() async throws {
        let f = Fixture()
        f.server.route("POST", "delete", 204)
        f.server.route("POST", "delete/confirm", 204)
        let controller = await f.signedInController()
        let requested = try await controller.requestDeletion()
        #expect(requested.value != nil)
        #expect(try f.server.last("delete").authorization == "Bearer \(tokenA)")
        let confirmed = await controller.confirmDeletion(code: "123 456")
        #expect(confirmed.value != nil)
        #expect(controller.state == .signedOut)
        #expect(f.wipes == 1)
        #expect(f.sessions.account == nil)
        #expect(f.ownerID == nil)
        #expect(try f.server.last("delete/confirm").body.contains(#""code":"123456""#))
        #expect(f.signOuts.all().isEmpty)
        #expect(f.server.count("signout") == 0)
    }

    @Test func aWrongDeletionCodeChangesNothing() async {
        let f = Fixture()
        f.server.route("POST", "delete/confirm", 400, #"{"error":"invalid_code"}"#)
        let controller = await f.signedInController()
        let result = await controller.confirmDeletion(code: "000000")
        #expect(result.error == .invalidCode)
        #expect(controller.state.isSignedIn)
        #expect(f.wipes == 0)
    }

    @Test func deletionNeedsASession() async throws {
        let f = Fixture()
        let controller = f.controller()
        await controller.start()
        let requested = try await controller.requestDeletion()
        #expect(requested.error == .unauthenticated)
        let confirmed = await controller.confirmDeletion(code: "123456")
        #expect(confirmed.error == .unauthenticated)
        #expect(f.server.seen.isEmpty)
    }

    @Test func aDeletionRequestAnsweredUnauthenticatedIsALostSession() async throws {
        let f = Fixture()
        f.server.route("POST", "delete", 401, signedOutError)
        let controller = await f.signedInController()
        let requested = try await controller.requestDeletion()
        #expect(requested.error == .unauthenticated)
        await controller.settle()
        #expect(controller.state == .sessionLost(storedAccount))
    }

    @Test func aLostSessionReportedWhileDeletingIsAppliedOnlyIfTheDeletionFailed() async {
        let f = Fixture()
        let held = Latch()
        f.server.route("POST", "delete/confirm", 400, #"{"error":"invalid_code"}"#, hold: held)
        let controller = await f.signedInController()
        let deletion = Task { await controller.confirmDeletion(code: "123456") }
        await waitUntil("the deletion request") { f.server.count("delete/confirm") == 1 }
        controller.onSessionLost()
        await Task.yield()
        #expect(controller.state.isSignedIn, "held back while the deletion runs")
        held.open()
        let result = await deletion.value
        #expect(result.error == .invalidCode)
        await controller.settle()
        #expect(controller.state == .sessionLost(storedAccount))
    }

    @Test func aLostSessionReportedWhileDeletingIsDroppedWhenTheDeletionSucceeds() async {
        let f = Fixture()
        let held = Latch()
        f.server.route("POST", "delete/confirm", 204, hold: held)
        let controller = await f.signedInController()
        let deletion = Task { await controller.confirmDeletion(code: "123456") }
        await waitUntil("the deletion request") { f.server.count("delete/confirm") == 1 }
        controller.onSessionLost()
        held.open()
        let result = await deletion.value
        #expect(result.value != nil)
        await controller.settle()
        #expect(controller.state == .signedOut)
    }

    // MARK: - what the shell reads

    @Test func theTokenSourceFollowsTheState() async {
        let f = Fixture()
        f.server.route("POST", "signout", 204)
        let controller = f.controller()
        #expect(controller.tokens.token == nil)
        f.sessions.account = storedAccount
        f.ownerID = "u1"
        f.server.route("GET", "me", 200, meJSON(token: nil))
        await controller.start()
        #expect(controller.tokens.token == tokenA)
        #expect(await controller.tokens.asyncProvider() == tokenA)
        controller.onSessionLost()
        await controller.settle()
        #expect(controller.tokens.token == nil, "a lost session sends no bearer")
    }

    @Test func theShellIsToldOfEveryChangeOnce() async {
        let f = Fixture()
        f.server.route("POST", "signin", 200, meJSON(token: tokenB))
        f.server.route("POST", "signout", 204)
        let controller = f.controller()
        var seen: [AccountState] = []
        controller.onStateChange = { seen.append($0) }
        await controller.start()
        _ = await controller.signIn(email: "a@b.co", password: "correct horse")
        await controller.signOut()
        await controller.settle()
        let tokenBAccount = StoredAccount(token: tokenB, userId: "u1", workspaceId: "w1", email: "a@b.co")
        #expect(seen == [.signedOut, .signedIn(tokenBAccount), .signedOut])
    }

    @Test func aSignInClearsANoticeAndAStartedSessionToo() async {
        let f = Fixture()
        f.sessions.loadError = StoreFailure(name: "load-fails-2")
        f.server.route("POST", "signin", 200, meJSON(token: tokenB))
        let controller = f.controller()
        await controller.start()
        #expect(controller.notice != nil)
        _ = await controller.signIn(email: "a@b.co", password: "correct horse")
        #expect(controller.notice == nil)
    }

    @Test func theControllerLeavesNoSecretInItsDescriptions() async {
        let f = Fixture()
        let controller = await f.signedInController()
        for text in [String(describing: controller.state), String(reflecting: controller.state),
                     String(describing: PendingSignOut(kind: .this, token: tokenA))] {
            #expect(!text.contains(tokenA))
        }
        var dumped = ""
        dump(PendingSignOut(kind: .all, token: tokenA), to: &dumped)
        dump(controller.state, to: &dumped)
        #expect(!dumped.contains(tokenA))
    }
}
