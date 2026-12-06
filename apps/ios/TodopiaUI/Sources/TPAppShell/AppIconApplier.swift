// The home-screen icon follows the synced style and theme choice (app icons spec 2026-11-29 §5, "iOS"; Android's
// `AppIconSwitcher`): the settings row names the icon (`appIconName`), `AppIconPlan` decides when to ask, and the
// system (`AlternateIcons`) changes it while the app is active, with its own alert.
import Foundation
import TPCore
import TPModel
import TPPlatform
import TPProto

/// The system refused to change the icon.
struct AppIconChangeFailed: Error, CustomStringConvertible {
    let alternateName: String?
    let underlying: any Error

    var description: String { "setting the icon \(alternateName ?? "primary") failed: \(underlying)" }
}

/// Main actor, as the shell. Signed out (no settings row) the icon stays as it is.
@MainActor
final class AppIconApplier {
    private let icons: any AlternateIcons
    private(set) var plan = AppIconPlan()
    /// The request with the system (tests await it).
    private(set) var work: Task<Void, Never>?

    init(icons: any AlternateIcons) { self.icons = icons }

    /// The settings row changed (or the store hydrated); nil (no row yet) keeps the icon.
    func settingsChanged(_ settings: PbUserSettings?) {
        guard let settings else { return }
        let p = preferences(settings, .current)
        plan.want(appIconName(style: p.appIcon, theme: p.theme.theme, themeLight: p.theme.light))
        pump()
    }

    /// The app's phase: iOS changes the icon only while it is active; an activation retries a failed change.
    func phaseChanged(_ phase: AppPhase) {
        plan.setActive(phase == .active)
        pump()
    }

    private func pump() {
        guard icons.supportsAlternateIcons, let request = plan.next(current: icons.alternateIconName) else { return }
        let icons = icons
        work = Task { [weak self] in
            var succeeded = true
            do {
                try await icons.setAlternateIconName(request.alternateName)
            } catch {
                succeeded = false
                Faults.report(
                    area: "shell.appIcon",
                    error: AppIconChangeFailed(alternateName: request.alternateName, underlying: error)
                )
            }
            guard let self else { return }
            self.plan.finished(succeeded: succeeded)
            self.pump() // a wish that arrived while this one was with the system
        }
    }
}
