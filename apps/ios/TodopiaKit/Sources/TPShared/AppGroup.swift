// Where the app and its extensions meet: the App Group container (ADR 0047 §8–9).
public import Foundation

/// The App Group shared by the app and the widget extension, and the files they exchange in it.
public struct AppGroup: Sendable {
    /// The identifier in both targets' entitlements.
    public static let identifier = "group.com.todopia.app"

    /// The shared directory every file below lives in.
    public let directory: URL

    public init(directory: URL) { self.directory = directory }

    /// The real container; nil when the process lacks the entitlement (a unit-test host).
    public static func container() -> AppGroup? {
        FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: identifier).map {
            AppGroup(directory: $0.appendingPathComponent("Library/Application Support/todopia", isDirectory: true))
        }
    }

    /// Tasks typed into the capture surfaces, drained by the app into Inbox.
    public var captureQueue: LineQueue<CaptureEntry> { LineQueue(directory: directory, name: "capture.queue") }

    /// Checkbox taps of widgets and notification actions, drained by the app into commands.
    public var actionQueue: LineQueue<ActionEntry> { LineQueue(directory: directory, name: "action.queue") }

    /// The widgets' data, written by the app.
    public var snapshotStore: SnapshotStore { SnapshotStore(url: directory.appendingPathComponent("widgets.snapshot")) }

    /// The widgets' own state (how far each widget kind is paged), written by their App Intents.
    public var widgetStateStore: WidgetStateStore {
        WidgetStateStore(url: directory.appendingPathComponent("widgets.state"))
    }
}
