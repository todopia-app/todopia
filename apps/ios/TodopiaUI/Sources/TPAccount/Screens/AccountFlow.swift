// Port of apps/android/feature/account/src/main/kotlin/com/todopia/feature/account/AccountFlow.kt
// (web/src/lib/features/auth/AuthScreens.svelte)
import Observation
import SwiftUI
import TPDesign

/// Where the signed-out flow is, and the providers the server offers.
@MainActor @Observable
final class AccountFlowModel {
    private(set) var route: AccountRoute = .signIn
    private(set) var providers: [String] = []
    @ObservationIgnored let controller: AccountController

    init(controller: AccountController) {
        self.controller = controller
    }

    var providerSection: ProviderSection {
        ProviderSection(providers: providers, canSignIn: controller.canSignInWithProvider)
    }

    func navigate(_ route: AccountRoute) {
        controller.clearNotice()
        self.route = route
    }

    /// The server's list, fetched once; if it cannot be, email sign-in still works.
    func loadProviders() async {
        do {
            providers = try await controller.providers()
        } catch {
            return // cancelled: the screen went away
        }
    }
}

/// The signed-out screens: Sign in, Sign up (with the code step) and Reset, over the controller's state.
///
/// The host shows it while the state is `.signedOut` or `.sessionLost` (the sign-in then prefills the email and says the
/// session ended); in any other state it draws only the theme's background. Put it under `.dopeTheme(_:)`.
public struct AccountFlow: View {
    let controller: AccountController
    @State private var model: AccountFlowModel
    @Environment(\.dope) private var dope

    public init(controller: AccountController) {
        self.controller = controller
        _model = State(initialValue: AccountFlowModel(controller: controller))
    }

    public var body: some View {
        switch controller.state {
        case .loading, .signedIn:
            dope.colors.background.color.ignoresSafeArea()
        case .signedOut, .sessionLost:
            screens.task { await model.loadProviders() }
        }
    }

    @ViewBuilder private var screens: some View {
        Group {
            switch model.route {
            case .signIn:
                SignInScreen(
                    controller: controller, flow: model, lostSessionEmail: controller.state.lostAccount?.email
                )
            case .signUp:
                SignUpScreen(controller: controller, flow: model)
            case .reset:
                ResetScreen(controller: controller, flow: model)
            }
        }
        .id(model.route)
    }
}
