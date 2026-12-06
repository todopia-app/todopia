// The app's App Intents: the ones compiled in TPWidgetsUI (shared with the widget extension, so an intent that opens
// the app runs in the app) and the App Shortcuts that Siri, Spotlight and the Action button offer (spec §9).
import AppIntents
import TPWidgetsUI

/// "Add a task in todopia" (asks for the title, adds it without opening the app) and "New task in todopia" (opens the
/// capture screen).
struct TodopiaShortcuts: AppShortcutsProvider {
    static var appShortcuts: [AppShortcut] {
        AppShortcut(
            intent: AddTaskIntent(),
            phrases: [
                "Add a task in \(.applicationName)",
                "Add a task to \(.applicationName)",
                "Add to \(.applicationName)",
            ],
            shortTitle: "Add a task",
            systemImageName: "plus.circle"
        )
        AppShortcut(
            intent: OpenCaptureIntent(),
            phrases: [
                "New task in \(.applicationName)",
                "Create a task in \(.applicationName)",
            ],
            shortTitle: "New task",
            systemImageName: "square.and.pencil"
        )
    }

    static let shortcutTileColor: ShortcutTileColor = .grayGreen
}
