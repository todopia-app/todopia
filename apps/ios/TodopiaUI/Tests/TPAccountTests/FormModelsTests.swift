// The screens' rules, from apps/android/feature/account/src/test/kotlin/com/todopia/feature/account/AccountScreensTest.kt,
// on the models the views are skins over.
import Foundation
import TPAuth
import Testing

@testable import TPAccount

struct FormModelsTests {
    // MARK: - sign in

    @Test func signInSubmitsTheFormAndSignsIn() async throws {
        let f = Fixture()
        f.server.route("POST", "signin", 200, meJSON(token: tokenB))
        let controller = f.controller()
        await controller.start()
        let model = SignInModel(controller: controller)
        model.email = "  a@b.co "
        model.password = "correct horse"
        await model.submit()
        #expect(controller.state.isSignedIn)
        #expect(model.error == nil)
        #expect(!model.busy)
        #expect(try f.server.last("signin").body.contains(#""password":"correct horse""#))
    }

    @Test func aRefusedSignInShowsTheServersMessageAndKeepsTheForm() async {
        let f = Fixture()
        f.server.route("POST", "signin", 401, #"{"error":"invalid_credentials"}"#)
        let controller = f.controller()
        await controller.start()
        let model = SignInModel(controller: controller)
        model.email = "a@b.co"
        model.password = "wrong password"
        await model.submit()
        #expect(model.error == "Wrong email or password.")
        #expect(model.email == "a@b.co")
        #expect(!model.busy)
    }

    @Test func anInvalidEmailIsRefusedWithoutARequest() async {
        let f = Fixture()
        let controller = f.controller()
        await controller.start()
        let model = SignInModel(controller: controller)
        model.email = "nope"
        model.password = "correct horse"
        await model.submit()
        #expect(model.error == "That email address does not look right.")
        #expect(f.server.count("signin") == 0)
    }

    @Test func anEmptyPasswordIsRefusedWithoutARequest() async {
        let f = Fixture()
        let controller = f.controller()
        await controller.start()
        let model = SignInModel(controller: controller)
        model.email = "a@b.co"
        await model.submit()
        #expect(model.error == "Enter your password.")
        #expect(f.server.count("signin") == 0)
    }

    @Test func aRunningSignInRefusesASecondPressButNothingElse() async {
        let f = Fixture()
        let held = Latch()
        f.server.route("POST", "signin", 200, meJSON(token: tokenB), hold: held)
        let controller = f.controller()
        await controller.start()
        let model = SignInModel(controller: controller)
        model.email = "a@b.co"
        model.password = "correct horse"
        let first = Task { await model.submit() }
        await waitUntil("the request") { f.server.count("signin") == 1 }
        #expect(model.busy)
        await model.submit()
        #expect(f.server.count("signin") == 1)
        model.email = "x@y.co" // the fields stay usable
        held.open()
        await first.value
        #expect(controller.state.isSignedIn)
    }

    @Test func aLostSessionPrefillsTheEmail() async {
        let f = Fixture()
        f.sessions.account = storedAccount
        f.ownerID = "u1"
        f.server.route("GET", "me", 401, signedOutError)
        let controller = f.controller()
        await controller.start()
        await controller.settle()
        #expect(controller.state.lostAccount?.email == "a@b.co")
        #expect(SignInModel(controller: controller, email: controller.state.lostAccount?.email ?? "").email == "a@b.co")
    }

    // MARK: - sign up

    @Test func signUpAsksForTheCodeThenSubmitsOnTheSixthDigit() async throws {
        let f = Fixture()
        f.server.route("POST", "signup", 202)
        f.server.route("POST", "signup/verify", 200, meJSON(token: tokenB))
        let controller = f.controller()
        await controller.start()
        let model = SignUpModel(controller: controller)
        model.email = " a@b.co "
        model.password = "correct horse battery"
        await model.submit()
        #expect(model.codeSent)
        #expect(model.address == "a@b.co")
        let step = try #require(model.codeStep)
        // A pasted "123 456" is kept to its digits and submits at once.
        step.codeEdited("123 456")
        await step.settle()
        #expect(controller.state.isSignedIn)
        #expect(try f.server.last("signup/verify").body.contains(#""code":"123456""#))
    }

    @Test func aWeakPasswordIsRefusedWithoutARequest() async {
        let f = Fixture()
        let controller = f.controller()
        await controller.start()
        let model = SignUpModel(controller: controller)
        model.email = "a@b.co"
        model.password = "short"
        await model.submit()
        #expect(model.error == "Choose a password of 10 to 128 characters.")
        #expect(!model.codeSent)
        #expect(f.server.count("signup") == 0)
    }

    @Test func anInvalidEmailIsRefusedBeforeThePassword() async {
        let f = Fixture()
        let controller = f.controller()
        await controller.start()
        let model = SignUpModel(controller: controller)
        model.email = "nope"
        model.password = "short"
        await model.submit()
        #expect(model.error == "That email address does not look right.")
    }

    @Test func aWrongCodeShowsTheMessageAndAnEditedCodeSubmitsAgain() async throws {
        let f = Fixture()
        f.server.route("POST", "signup", 202)
        f.server.route("POST", "signup/verify", 400, #"{"error":"invalid_code"}"#)
        let controller = f.controller()
        await controller.start()
        let model = SignUpModel(controller: controller)
        model.email = "a@b.co"
        model.password = "correct horse battery"
        await model.submit()
        let step = try #require(model.codeStep)
        step.codeEdited("111111")
        await step.settle()
        #expect(step.error == "That code is not right. Check the email and try again.")
        f.server.route("POST", "signup/verify", 200, meJSON(token: tokenB))
        step.codeEdited("1111112") // the seventh digit is dropped: nothing resubmits
        await step.settle()
        #expect(f.server.count("signup/verify") == 1)
        await step.send() // the button
        #expect(controller.state.isSignedIn)
    }

    @Test func theResendRepeatsTheSignUpWithTheSamePassword() async throws {
        let f = Fixture()
        f.server.route("POST", "signup", 202)
        let controller = f.controller()
        await controller.start()
        let model = SignUpModel(controller: controller)
        model.email = "a@b.co"
        model.password = "correct horse battery"
        await model.submit()
        let step = try #require(model.codeStep)
        for _ in 0..<CodeStepModel.resendAfterSeconds { step.tick() }
        await step.sendNew()
        #expect(f.server.count("signup") == 2)
        #expect(try f.server.last("signup").body.contains(#""password":"correct horse battery""#))
    }

    @Test func useADifferentEmailGoesBackToTheForm() async {
        let f = Fixture()
        f.server.route("POST", "signup", 202)
        let controller = f.controller()
        await controller.start()
        let model = SignUpModel(controller: controller)
        model.email = "a@b.co"
        model.password = "correct horse battery"
        await model.submit()
        #expect(model.codeSent)
        model.useDifferentEmail()
        #expect(!model.codeSent)
        #expect(model.codeStep == nil)
        #expect(model.email == "a@b.co", "the form keeps what was typed")
    }

    @Test func anAccountThatExistsIsSaid() async {
        let f = Fixture()
        f.server.route("POST", "signup", 409, #"{"error":"account_exists"}"#)
        let controller = f.controller()
        await controller.start()
        let model = SignUpModel(controller: controller)
        model.email = "a@b.co"
        model.password = "correct horse battery"
        await model.submit()
        #expect(model.error == AuthMessages.forError(.accountExists))
        #expect(!model.codeSent)
    }

    // MARK: - reset

    @Test func resetMailsACodeThenSetsThePasswordAndSignsIn() async throws {
        let f = Fixture()
        f.server.route("POST", "reset", 202)
        f.server.route("POST", "reset/confirm", 200, meJSON(token: tokenB))
        let controller = f.controller()
        await controller.start()
        let model = ResetModel(controller: controller)
        model.email = "a@b.co"
        await model.submit()
        let step = try #require(model.codeStep)
        #expect(step.newPassword)
        step.codeEdited("123456")
        await step.settle()
        #expect(f.server.count("reset/confirm") == 0, "a new password is still to be typed")
        step.password = "a brand new password"
        await step.send()
        #expect(controller.state.isSignedIn)
        #expect(try f.server.last("reset/confirm").body.contains(#""password":"a brand new password""#))
    }

    @Test func anInvalidEmailIsRefusedByTheReset() async {
        let f = Fixture()
        let controller = f.controller()
        await controller.start()
        let model = ResetModel(controller: controller)
        model.email = "nope"
        await model.submit()
        #expect(model.error == "That email address does not look right.")
        #expect(f.server.count("reset") == 0)
    }

    @Test func aRateLimitedResetSaysWhen() async {
        let f = Fixture()
        f.server.route("POST", "reset", 429, #"{"error":"rate_limited"}"#)
        let controller = f.controller()
        await controller.start()
        let model = ResetModel(controller: controller)
        model.email = "a@b.co"
        await model.submit()
        #expect(model.error == AuthMessages.forError(.rateLimited(retryAfterSeconds: nil)))
    }

    // MARK: - the flow

    @Test func navigatingClearsTheNotice() async {
        let f = Fixture()
        f.sessions.loadError = StoreFailure(name: "flow-notice")
        let controller = f.controller()
        await controller.start()
        let flow = AccountFlowModel(controller: controller)
        #expect(controller.notice != nil)
        flow.navigate(.reset)
        #expect(flow.route == .reset)
        #expect(controller.notice == nil)
        flow.navigate(.signIn)
        #expect(flow.route == .signIn)
    }

    @Test func theProvidersAreFetchedOnceAndShownAsButtons() async {
        let f = Fixture()
        f.server.route("GET", "providers", 200, #"{"providers":["github","google"]}"#)
        let controller = f.controller()
        await controller.start()
        let flow = AccountFlowModel(controller: controller)
        #expect(flow.providerSection == .hidden)
        await flow.loadProviders()
        #expect(flow.providerSection == .buttons(["github", "google"]))
    }

    @Test func anUnreachableServerLeavesNoProviderButtons() async {
        let f = Fixture()
        f.server.unreachable("GET", "providers")
        let controller = f.controller()
        await controller.start()
        let flow = AccountFlowModel(controller: controller)
        await flow.loadProviders()
        #expect(flow.providerSection == .hidden)
    }

    @Test func anOlderSystemHidesTheButtonsAndSaysEmailWorks() async {
        let f = Fixture()
        f.server.route("GET", "providers", 200, #"{"providers":["google"]}"#)
        let controller = f.controller(
            configuration: AccountConfiguration(serverURL: URL(string: "https://todopia.app")!),
            supportsHTTPSCallback: false
        )
        await controller.start()
        let flow = AccountFlowModel(controller: controller)
        await flow.loadProviders()
        #expect(flow.providerSection == .needsNewerSystem)
        #expect(AccountStrings.providersNeedNewerSystem.contains("email"))
    }

    @Test func theProviderNames() {
        #expect(providerName("google") == "Google")
        #expect(providerName("github") == "GitHub")
        #expect(providerName("linkedin") == "LinkedIn")
        #expect(providerName("gitlab") == "Gitlab")
        #expect(providerName("") == "")
        #expect(AccountStrings.continueWith(providerName("github")) == "Continue with GitHub")
    }
}
