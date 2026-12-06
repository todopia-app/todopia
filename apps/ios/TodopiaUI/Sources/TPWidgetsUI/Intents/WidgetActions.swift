// What the widgets' App Intents do to the App Group (ADR 0047 §8–9), apart from the intents so tests run them on a
// directory of their own. Nothing here reads the store: an action is a line for the app to drain, an optimistic
// rewrite of the snapshot, or a page offset.
public import Foundation
import TPCore
public import TPShared

/// A widget action could not be written.
public nonisolated enum WidgetActionError: Error, Equatable, CustomLocalizedStringResourceConvertible {
    /// The process has no App Group container.
    case noContainer

    public var localizedStringResource: LocalizedStringResource {
        switch self {
        case .noContainer: "todopia could not save this. Open the app and try again."
        }
    }
}

public nonisolated enum WidgetActions {
    /// The fault seam's area for an optimistic snapshot rewrite that failed (the queued action still lands).
    static let snapshotArea = "widgets.snapshot.setState"

    /// Completes (`complete`) or reopens a task, or one occurrence of a repeating one: appends the action for the app
    /// first (the durable part), then shows it in the snapshot at once. `anchor` is the day a repeating task was shown
    /// on (`ActionEntry.anchor`). A failed snapshot rewrite is reported, not thrown: the app redraws the widgets when it
    /// drains the action.
    public static func toggle(
        taskId: String, occurrence: String?, complete: Bool, anchor: String? = nil, in group: AppGroup?,
        now: Date = Date()
    ) throws {
        guard let group else { throw WidgetActionError.noContainer }
        let entry = ActionEntry(
            id: Ids.uuidv7(nowMs: now.epochMillis), kind: complete ? .complete : .reopen, task: taskId,
            occ: occurrence, at: now.epochMillis, anchor: anchor
        )
        try group.actionQueue.append(entry)
        do {
            try group.snapshotStore.setState(complete ? .done : .open, taskId: taskId, occurrence: occurrence)
        } catch {
            Faults.report(area: snapshotArea, error: error)
        }
    }

    /// The paging state's key of the Calendar widget in `family` (every instance of a family pages together).
    public static func calendarPageKey(family: String) -> String {
        WidgetKinds.calendar + "." + family
    }

    /// The Calendar widget's days chip: every Calendar widget of `family` shows `days` (1–7) from now on.
    public static func setDays(family: String, days: Int, in group: AppGroup?) throws {
        guard let group else { throw WidgetActionError.noContainer }
        try group.widgetStateStore.setDays(max(1, min(CalendarLayout.maxDays, days)), for: calendarPageKey(family: family))
    }

    /// Pages the Calendar widget of `family` by `step` days (0: back to today), kept inside the snapshot's window for
    /// `dayCount` days. Returns the new offset.
    @discardableResult
    public static func page(
        family: String, step: Int, dayCount: Int, in group: AppGroup?, now: Date = Date()
    ) throws -> Int {
        guard let group else { throw WidgetActionError.noContainer }
        let data = WidgetData.load(from: group)
        let today = localDay(now, data.zone)
        let key = calendarPageKey(family: family)
        let range = CalendarLayout.offsetRange(
            today: today, dayCount: max(1, min(CalendarLayout.maxDays, dayCount)), snapshot: data.snapshot
        )
        let current = group.widgetStateStore.offset(key, today: today)
        let next = CalendarLayout.pagedOffset(current: current, step: step, range: range)
        try group.widgetStateStore.setOffset(next, for: key, today: today)
        return next
    }

    /// Appends a task typed into Siri, Shortcuts or a capture surface to the capture queue; returns the cleaned title.
    /// An empty title is refused (`nil`, nothing written).
    @discardableResult
    public static func capture(_ raw: String, in group: AppGroup?, now: Date = Date()) throws -> String? {
        let title = CaptureTitle.clean(raw)
        guard !title.isEmpty else { return nil }
        guard let group else { throw WidgetActionError.noContainer }
        try group.captureQueue.append(
            CaptureEntry(id: Ids.uuidv7(nowMs: now.epochMillis), at: now.epochMillis, title: title)
        )
        return title
    }
}
