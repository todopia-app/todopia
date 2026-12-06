// The undo surface of a signed-in screen (Android's MainShell.kt `SnackbarHost` at the shell's root; the iOS idioms of
// undo: `⌘Z` / `⇧⌘Z` and shake with the system's "Undo <action>" question). Mounted once, at the shell's root.
import Combine
public import SwiftUI
import TPCommands
import TPDesign

/// The shake gesture, as the app's windows report it (TPAppShell posts it from `UIWindow.motionEnded`: a SwiftUI view
/// never receives motion events).
public enum ShakeGesture {
    public static let notification = Notification.Name("tp.shake")
}

extension View {
    /// The command host's snackbar over this view, `bottomInset` above its bottom edge (the tab bar's height), the undo
    /// key commands and shake to undo.
    public func undoSurface(_ host: CommandHost, bottomInset: CGFloat) -> some View {
        modifier(UndoSurface(host: host, bottomInset: bottomInset))
    }
}

struct UndoSurface: ViewModifier {
    let host: CommandHost
    let bottomInset: CGFloat
    @State private var asking = false

    func body(content: Content) -> some View {
        let runner = host.runner
        content
            .overlay(alignment: .bottom) {
                SnackbarHost(state: host.snackbar)
                    .padding(.bottom, bottomInset + 8)
                    .ignoresSafeArea(.container, edges: .bottom)
            }
            .background { UndoKeys(host: host) }
            .onReceive(NotificationCenter.default.publisher(for: ShakeGesture.notification)) { _ in
                // As the system: a shake with nothing to undo or redo asks nothing.
                if runner.canUndo || runner.canRedo { asking = true }
            }
            .alert(UndoQuestion.title(runner), isPresented: $asking) {
                if runner.canUndo {
                    Button(String(localized: "Undo")) { host.undo() }
                }
                if runner.canRedo {
                    Button(String(localized: "Redo")) { host.redo() }
                }
                Button(String(localized: "Cancel"), role: .cancel) {}
            }
    }
}

/// The shake question's title: "Undo Complete" (the command at the top of the history), else "Redo".
enum UndoQuestion {
    @MainActor
    static func title(_ runner: Runner) -> String {
        if let label = runner.lastUndoLabel { return String(localized: "Undo \(label.title)") }
        return String(localized: "Redo")
    }
}

/// `⌘Z` and `⇧⌘Z` as key commands (a hardware keyboard; listed in the iPad's ⌘ overlay). Off while there is nothing to
/// undo or redo, and while a text field owns the keys (`suspendsUndoKeys`), so its own typing undo works.
private struct UndoKeys: View {
    let host: CommandHost

    var body: some View {
        let runner = host.runner
        ZStack {
            Button(String(localized: "Undo")) { host.undo() }
                .keyboardShortcut("z", modifiers: .command)
                .disabled(!runner.canUndo || host.suspendsUndoKeys)
            Button(String(localized: "Redo")) { host.redo() }
                .keyboardShortcut("z", modifiers: [.command, .shift])
                .disabled(!runner.canRedo || host.suspendsUndoKeys)
        }
        .frame(width: 0, height: 0)
        .opacity(0)
        .accessibilityHidden(true)
    }
}
