// The UIKit side of each scene that SwiftUI's `WindowGroup` does not expose: the cold launch's capture link and quick
// action (so the capture screen is the first frame), the warm quick action, the system's appearance (the scene's own
// traits, which a window's theme override does not change), the theme applied to the scene's windows and the window the
// themes' completion moments are drawn in.
import TPDesign
public import UIKit

@MainActor
public final class ShellSceneDelegate: NSObject, UIWindowSceneDelegate {
    /// The process's shell (the system makes this class; `AppDelegate` sets it before any scene connects).
    static weak var shell: AppShell?

    /// The scene's moment window: kept here, since a scene holds its windows weakly.
    private var moments: MomentWindow?

    public func scene(
        _ scene: UIScene,
        willConnectTo session: UISceneSession,
        options connectionOptions: UIScene.ConnectionOptions
    ) {
        guard let shell = Self.shell, let windowScene = scene as? UIWindowScene else { return }
        moments = MomentWindow.install(in: windowScene)
        shell.theme.systemAppearance(dark: windowScene.traitCollection.userInterfaceStyle == .dark)
        windowScene.registerForTraitChanges([UITraitUserInterfaceStyle.self]) { (changed: UIWindowScene, _) in
            Self.shell?.theme.systemAppearance(dark: changed.traitCollection.userInterfaceStyle == .dark)
        }
        if let item = connectionOptions.shortcutItem { shell.performShortcut(type: item.type) }
        // Only the capture link is taken here (before the first frame); SwiftUI's `onOpenURL` gets every link.
        if connectionOptions.urlContexts.contains(where: { DeepLink(url: $0.url) == .capture }) { shell.showCapture() }
    }

    public func windowScene(
        _ windowScene: UIWindowScene,
        performActionFor shortcutItem: UIApplicationShortcutItem,
        completionHandler: @escaping (Bool) -> Void
    ) {
        completionHandler(Self.shell?.performShortcut(type: shortcutItem.type) ?? false)
    }

    public func sceneWillEnterForeground(_ scene: UIScene) {
        Self.shell?.theme.apply(to: [scene])
    }
}
