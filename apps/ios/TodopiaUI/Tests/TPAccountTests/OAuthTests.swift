// Port of the OAuth tests of apps/android/feature/account/src/test/kotlin/com/todopia/feature/account/
// AccountControllerTest.kt, over a fake web session (iOS runs the sign-in in an ASWebAuthenticationSession).
import Foundation
import TPAuth
import Testing

@testable import TPAccount

struct OAuthTests {
    private static let appLink = "https://todopia.app/api/auth/oauth/native"
    private static let production = AccountConfiguration(serverURL: URL(string: "https://todopia.app")!)

    private func code(_ extra: String = "") -> URL {
        URL(string: "\(Self.appLink)?code=\(String(repeating: "c", count: 43))\(extra)")!
    }

    // MARK: - the start URL

    @Test func theSheetOpensTheServersStartUrlWithAFreshChallenge() async throws {
        let f = Fixture()
        let controller = f.controller()
        await controller.start()
        await controller.signInWithProvider("google")
        let opened = try #require(f.web.opened.first)
        let components = try #require(URLComponents(url: opened.url, resolvingAgainstBaseURL: false))
        #expect(components.path == "/api/auth/oauth/google/start")
        let query = Dictionary(uniqueKeysWithValues: (components.queryItems ?? []).map { ($0.name, $0.value ?? "") })
        #expect(query["client"] == "native")
        #expect(query["intent"] == "signin")
        #expect(query["challenge"]?.count == 43)
        #expect(!opened.url.absoluteString.contains("verifier"))
    }

    @Test func everySignInUsesAFreshPKCEPair() async {
        let f = Fixture()
        let controller = f.controller()
        await controller.start()
        await controller.signInWithProvider("google")
        await controller.signInWithProvider("google")
        let challenges = f.web.opened.map(\.url.absoluteString)
        #expect(challenges.count == 2)
        #expect(challenges[0] != challenges[1])
    }

    // MARK: - success

    @Test func theAppLinkRedirectIsTradedForASessionWithTheVerifierOfTheSameFlow() async throws {
        let f = Fixture()
        f.server.route("POST", "oauth/exchange", 200, meJSON(token: tokenB))
        let redirect = code()
        f.web.answer = { _ in .redirect(redirect) }
        let controller = f.controller(configuration: Self.production)
        await controller.start()
        await controller.signInWithProvider("github")
        #expect(controller.state.signedInAccount?.token == tokenB)
        #expect(f.sessions.account?.token == tokenB)
        #expect(f.ownerID == "u1")
        #expect(f.web.opened.first?.callback == .https(host: "todopia.app", path: "/api/auth/oauth/native"))
        // The verifier sent is the one whose challenge the start URL carried (RFC 7636).
        let body = try f.server.last("oauth/exchange").body
        let object = try #require(JSONSerialization.jsonObject(with: Data(body.utf8)) as? [String: String])
        let verifier = try #require(object["verifier"])
        let startURL = try #require(f.web.opened.first?.url)
        let challenge = URLComponents(url: startURL, resolvingAgainstBaseURL: false)?.queryItems?
            .first { $0.name == "challenge" }?.value
        #expect(PKCE.isValidVerifier(verifier))
        #expect(PKCE.challenge(for: verifier) == challenge)
        #expect(object["code"] == String(repeating: "c", count: 43))
        #expect(!controller.isSigningInWithProvider)
    }

    @Test func theDevelopmentSchemeRedirectWorksTooAndWaitsForTheScheme() async {
        let f = Fixture()
        f.server.route("POST", "oauth/exchange", 200, meJSON(token: tokenB))
        f.web.answer = { _ in .redirect(URL(string: "com.todopia.app:/oauth?code=abc")!) }
        let controller = f.controller() // an http server: the custom scheme
        await controller.start()
        await controller.signInWithProvider("google")
        #expect(controller.state.isSignedIn)
        #expect(f.web.opened.first?.callback == .customScheme("com.todopia.app"))
    }

    // MARK: - cancel, failure, mismatch

    @Test func closingTheSheetChangesNothingAndSaysNothing() async {
        let f = Fixture()
        f.web.answer = { _ in .cancelled }
        let controller = f.controller()
        await controller.start()
        await controller.signInWithProvider("google")
        #expect(controller.state == .signedOut)
        #expect(controller.notice == nil)
        #expect(f.server.seen.isEmpty)
        #expect(!controller.isSigningInWithProvider)
    }

    @Test func aSheetThatCannotRunSaysSo() async {
        let f = Fixture()
        f.web.answer = { _ in .failed }
        let controller = f.controller()
        await controller.start()
        await controller.signInWithProvider("google")
        #expect(controller.notice == AuthMessages.forOAuth(.failed))
        #expect(f.server.seen.isEmpty)
    }

    @Test func anErrorRedirectBecomesANoticeAndEndsTheFlow() async {
        let f = Fixture()
        f.web.answer = { _ in .redirect(URL(string: "\(Self.appLink)?error=oauth_cancelled")!) }
        let controller = f.controller(configuration: Self.production)
        await controller.start()
        await controller.signInWithProvider("google")
        #expect(controller.notice == "Sign-in was cancelled.")
        #expect(controller.state == .signedOut)
        #expect(f.server.seen.isEmpty)
        // The flow is over: the same redirect again finds none in progress.
        await controller.handleRedirect(code())
        #expect(f.server.seen.isEmpty)
    }

    @Test func aRedirectThatIsNotOursIsAFailureWhenTheSheetReturnsIt() async {
        // The state-mismatch analogue: the callback the sheet returned is not the redirect of this app.
        let f = Fixture()
        f.web.answer = { _ in .redirect(URL(string: "https://evil.example/api/auth/oauth/native?code=abc")!) }
        let controller = f.controller(configuration: Self.production)
        await controller.start()
        await controller.signInWithProvider("google")
        #expect(controller.notice == AuthMessages.forOAuth(.failed))
        #expect(controller.state == .signedOut)
        #expect(f.server.seen.isEmpty, "a code from another origin is never traded")
        await controller.handleRedirect(code())
        #expect(f.server.seen.isEmpty, "the flow ended with the failure: nothing is in progress")
    }

    @Test func aRefusedExchangeBecomesANotice() async {
        let f = Fixture()
        f.server.route("POST", "oauth/exchange", 400, #"{"error":"invalid_code"}"#)
        f.web.answer = { _ in .redirect(URL(string: "com.todopia.app:/oauth?code=abc")!) }
        let controller = f.controller()
        await controller.start()
        await controller.signInWithProvider("google")
        #expect(controller.state == .signedOut)
        #expect(controller.notice == "That code is not right. Check the email and try again.")
    }

    @Test func aFlowOlderThanTenMinutesExpires() async {
        let f = Fixture()
        let redirect = code()
        f.web.answer = { [clock = f.clock] _ in
            clock.advance(by: 10 * 60 + 1)
            return .redirect(redirect)
        }
        let controller = f.controller(configuration: Self.production)
        await controller.start()
        await controller.signInWithProvider("google")
        #expect(f.server.seen.isEmpty)
        #expect(controller.notice == AuthMessages.forOAuth(.failed))
    }

    @Test func aFlowJustInsideTenMinutesStillWorks() async {
        let f = Fixture()
        f.server.route("POST", "oauth/exchange", 200, meJSON(token: tokenB))
        let redirect = code()
        f.web.answer = { [clock = f.clock] _ in
            clock.advance(by: 10 * 60)
            return .redirect(redirect)
        }
        let controller = f.controller(configuration: Self.production)
        await controller.start()
        await controller.signInWithProvider("google")
        #expect(controller.state.isSignedIn)
    }

    // MARK: - a redirect from outside the sheet

    @Test func aRedirectWithNoFlowInProgressIsIgnored() async {
        let f = Fixture()
        let controller = f.controller(configuration: Self.production)
        await controller.start()
        await controller.handleRedirect(code())
        #expect(f.server.seen.isEmpty)
        #expect(controller.state == .signedOut)
        #expect(controller.notice == nil)
    }

    @Test func anUnrelatedUriNeitherCompletesNorConsumesTheFlow() async throws {
        let f = Fixture()
        f.server.route("POST", "oauth/exchange", 200, meJSON(token: tokenB))
        let held = Latch()
        f.web.hold = held
        f.web.answer = { [redirect = code()] _ in .redirect(redirect) }
        let controller = f.controller(configuration: Self.production)
        await controller.start()
        let flow = Task { await controller.signInWithProvider("google") }
        await waitUntil("the sheet") { controller.isSigningInWithProvider }
        await controller.handleRedirect(URL(string: "https://evil.example/api/auth/oauth/native?code=abc")!)
        #expect(f.server.seen.isEmpty)
        held.open()
        await flow.value
        #expect(controller.state.isSignedIn, "the flow was still in progress when the stranger's URL came")
    }

    @Test func theRedirectWorksOnceWhenTheLinkAndTheSheetBothDeliverIt() async {
        let f = Fixture()
        f.server.route("POST", "oauth/exchange", 200, meJSON(token: tokenB))
        let held = Latch()
        f.web.hold = held
        let redirect = code()
        f.web.answer = { _ in .redirect(redirect) }
        let controller = f.controller(configuration: Self.production)
        await controller.start()
        let flow = Task { await controller.signInWithProvider("google") }
        await waitUntil("the sheet") { controller.isSigningInWithProvider }
        await controller.handleRedirect(redirect) // the system opened the app with the https link
        held.open()
        await flow.value // the sheet then returns the same redirect
        #expect(controller.state.isSignedIn)
        #expect(f.server.count("oauth/exchange") == 1)
    }

    @Test func aSheetRedirectThatFindsTheFlowConsumedByAnExternalFailureStillSaysSo() async {
        // An external redirect consumed the flow (here an error one); the sheet's own redirect then finds none.
        let f = Fixture()
        let held = Latch()
        f.web.hold = held
        let redirect = code()
        f.web.answer = { _ in .redirect(redirect) }
        let controller = f.controller(configuration: Self.production)
        await controller.start()
        let flow = Task { await controller.signInWithProvider("google") }
        await waitUntil("the sheet") { controller.isSigningInWithProvider }
        await controller.handleRedirect(URL(string: "\(Self.appLink)?error=oauth_cancelled")!)
        controller.clearNotice() // the user saw it and dismissed it
        held.open()
        await flow.value
        #expect(controller.notice == AuthMessages.forOAuth(.failed), "the sheet closed with nothing: say so")
        #expect(controller.state == .signedOut)
        #expect(f.server.seen.isEmpty)
    }

    @Test func aSheetRedirectAfterTheExternalOneSignedInIsSilent() async {
        let f = Fixture()
        f.server.route("POST", "oauth/exchange", 200, meJSON(token: tokenB))
        let held = Latch()
        f.web.hold = held
        let redirect = code()
        f.web.answer = { _ in .redirect(redirect) }
        let controller = f.controller(configuration: Self.production)
        await controller.start()
        let flow = Task { await controller.signInWithProvider("google") }
        await waitUntil("the sheet") { controller.isSigningInWithProvider }
        await controller.handleRedirect(redirect)
        #expect(controller.state.isSignedIn)
        held.open()
        await flow.value
        #expect(controller.notice == nil)
        #expect(controller.state.isSignedIn)
    }

    // MARK: - guards

    @Test func aSecondTapWhileTheSheetIsOpenDoesNothing() async {
        let f = Fixture()
        let held = Latch()
        f.web.hold = held
        let controller = f.controller()
        await controller.start()
        let first = Task { await controller.signInWithProvider("google") }
        await waitUntil("the sheet") { controller.isSigningInWithProvider }
        await controller.signInWithProvider("github")
        #expect(f.web.opened.count == 1)
        held.open()
        await first.value
        #expect(!controller.isSigningInWithProvider)
    }

    @Test func anOlderSystemWithAnHTTPSRedirectOffersNoProviderAndSaysWhy() async {
        let f = Fixture()
        let controller = f.controller(configuration: Self.production, supportsHTTPSCallback: false)
        await controller.start()
        #expect(!controller.canSignInWithProvider)
        await controller.signInWithProvider("google")
        #expect(f.web.opened.isEmpty)
        #expect(controller.notice == AccountStrings.providersNeedNewerSystem)
    }

    @Test func aCustomSchemeNeedsNoNewSystem() {
        let f = Fixture()
        let controller = f.controller(supportsHTTPSCallback: false)
        #expect(controller.canSignInWithProvider)
    }

    @Test func theSheetsOpenWhenTheControllerHasNoAccountYetIsFine() async {
        // A sign-in with a provider after a lost session: the flow runs and the same user resumes.
        let f = Fixture()
        f.server.route("POST", "oauth/exchange", 200, meJSON(userId: "u1", token: tokenB))
        f.web.answer = { _ in .redirect(URL(string: "com.todopia.app:/oauth?code=abc")!) }
        let controller = await f.signedInController()
        controller.onSessionLost()
        await controller.settle()
        await controller.signInWithProvider("google")
        #expect(controller.state.signedInAccount?.token == tokenB)
        #expect(f.wipes == 0)
    }

    @Test func aPendingFlowLeavesNoVerifierInADescription() {
        let pending = PendingOAuth(verifier: "secret-verifier-secret-verifier-secret-verifier", startedAt: .now)
        #expect(!String(describing: pending).contains("secret"))
        var dumped = ""
        dump(pending, to: &dumped)
        #expect(!dumped.contains("secret"))
    }
}
