// Port of apps/android/feature/account/src/main/kotlin/com/todopia/feature/account/SignUpScreen.kt
// (web/src/lib/features/auth/SignUp.svelte)
import Observation
import SwiftUI
import TPAuth

/// Create an account: email and password, then the 6-digit code the server mails. The password stays in memory so
/// "Send a new code" can repeat the sign-up request.
@MainActor @Observable
final class SignUpModel {
    var email = ""
    var password = ""
    /// The code step, once the code was sent.
    private(set) var codeStep: CodeStepModel?
    private(set) var busy = false
    private(set) var error: String?

    @ObservationIgnored private let controller: AccountController

    init(controller: AccountController) {
        self.controller = controller
    }

    /// The address the code was sent to.
    var address: String { AuthInput.normalizeEmail(email) }

    func submit() async {
        if busy { return }
        guard AuthInput.isValidEmail(address) else {
            error = AuthMessages.forError(.invalidEmail)
            return
        }
        guard AuthInput.isValidPassword(password) else {
            error = AuthMessages.forError(.weakPassword)
            return
        }
        busy = true
        error = nil
        let result: AuthResult<Void>
        do {
            result = try await controller.signUp(email: address, password: password)
        } catch {
            busy = false // the screen went away mid-call
            return
        }
        busy = false
        switch result {
        case .failure(let failure): error = AuthMessages.forError(failure)
        case .success: codeStep = makeCodeStep()
        }
    }

    var codeSent: Bool { codeStep != nil }

    /// The code step's model: submitting verifies the sign-up, resending repeats it.
    private func makeCodeStep() -> CodeStepModel {
        CodeStepModel(
            submit: { [controller, address] code, _ in await controller.verifySignUp(email: address, code: code) },
            resend: { [controller, address, password] () async throws(CancellationError) -> AuthResult<Void> in
                try await controller.signUp(email: address, password: password)
            }
        )
    }

    func useDifferentEmail() {
        codeStep = nil
    }
}

struct SignUpScreen: View {
    let controller: AccountController
    let flow: AccountFlowModel
    @State private var model: SignUpModel
    @FocusState private var focus: AccountField?

    init(controller: AccountController, flow: AccountFlowModel) {
        self.controller = controller
        self.flow = flow
        _model = State(initialValue: SignUpModel(controller: controller))
    }

    var body: some View {
        AccountPage {
            Brand()
            FormTitle(AccountStrings.createTitle)
            if let codeStep = model.codeStep {
                CodeStep(
                    intro: AccountStrings.codeIntro(model.address),
                    submitTitle: AccountStrings.createAccount,
                    model: codeStep,
                    onBack: { model.useDifferentEmail() }
                )
            } else {
                form
            }
        }
    }

    @ViewBuilder private var form: some View {
        LabeledField(
            label: AccountStrings.email,
            text: $model.email,
            id: .email,
            focus: $focus,
            keyboard: .emailAddress,
            contentType: .username,
            onSubmit: { focus = .password }
        )
        PasswordField(
            label: AccountStrings.passwordNew,
            text: $model.password,
            id: .password,
            focus: $focus,
            isNew: true,
            onSubmit: submit
        )
        ErrorText(model.error)
        AccountButton(title: AccountStrings.sendCode, busy: model.busy, action: submit)
        HStack(spacing: 8) {
            Hint(AccountStrings.alreadyHaveAccount)
            TextLink(title: AccountStrings.signInLink) { flow.navigate(.signIn) }
        }
        ProviderButtons(section: flow.providerSection, disabled: controller.isSigningInWithProvider) { provider in
            Task { await controller.signInWithProvider(provider) }
        }
    }

    private func submit() {
        Task { await model.submit() }
    }
}
