// Port of apps/android/feature/account/src/main/kotlin/com/todopia/feature/account/ProviderButtons.kt
// (web/src/lib/features/auth/ProviderButtons.svelte)
import SwiftUI
import TPDesign

/// The provider's display name (`providerName` of web/src/lib/commands).
nonisolated func providerName(_ provider: String) -> String {
    switch provider {
    case "google": "Google"
    case "github": "GitHub"
    case "linkedin": "LinkedIn"
    default: provider.prefix(1).uppercased() + provider.dropFirst()
    }
}

/// What the sign-in and sign-up screens show under their form.
nonisolated enum ProviderSection: Equatable, Sendable {
    /// No provider is enabled (or the server could not be reached): email sign-in still works.
    case hidden
    case buttons([String])
    /// Providers exist but this system cannot receive their redirect (ADR 0047 section 1): the buttons are hidden and the
    /// screen says email sign-in is available.
    case needsNewerSystem

    init(providers: [String], canSignIn: Bool) {
        if providers.isEmpty {
            self = .hidden
        } else if canSignIn {
            self = .buttons(providers)
        } else {
            self = .needsNewerSystem
        }
    }
}

/// "or", then one plain text button per sign-in provider the server has enabled. Nothing when there are none.
struct ProviderButtons: View {
    let section: ProviderSection
    let disabled: Bool
    let onProvider: (String) -> Void

    var body: some View {
        switch section {
        case .hidden:
            EmptyView()
        case .buttons(let providers):
            VStack(alignment: .leading, spacing: 8) {
                Hint(AccountStrings.or).frame(maxWidth: .infinity).accessibilityHidden(true)
                ForEach(providers, id: \.self) { provider in
                    AccountButton(title: AccountStrings.continueWith(providerName(provider)), kind: .secondary) {
                        onProvider(provider)
                    }
                    .disabled(disabled)
                }
            }
        case .needsNewerSystem:
            Hint(AccountStrings.providersNeedNewerSystem)
        }
    }
}
