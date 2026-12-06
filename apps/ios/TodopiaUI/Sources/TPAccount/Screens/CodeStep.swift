// Port of apps/android/feature/account/src/main/kotlin/com/todopia/feature/account/CodeStep.kt
// (web/src/lib/widgets/CodeStep.svelte)
import Observation
import SwiftUI
import TPAuth
import TPDesign

/// The state and rules of the 6-digit code step of sign-up, password reset and account deletion.
///
/// The code field takes digits only: a pasted `123 456` becomes `123456`. Unless the step also asks for a new password
/// (`newPassword`) or is destructive (`danger`), the sixth digit submits at once (once per code: a seventh digit changes
/// nothing). "Send a new code" is enabled after `resendAfterSeconds`, and again after a resend or a rate limit's
/// `Retry-After`. `submit` and `resend` return the server's result; a failure shows its sentence, a success is the
/// caller's to act on (the account state changes, so the screen goes away).
@MainActor @Observable
final class CodeStepModel {
    /// Seconds after a code was sent before "Send a new code" is enabled (the server mails one a minute per address).
    static let resendAfterSeconds = 60

    let newPassword: Bool
    let danger: Bool
    let resendAfterSeconds: Int
    private(set) var code = ""
    var password = ""
    private(set) var busy = false
    private(set) var error: String?
    private(set) var info: String?
    private(set) var secondsLeft: Int

    @ObservationIgnored private let submit: @MainActor (_ code: String, _ password: String) async -> AuthResult<Void>
    @ObservationIgnored private let resend: @MainActor () async throws(CancellationError) -> AuthResult<Void>
    @ObservationIgnored private var submittedCode: String?
    @ObservationIgnored private var autoSubmitTask: Task<Void, Never>?

    init(
        newPassword: Bool = false,
        danger: Bool = false,
        resendAfterSeconds: Int = CodeStepModel.resendAfterSeconds,
        submit: @escaping @MainActor (_ code: String, _ password: String) async -> AuthResult<Void>,
        resend: @escaping @MainActor () async throws(CancellationError) -> AuthResult<Void>
    ) {
        self.newPassword = newPassword
        self.danger = danger
        self.resendAfterSeconds = resendAfterSeconds
        self.secondsLeft = resendAfterSeconds
        self.submit = submit
        self.resend = resend
    }

    var autoSubmits: Bool { !newPassword && !danger }

    var canResend: Bool { !busy && secondsLeft == 0 }

    var isCoolingDown: Bool { secondsLeft > 0 }

    /// The field's text changed: keeps the digits (at most six) and returns them for the field to show. The sixth digit
    /// submits when this step submits by itself.
    @discardableResult
    func codeEdited(_ raw: String) -> String {
        let digits = AuthInput.normalizeCode(raw)
        code = digits
        if !AuthInput.isCompleteCode(digits) {
            submittedCode = nil
        } else if autoSubmits, digits != submittedCode {
            submittedCode = digits
            autoSubmitTask = Task { await send() }
        }
        return digits
    }

    /// The submit button (and the auto-submit).
    func send() async {
        if busy { return }
        let digits = AuthInput.normalizeCode(code)
        guard AuthInput.isCompleteCode(digits) else {
            error = AuthMessages.forError(.invalidCode)
            return
        }
        if newPassword, !AuthInput.isValidPassword(password) {
            error = AuthMessages.forError(.weakPassword)
            return
        }
        busy = true
        error = nil
        info = nil
        let result = await submit(digits, password)
        busy = false
        if case .failure(let failure) = result { failed(failure) }
    }

    /// "Send a new code" (ignored while the cooldown runs).
    func sendNew() async {
        if busy || secondsLeft > 0 { return }
        busy = true
        error = nil
        info = nil
        let result: AuthResult<Void>
        do {
            result = try await resend()
        } catch {
            busy = false // the screen went away mid-call
            return
        }
        busy = false
        switch result {
        case .failure(let failure):
            failed(failure)
        case .success:
            info = AccountStrings.codeResent
            secondsLeft = resendAfterSeconds
        }
    }

    /// One second of the cooldown passed.
    func tick() {
        if secondsLeft > 0 { secondsLeft -= 1 }
    }

    private func failed(_ failure: AuthError) {
        error = AuthMessages.forError(failure)
        if case .rateLimited(let seconds?) = failure { secondsLeft = max(secondsLeft, seconds) }
    }

    /// Test hook: waits for the submit the last digit started.
    func settle() async {
        await autoSubmitTask?.value
    }
}

/// The code step's view over its model: the code field (the system offers the code from a message), a new-password field
/// when asked, the submit button and the resend and back links.
struct CodeStep: View {
    let intro: String
    let submitTitle: String
    let model: CodeStepModel
    var backTitle: String = AccountStrings.useDifferentEmail
    var onBack: (() -> Void)?

    @State private var field = ""
    @FocusState private var focus: AccountField?

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            Hint(intro)
            LabeledField(
                label: AccountStrings.code,
                text: $field,
                id: .code,
                focus: $focus,
                keyboard: .numberPad,
                contentType: .oneTimeCode,
                submitLabel: model.newPassword ? .next : .done,
                onSubmit: submitFromKeyboard
            )
            if model.newPassword {
                PasswordField(
                    label: AccountStrings.passwordNewReset,
                    text: Binding(get: { model.password }, set: { model.password = $0 }),
                    id: .newPassword,
                    focus: $focus,
                    isNew: true,
                    onSubmit: { Task { await model.send() } }
                )
            }
            ErrorText(model.error)
            StatusText(model.info)
            AccountButton(
                title: submitTitle,
                kind: model.danger ? .danger : .primary,
                busy: model.busy
            ) { Task { await model.send() } }
            // Stacked: on a phone the two links do not fit one line in every language.
            VStack(alignment: .leading, spacing: 4) {
                resendLink
                if let onBack { TextLink(title: backTitle, action: onBack) }
            }
        }
        .onChange(of: field) { _, raw in
            let digits = model.codeEdited(raw)
            if digits != raw { field = digits }
        }
        .task(id: model.isCoolingDown) { await countDown() }
        .defaultFocus($focus, .code)
    }

    @ViewBuilder private var resendLink: some View {
        let title = model.isCoolingDown ? AccountStrings.resendIn(model.secondsLeft) : AccountStrings.resend
        TextLink(title: title) { Task { await model.sendNew() } }
            .disabled(!model.canResend)
            .opacity(model.canResend ? 1 : DopeMetrics.disabledOpacity)
    }

    private func submitFromKeyboard() {
        if model.newPassword {
            focus = .newPassword
        } else {
            Task { await model.send() }
        }
    }

    private func countDown() async {
        while model.secondsLeft > 0 {
            do {
                try await Task.sleep(for: .seconds(1))
            } catch {
                return // the view went away
            }
            model.tick()
        }
    }
}
