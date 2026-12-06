// The App Intents of the widgets, the control and Siri / Shortcuts (spec §8–9). They live in this package so that both
// the widget extension (which runs the widgets' buttons) and the app (which runs what opens it) carry them. Xcode merges
// them into each target's own metadata; no target may list them through an `AppIntentsPackage` (iOS 26 then registers
// none of the bundle's intents: scripts/ios-intents-metadata.py).
public import AppIntents
public import Foundation
import TPCore
public import TPShared
import WidgetKit

// MARK: Toggle

/// A widget checkbox: completes or reopens a task (or one occurrence) in place.
///
/// Authentication: it changes the user's data, so a locked device (StandBy) asks for the unlock first.
public struct ToggleTaskIntent: AppIntent {
    public static let title: LocalizedStringResource = "Complete a task"
    public static let description = IntentDescription("Completes or reopens a task shown in a widget.")
    public static let isDiscoverable = false
    public static let openAppWhenRun = false
    public static let authenticationPolicy: IntentAuthenticationPolicy = .requiresAuthentication

    @Parameter(title: "Task") public var taskId: String
    @Parameter(title: "Occurrence") public var occurrence: String?
    @Parameter(title: "Complete") public var complete: Bool
    /// The day (`YYYY-MM-DD`) the checkbox showed a repeating task on: `ActionEntry.anchor`.
    @Parameter(title: "Day") public var anchor: String?

    public init() {}

    public init(taskId: String, occurrence: String?, complete: Bool, anchor: String? = nil) {
        self.taskId = taskId
        self.occurrence = occurrence
        self.complete = complete
        self.anchor = anchor
    }

    /// The checkbox of `item`: a repeating item carries the day it starts on in the snapshot, so the app applies the
    /// action only while the series is still on that day (a series that repeats after completion stays open when
    /// completed; a stale tap must not complete its next occurrence).
    public init(item: WidgetItem, complete: Bool) {
        self.init(
            taskId: item.taskId, occurrence: item.occurrence, complete: complete,
            anchor: item.repeats ? isoOfEpochDay(item.firstDay) : nil
        )
    }

    nonisolated public func perform() async throws -> some IntentResult {
        try WidgetActions.toggle(
            taskId: taskId, occurrence: occurrence, complete: complete, anchor: anchor, in: WidgetsAppGroup.current()
        )
        for kind in WidgetKinds.dataKinds { WidgetCenter.shared.reloadTimelines(ofKind: kind) }
        return .result()
    }
}

// MARK: Page

/// The Calendar widget's ‹ › and Today: moves every Calendar widget of one size by `step` days (0: today).
public struct PageCalendarIntent: AppIntent {
    public static let title: LocalizedStringResource = "Page the calendar widget"
    public static let description = IntentDescription("Shows earlier or later days in the Calendar widget.")
    public static let isDiscoverable = false
    public static let openAppWhenRun = false
    /// Only the widget's own view state changes.
    public static let authenticationPolicy: IntentAuthenticationPolicy = .alwaysAllowed

    @Parameter(title: "Widget size") public var family: String
    @Parameter(title: "Days") public var step: Int
    @Parameter(title: "Days shown") public var dayCount: Int

    public init() {}

    public init(family: String, step: Int, dayCount: Int) {
        self.family = family
        self.step = step
        self.dayCount = dayCount
    }

    nonisolated public func perform() async throws -> some IntentResult {
        try WidgetActions.page(family: family, step: step, dayCount: dayCount, in: WidgetsAppGroup.current())
        WidgetCenter.shared.reloadTimelines(ofKind: WidgetKinds.calendar)
        return .result()
    }
}

// MARK: Days

/// The Calendar widget's days chip (Android's `ACTION_CYCLE_DAYS`): every Calendar widget of one size shows `days`.
public struct SetCalendarDaysIntent: AppIntent {
    public static let title: LocalizedStringResource = "Change the calendar widget's days"
    public static let description = IntentDescription("Sets how many days the Calendar widget shows.")
    public static let isDiscoverable = false
    public static let openAppWhenRun = false
    /// Only the widget's own view state changes.
    public static let authenticationPolicy: IntentAuthenticationPolicy = .alwaysAllowed

    @Parameter(title: "Widget size") public var family: String
    @Parameter(title: "Days") public var days: Int

    public init() {}

    public init(family: String, days: Int) {
        self.family = family
        self.days = days
    }

    nonisolated public func perform() async throws -> some IntentResult {
        try WidgetActions.setDays(family: family, days: days, in: WidgetsAppGroup.current())
        WidgetCenter.shared.reloadTimelines(ofKind: WidgetKinds.calendar)
        return .result()
    }
}

// MARK: Add

/// "Add a task in todopia": appends the title to the capture queue without opening the app (Siri, Shortcuts, the
/// Action button, the lock screen).
///
/// Authentication: `.alwaysAllowed`, deliberately. The intent only appends a line to the capture queue: it reads no
/// user data, shows nothing back but the title just spoken, and cannot change or delete anything; the app turns the line
/// into an Inbox task. Writing a thought down without unlocking is the point of capture (spec §9: "works from the lock
/// screen"); the worst a stranger with the phone can do is add an Inbox task the owner deletes.
public struct AddTaskIntent: AppIntent {
    public static let title: LocalizedStringResource = "Add a task"
    public static let description = IntentDescription("Adds a task to your todopia Inbox without opening the app.")
    public static let openAppWhenRun = false
    public static let authenticationPolicy: IntentAuthenticationPolicy = .alwaysAllowed

    @Parameter(title: "Title", requestValueDialog: "What's the task?")
    public var title: String

    public static var parameterSummary: some ParameterSummary {
        Summary("Add \(\.$title) to the Inbox")
    }

    public init() {}

    public init(title: String) {
        self.title = title
    }

    nonisolated public func perform() async throws -> some IntentResult & ProvidesDialog {
        guard let saved = try WidgetActions.capture(title, in: WidgetsAppGroup.current()) else {
            throw $title.needsValueError("What's the task?")
        }
        return .result(dialog: "Added “\(saved)” to your Inbox.")
    }
}

// MARK: Open capture

/// "New task in todopia", the New task control and the icon's quick action: opens the app at the capture screen. The
/// system launches the app and runs `perform` in it, which hands the request to the shell (`CaptureLaunch`).
public struct OpenCaptureIntent: AppIntent {
    public static let title: LocalizedStringResource = "New task"
    public static let description = IntentDescription("Opens todopia's new task screen.")
    public static let openAppWhenRun = true

    public init() {}

    @MainActor
    public func perform() async throws -> some IntentResult {
        CaptureLaunch.request()
        return .result()
    }
}

/// Where an `OpenCaptureIntent` run in the app process lands: the shell installs a handler that shows the capture
/// screen; a request made before the handler is installed (a cold launch) waits for it.
@MainActor
public enum CaptureLaunch {
    private static var handler: (@MainActor () -> Void)?
    private static var pending = false

    /// The shell's handler; a request that arrived before it runs at once.
    public static func install(_ open: @escaping @MainActor () -> Void) {
        handler = open
        if pending {
            pending = false
            open()
        }
    }

    /// Asks for the capture screen (the intent's `perform`).
    public static func request() {
        if let handler { handler() } else { pending = true }
    }

    /// Whether a request waits for a handler (tests; the shell may also read it at launch).
    public static var hasPendingRequest: Bool { pending }

    /// Tests only: forgets the handler and any pending request.
    public static func resetForTesting() {
        handler = nil
        pending = false
    }
}
