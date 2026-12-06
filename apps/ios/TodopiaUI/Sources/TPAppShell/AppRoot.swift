// The root view of every scene: the capture screen goes over everything (its first frame on a capture launch, before
// the account is known); otherwise the account decides what shows. The theme is the synced choice resolved with the
// system's appearance, from the device's mirror until the store hydrates.
public import SwiftUI
import TPAccount
import TPCapture
import TPDesign

public struct AppRoot: View {
    @Bindable var shell: AppShell

    public init(shell: AppShell) { self.shell = shell }

    public var body: some View {
        let theme = shell.theme.resolved
        root
            .dopeTheme(theme)
            .preferredColorScheme(theme.scheme.colorScheme)
            .tint(theme.tokens.colors.brand.color)
            .task { shell.start() } // the app delegate started it already; a host without one (a preview) starts here
            .onOpenURL { url in
                if !shell.open(url) { _ = shell.account.handleRedirectIfOurs(url) }
            }
            .onChange(of: theme, initial: true) {
                shell.theme.apply(to: UIApplication.shared.connectedScenes)
            }
            .overlay(alignment: .topLeading) {
                if shell.isFixture { ThemeMarker(theme: theme) }
            }
    }

    @ViewBuilder private var root: some View {
        if shell.router.capturing, let model = shell.captureModel {
            CaptureView(model: model) { shell.closeCapture() }
                .accessibilityElement(children: .contain)
                .accessibilityIdentifier("capture")
        } else {
            content
        }
    }

    @ViewBuilder private var content: some View {
        switch shell.account.state {
        case .loading:
            LaunchBackground()
        case .signedOut, .sessionLost:
            AccountFlow(controller: shell.account)
        case .signedIn:
            MainShell(shell: shell)
        }
    }
}

/// The fixture's theme on screen as an accessibility value (`shell.theme`), for the UI tests to read instead of pixels.
/// Only in a fixture run: a VoiceOver user never meets it.
private struct ThemeMarker: View {
    let theme: ThemeID

    var body: some View {
        Text(verbatim: theme.id)
            .font(.system(size: 1))
            .frame(width: 1, height: 1)
            .opacity(0.02)
            .allowsHitTesting(false)
            .accessibilityLabel(Text(verbatim: "Theme"))
            .accessibilityValue(Text(verbatim: theme.id))
            .accessibilityIdentifier("shell.theme")
    }
}

/// The frame before the account is known (a Keychain read off the main actor): the theme's background, nothing else.
private struct LaunchBackground: View {
    @Environment(\.dope) private var dope

    var body: some View {
        dope.colors.background.color.ignoresSafeArea()
    }
}

extension AccountController {
    /// Hands an OAuth return the system routed to the app (a universal link) to the account flow.
    func handleRedirectIfOurs(_ url: URL) -> Bool {
        Task { await handleRedirect(url) }
        return true
    }
}
