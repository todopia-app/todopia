// Port of apps/android/feature/account/src/main/kotlin/com/todopia/feature/account/ResetScreen.kt
// (web/src/lib/features/auth/Reset.svelte)
import Observation
import SwiftUI
import TPAuth

/// Reset the password: the email, then the mailed code with the new password, which also signs in.
@MainActor @Observable
final class ResetModel {
    var email = ""
    /// The code step, once the code was sent.
    private(set) var codeStep: CodeStepModel?
    private(set) var busy = false
    private(set) var error: String?

    @ObservationIgnored private let controller: AccountController

    init(controller: AccountController) {
        self.controller = controller
    }

    var address: String { AuthInput.normalizeEmail(email) }

    func submit() async {
        if busy { return }
        guard AuthInput.isValidEmail(address) else {
            error = AuthMessages.forError(.invalidEmail)
            return
        }
        busy = true
        error = nil
        let result: AuthResult<Void>
        do {
            result = try await controller.requestReset(email: address)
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

    private func makeCodeStep() -> CodeStepModel {
        CodeStepModel(
            newPassword: true,
            submit: { [controller, address] code, password in
                await controller.confirmReset(email: address, code: code, password: password)
            },
            resend: { [controller, address] () async throws(CancellationError) -> AuthResult<Void> in
                try await controller.requestReset(email: address)
            }
        )
    }

    func useDifferentEmail() {
        codeStep = nil
    }
}

struct ResetScreen: View {
    let flow: AccountFlowModel
    @State private var model: ResetModel
    @FocusState private var focus: AccountField?

    init(controller: AccountController, flow: AccountFlowModel) {
        self.flow = flow
        _model = State(initialValue: ResetModel(controller: controller))
    }

    var body: some View {
        AccountPage {
            Brand()
            FormTitle(AccountStrings.resetTitle)
            if let codeStep = model.codeStep {
                CodeStep(
                    intro: AccountStrings.codeIntro(model.address),
                    submitTitle: AccountStrings.setPassword,
                    model: codeStep,
                    onBack: { model.useDifferentEmail() }
                )
            } else {
                LabeledField(
                    label: AccountStrings.email,
                    text: $model.email,
                    id: .email,
                    focus: $focus,
                    keyboard: .emailAddress,
                    contentType: .emailAddress,
                    submitLabel: .done,
                    onSubmit: submit
                )
                ErrorText(model.error)
                AccountButton(title: AccountStrings.sendCode, busy: model.busy, action: submit)
                TextLink(title: AccountStrings.backToSignIn) { flow.navigate(.signIn) }
            }
        }
        .defaultFocus($focus, .email)
    }

    private func submit() {
        Task { await model.submit() }
    }
}
