// The home-screen icon follows the synced style and theme (app icons spec 2026-11-29 §5, "iOS"): the applier asks the
// system only while active and only for a change, reports a refusal and tries it again on the next activation; the
// shell feeds it the session's settings and the scene phase. The decision itself is `AppIconPlan` (TPModelTests).
import Foundation
import Testing
import TPCore
import TPPlatform
import TPProto
@testable import TPAppShell

/// The system's alternate icons, in memory: every request is recorded; `refusals` makes the next ones throw.
@MainActor
final class FakeAlternateIcons: AlternateIcons {
    var supportsAlternateIcons = true
    private(set) var alternateIconName: String?
    private(set) var requests: [String?] = []
    var refusals = 0

    init(current: String? = nil) { alternateIconName = current }

    func setAlternateIconName(_ name: String?) async throws {
        requests.append(name)
        if refusals > 0 {
            refusals -= 1
            throw IconRefused()
        }
        alternateIconName = name
    }
}

struct IconRefused: Error {}

/// What `Faults.report` receives (installed once for the process; the shell tests have no journal).
nonisolated final class IconFaults: FaultReporter, @unchecked Sendable {
    static let shared: IconFaults = {
        let recorder = IconFaults()
        Faults.install(recorder)
        return recorder
    }()

    private let lock = NSLock()
    private var entries: [(area: String, error: any Error)] = []

    func report(area: String, error: any Error) { lock.withLock { entries.append((area, error)) } }

    var refusals: Int {
        lock.withLock { entries.filter { $0.area == "shell.appIcon" && ($0.error as? AppIconChangeFailed)?.underlying is IconRefused }.count }
    }
}

private func row(_ style: PbAppIcon = .unspecified, theme: String = "", light: String = "") -> PbUserSettings {
    PbUserSettings.with {
        $0.id = "s1"
        $0.appIcon = style
        $0.theme = theme
        $0.themeLight = light
    }
}

@MainActor
@Suite(.serialized)
struct AppIconApplierTests {
    private func settle(_ applier: AppIconApplier) async {
        while let work = applier.work, applier.plan.inFlight != nil { await work.value }
    }

    @Test func aChangedSettingAsksTheSystemForTheThemesIcon() async {
        let icons = FakeAlternateIcons()
        let applier = AppIconApplier(icons: icons)
        applier.phaseChanged(.active)
        applier.settingsChanged(row(.realistic, theme: "paper"))
        await settle(applier)
        #expect(icons.requests == ["AppIcon-real-paper"])
        applier.settingsChanged(row(theme: "", light: "blossom"))
        await settle(applier)
        #expect(icons.requests == ["AppIcon-real-paper", "AppIcon-plastic-sakura"])
        applier.settingsChanged(row(.plastic, theme: "light"))
        await settle(applier)
        #expect(icons.requests.last == .some(nil), "Plastic Default is the primary icon")
    }

    @Test func nothingIsAskedWhenTheIconAlreadyShows() async {
        let icons = FakeAlternateIcons(current: "AppIcon-standard")
        let applier = AppIconApplier(icons: icons)
        applier.phaseChanged(.active)
        applier.settingsChanged(row(.standard, theme: "christmas"))
        applier.settingsChanged(nil)
        await settle(applier)
        let fresh = FakeAlternateIcons()
        let primary = AppIconApplier(icons: fresh)
        primary.phaseChanged(.active)
        primary.settingsChanged(row(theme: "dark"))
        await settle(primary)
        #expect(icons.requests.isEmpty && fresh.requests.isEmpty)
    }

    @Test func aChangeWaitsForTheActivePhase() async {
        let icons = FakeAlternateIcons()
        let applier = AppIconApplier(icons: icons)
        applier.phaseChanged(.background)
        applier.settingsChanged(row(theme: "mint"))
        await settle(applier)
        #expect(icons.requests.isEmpty)
        applier.phaseChanged(.inactive)
        #expect(icons.requests.isEmpty)
        applier.phaseChanged(.active)
        await settle(applier)
        #expect(icons.requests == ["AppIcon-plastic-mint"])
    }

    @Test func aRefusalIsReportedAndTriedAgainOnTheNextActivation() async {
        let faults = IconFaults.shared
        let before = faults.refusals
        let icons = FakeAlternateIcons()
        icons.refusals = 1
        let applier = AppIconApplier(icons: icons)
        applier.phaseChanged(.active)
        applier.settingsChanged(row(theme: "olive"))
        await settle(applier)
        #expect(faults.refusals == before + 1)
        applier.settingsChanged(row(theme: "olive"))
        await settle(applier)
        #expect(icons.requests == ["AppIcon-plastic-olive"], "not retried before an activation")
        applier.phaseChanged(.background)
        applier.phaseChanged(.active)
        await settle(applier)
        #expect(icons.requests == ["AppIcon-plastic-olive", "AppIcon-plastic-olive"])
        #expect(icons.alternateIconName == "AppIcon-plastic-olive")
    }

    @Test func aSystemWithoutAlternateIconsIsLeftAlone() async {
        let icons = FakeAlternateIcons()
        icons.supportsAlternateIcons = false
        let applier = AppIconApplier(icons: icons)
        applier.phaseChanged(.active)
        applier.settingsChanged(row(theme: "forest"))
        await settle(applier)
        #expect(icons.requests.isEmpty)
    }

    @Test func theSessionsSettingsDriveTheIcon() async throws {
        let icons = FakeAlternateIcons()
        let rig = try ShellRig(icons: icons)
        defer { rig.remove() }
        rig.http.snapshot = PbSnapshot.with {
            $0.syncID = 1
            $0.userSettings = [PbUserSettings.with {
                $0.id = Ids.uuidv7()
                $0.userID = userA
                $0.appIcon = .realistic
                $0.theme = "midnight"
            }]
        }
        await rig.launch()
        rig.shell.phaseChanged(.active)
        try await rig.connect()
        #expect(await eventually(rig) { icons.requests == ["AppIcon-real-midnight"] })
    }
}
