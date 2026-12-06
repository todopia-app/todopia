// Port of apps/android/feature/account/src/test/kotlin/com/todopia/feature/account/CodeStepTest.kt, on the model (the
// view is a thin skin over it; AccountViewsTests renders it).
import Foundation
import TPAuth
import Testing

@testable import TPAccount

@MainActor
private final class StepProbe {
    var submitted: [[String]] = []
    var resends = 0
    var submitResult: AuthResult<Void> = .failure(.invalidCode)
    var resendResult: AuthResult<Void> = .success(())
    var resendCancelled = false

    func model(newPassword: Bool = false, danger: Bool = false, resendAfter: Int = 3) -> CodeStepModel {
        CodeStepModel(
            newPassword: newPassword, danger: danger, resendAfterSeconds: resendAfter,
            submit: { [self] code, password in
                submitted.append([code, password])
                return submitResult
            },
            resend: { [self] () async throws(CancellationError) -> AuthResult<Void> in
                resends += 1
                if resendCancelled { throw CancellationError() }
                return resendResult
            }
        )
    }
}

struct CodeStepModelTests {
    private func cooldown(_ model: CodeStepModel, _ seconds: Int) {
        for _ in 0..<seconds { model.tick() }
    }

    @Test func resendIsDisabledUntilTheCooldownPasses() {
        let model = StepProbe().model()
        #expect(!model.canResend)
        #expect(model.secondsLeft == 3)
        cooldown(model, 2)
        #expect(model.secondsLeft == 1)
        #expect(model.isCoolingDown)
        cooldown(model, 1)
        #expect(model.canResend)
        model.tick() // never below zero
        #expect(model.secondsLeft == 0)
    }

    @Test func aResendRestartsTheCooldownAndSaysSo() async {
        let probe = StepProbe()
        let model = probe.model()
        await model.sendNew() // refused while cooling down
        #expect(probe.resends == 0)
        cooldown(model, 3)
        await model.sendNew()
        #expect(probe.resends == 1)
        #expect(model.info == AccountStrings.codeResent)
        #expect(!model.canResend)
        #expect(model.secondsLeft == 3)
    }

    @Test func aRateLimitedResendWaitsForTheServersRetryAfter() async {
        let probe = StepProbe()
        probe.resendResult = .failure(.rateLimited(retryAfterSeconds: 30))
        let model = probe.model()
        cooldown(model, 3)
        await model.sendNew()
        #expect(model.error == "Too many attempts. Try again in 30 seconds.")
        #expect(model.secondsLeft == 30)
    }

    @Test func aRateLimitWithoutAnAdviceKeepsTheCooldownAsIs() async {
        let probe = StepProbe()
        probe.resendResult = .failure(.rateLimited(retryAfterSeconds: nil))
        let model = probe.model()
        cooldown(model, 3)
        await model.sendNew()
        #expect(model.secondsLeft == 0)
        #expect(model.error == AuthMessages.forError(.rateLimited(retryAfterSeconds: nil)))
    }

    @Test func aResendTheScreenWentAwayFromLeavesNoTrace() async {
        let probe = StepProbe()
        probe.resendCancelled = true
        let model = probe.model()
        cooldown(model, 3)
        await model.sendNew()
        #expect(!model.busy)
        #expect(model.error == nil)
        #expect(model.info == nil)
    }

    @Test func theSixthDigitSubmitsOnceAndASeventhDoesNotSubmitAgain() async {
        let probe = StepProbe()
        let model = probe.model()
        #expect(model.codeEdited("12345") == "12345")
        await model.settle()
        #expect(probe.submitted.isEmpty)
        #expect(model.codeEdited("123 456") == "123456", "a pasted code is kept to its digits")
        await model.settle()
        #expect(probe.submitted == [["123456", ""]])
        #expect(model.error == AuthMessages.forError(.invalidCode)) // the fake refused it
        // A seventh digit is dropped: the code is unchanged, nothing resubmits.
        #expect(model.codeEdited("1234567") == "123456")
        await model.settle()
        #expect(probe.submitted.count == 1)
        // An edited code submits again.
        #expect(model.codeEdited("12345") == "12345")
        #expect(model.codeEdited("654321") == "654321")
        await model.settle()
        #expect(probe.submitted.count == 2)
    }

    @Test func theCodeFieldKeepsAsciiDigitsOnly() {
        let model = StepProbe().model(danger: true)
        #expect(model.codeEdited("a1-2 b3٤٥٦") == "123")
        #expect(model.code == "123")
    }

    @Test func aDangerousStepDoesNotSubmitOnTheSixthDigit() async {
        let probe = StepProbe()
        let model = probe.model(danger: true)
        model.codeEdited("123456")
        await model.settle()
        #expect(probe.submitted.isEmpty)
        await model.send()
        #expect(probe.submitted == [["123456", ""]])
    }

    @Test func aStepThatAsksForAPasswordDoesNotSubmitOnTheSixthDigitEither() async {
        let probe = StepProbe()
        let model = probe.model(newPassword: true)
        model.codeEdited("123456")
        await model.settle()
        #expect(probe.submitted.isEmpty)
    }

    @Test func anIncompleteCodeIsRefusedWithoutASubmit() async {
        let probe = StepProbe()
        let model = probe.model(danger: true)
        model.codeEdited("12")
        await model.send()
        #expect(model.error == "That code is not right. Check the email and try again.")
        #expect(probe.submitted.isEmpty)
    }

    @Test func aNewPasswordIsCheckedBeforeSubmitting() async {
        let probe = StepProbe()
        let model = probe.model(newPassword: true)
        model.codeEdited("123456")
        model.password = "short"
        await model.send()
        #expect(model.error == "Choose a password of 10 to 128 characters.")
        #expect(probe.submitted.isEmpty)
        model.password = "a brand new password"
        await model.send()
        #expect(probe.submitted == [["123456", "a brand new password"]])
    }

    @Test func aFailureShowsItsSentenceAndASuccessLeavesTheScreenToTheCaller() async {
        let probe = StepProbe()
        probe.submitResult = .failure(.codeExpired)
        let model = probe.model(danger: true)
        model.codeEdited("123456")
        await model.send()
        #expect(model.error == AuthMessages.forError(.codeExpired))
        #expect(!model.busy)
        probe.submitResult = .success(())
        await model.send()
        #expect(model.error == nil)
        #expect(!model.busy)
    }

    @Test func aSendWhileBusyIsIgnored() async {
        let probe = StepProbe()
        let held = Latch()
        let model = CodeStepModel(
            danger: true,
            submit: { _, _ in
                probe.submitted.append(["x"])
                await held.wait()
                return .success(())
            },
            resend: { .success(()) }
        )
        model.codeEdited("123456")
        let first = Task { await model.send() }
        await waitUntil("the first send") { model.busy }
        await model.send()
        #expect(probe.submitted.count == 1)
        held.open()
        await first.value
    }
}
