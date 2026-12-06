// Port of apps/android/feature/account/src/main/kotlin/com/todopia/feature/account/SignInScreen.kt
// (web/src/lib/features/auth/SignIn.svelte)
import Observation
import SwiftUI
import TPAuth

/// Sign in: the form's state and rules.
@MainActor @Observable
final class SignInModel {
    var email: String
    var password = ""
    private(set) var busy = false
    private(set) var error: String?

    @ObservationIgnored private let controller: AccountController

    /// `email` prefills the field (a lost session's account).
    init(controller: AccountController, email: String = "") {
        self.controller = controller
        self.email = email
    }

    func submit() async {
        if busy { return }
        let address = AuthInput.normalizeEmail(email)
        guard AuthInput.isValidEmail(address) else {
            error = AuthMessages.forError(.invalidEmail)
            return
        }
        guard !password.isEmpty else {
            error = AccountStrings.enterPassword
            return
        }
        busy = true
        error = nil
        let result = await controller.signIn(email: address, password: password)
        busy = false
        if case .failure(let failure) = result { error = AuthMessages.forError(failure) }
    }
}

/// Sign in: email, password, the provider buttons, and the links to sign-up and reset. A failed OAuth sign-in's notice is
/// shown above the form; `lostSessionEmail` is set when the session ended and prefills the email.
struct SignInScreen: View {
    let controller: AccountController
    let flow: AccountFlowModel
    let lostSessionEmail: String?
    @State private var model: SignInModel
    @FocusState private var focus: AccountField?

    init(controller: AccountController, flow: AccountFlowModel, lostSessionEmail: String?) {
        self.controller = controller
        self.flow = flow
        self.lostSessionEmail = lostSessionEmail
        _model = State(initialValue: SignInModel(controller: controller, email: lostSessionEmail ?? ""))
    }

    var body: some View {
        AccountPage {
            Brand()
            FormTitle(AccountStrings.signInTitle)
            ErrorText(controller.notice)
            if lostSessionEmail != nil { Hint(AccountStrings.sessionLost) }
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
                label: AccountStrings.password,
                text: $model.password,
                id: .password,
                focus: $focus,
                onSubmit: submit
            )
            ErrorText(model.error)
            AccountButton(title: AccountStrings.signIn, busy: model.busy, action: submit)
            HStack {
                TextLink(title: AccountStrings.forgotPassword) { flow.navigate(.reset) }
                Spacer(minLength: 16)
                TextLink(title: AccountStrings.createLink) { flow.navigate(.signUp) }
            }
            ProviderButtons(section: flow.providerSection, disabled: controller.isSigningInWithProvider) { provider in
                Task { await controller.signInWithProvider(provider) }
            }
        }
        .defaultFocus($focus, (lostSessionEmail ?? "").isEmpty ? .email : .password)
    }

    private func submit() {
        Task { await model.submit() }
    }
}
