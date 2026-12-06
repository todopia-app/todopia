// The app's entry point. Everything else is in TodopiaUI's TPAppShell (the composition root, ADR 0047): this file
// only hands the process to it, and the app's scene phase (active while any scene is) to the shell's lifecycle.
import SwiftUI
import TPAppShell

@main
struct TodopiaApp: App {
    @UIApplicationDelegateAdaptor(AppDelegate.self) private var appDelegate
    @Environment(\.scenePhase) private var scenePhase

    var body: some Scene {
        WindowGroup {
            AppRoot(shell: appDelegate.shell)
        }
        .onChange(of: scenePhase) { _, phase in
            appDelegate.shell.scenePhaseChanged(phase)
        }
    }
}
