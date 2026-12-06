// The app icon's home-screen quick action (spec §9): "New task" opens the capture screen. Registered dynamically at
// launch (a static `UIApplicationShortcutItems` entry would need the Info.plist, which this round does not own).
public import UIKit

public enum QuickActions {
    /// The "New task" item's type.
    public static let newTask = "com.todopia.app.new-task"

    /// The items the icon offers.
    public static var items: [UIApplicationShortcutItem] {
        [
            UIApplicationShortcutItem(
                type: newTask,
                localizedTitle: String(localized: "New task"),
                localizedSubtitle: nil,
                icon: UIApplicationShortcutIcon(systemImageName: "square.and.pencil"),
                userInfo: nil
            ),
        ]
    }

    /// Sets the icon's items (only when they differ: the system persists them).
    @MainActor
    public static func register(on application: UIApplication) {
        let types = application.shortcutItems?.map(\.type) ?? []
        if types != items.map(\.type) { application.shortcutItems = items }
    }
}
