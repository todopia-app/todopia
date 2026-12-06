// The UIKit side of the process: launch (the notification center's delegate, the shell's start, the refresh task, the
// quick action, the capture intent's handler, the error journal's diagnostics) and the scene configuration. The app
// target adapts it.
public import UIKit
import TPPlatform
import TPWidgetsUI
import UserNotifications

@MainActor
open class AppDelegate: NSObject, UIApplicationDelegate {
    public let shell = AppShell()
    private var diagnostics: DiagnosticsSubscriber?

    open func application(
        _ application: UIApplication,
        didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil
    ) -> Bool {
        ShellSceneDelegate.shell = shell
        // Before launch ends: a tap or an action that launched the app is delivered only to a delegate set by then. The
        // center holds it weakly; the shell keeps it.
        UNUserNotificationCenter.current().delegate = shell.notificationRelay
        // Before launch ends (BGTaskScheduler's rule); a background launch for the task runs this too.
        shell.registerRefresh()
        shell.start()
        QuickActions.register(on: application)
        // "New task" from the control, Siri or Shortcuts (`OpenCaptureIntent`): a request before this waits for it.
        CaptureLaunch.install { [weak shell] in shell?.showCapture() }
        if let journal = shell.journal {
            let subscriber = DiagnosticsSubscriber(journal: journal)
            subscriber.start()
            diagnostics = subscriber
        }
        return true
    }

    open func application(
        _ application: UIApplication,
        configurationForConnecting connectingSceneSession: UISceneSession,
        options: UIScene.ConnectionOptions
    ) -> UISceneConfiguration {
        let configuration = UISceneConfiguration(name: nil, sessionRole: connectingSceneSession.role)
        configuration.delegateClass = ShellSceneDelegate.self
        return configuration
    }
}
