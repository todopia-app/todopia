// Where the signed-in shell is (spec §7.2; Android's ShellNavigation.kt and DeepLinks.kt): the tab, the capture screen
// over everything, the search sheet, the editor above both tabs, the Tasks tab's pushed pages (Settings), the
// calendar's and the Tasks screen's per-device view state, and the deep link the shell has yet to consume.
import Foundation
public import Observation
public import TPCalendar
public import TPCore
public import TPEditor
public import TPModel

/// The tabs of the phone's tab bar.
public enum ShellTab: String, Hashable, Sendable {
    case calendar
    case tasks
}

/// A page pushed on the Tasks tab's navigation stack (Settings, from the Tasks screen's menu).
public enum ShellPage: Hashable, Sendable {
    case settings
}

/// Where a ＋ was pressed: the new task goes on the shown day in Calendar, in the shown list in Tasks.
public enum NewTaskContext: Equatable, Sendable {
    case calendar(day: EpochDay)
    /// `listID` nil: Inbox (the Tasks screen's selection is that feature's).
    case tasks(listID: String?)
}

@Observable
@MainActor
public final class ShellRouter {
    public var tab: ShellTab = .calendar
    /// The capture screen shows instead of everything else (it reads no user data, so it shows before the account is
    /// known and the store hydrates).
    public private(set) var capturing = false
    /// The search sheet is up (both tabs' search button, `⌘F`).
    public var searching = false
    /// The pages pushed on the Tasks tab (Settings).
    public var tasksPath: [ShellPage] = []
    /// What the editor shows; nil while it is closed. A new target while it is open re-targets the sheet.
    public private(set) var editor: EditorTarget?
    /// A task link (a widget, a notification's tap) the shell opens in the editor once the store has hydrated
    /// (`MainShell` consumes it with `consume()`): before that the task is not in the store yet.
    public private(set) var pendingLink: DeepLink?
    /// The calendar's view state, persisted per device (ADR 0011: not synced).
    public private(set) var calendarView: TPCalendar.CalendarViewState
    /// The Tasks screen's view state (grouping, collapsed keys, hide scheduled), persisted per device.
    public private(set) var sidebarView: SidebarView
    /// The hidden night shown open on the calendar (spec 2026-11-30 §2): per device and never kept, so collapsed at
    /// every launch.
    public var calendarNightOpen = false
    /// The last reveal the calendar was asked for ("Show in calendar" of a task the night hides: spec §6).
    public private(set) var calendarReveal: CalendarReveal?

    @ObservationIgnored private let defaults: UserDefaults

    init(defaults: UserDefaults, narrowDevice: Bool) {
        self.defaults = defaults
        calendarView = Self.loadCalendarView(defaults) ?? .initial(narrow: narrowDevice)
        sidebarView = parseSidebarView(defaults.data(forKey: Keys.sidebar).flatMap(StoredValue.object(json:)))
    }

    /// Routes a link: capture over everything, a day on the calendar, a task for the editor; `.open` only brings the
    /// app up.
    public func route(_ link: DeepLink) {
        switch link {
        case .capture:
            capturing = true
        case .open:
            break
        case .day(let day):
            show(day: day)
        case .task:
            pendingLink = link
        }
    }

    /// The calendar tab on `day` (a day link, "Today", the editor's "Show in calendar").
    public func show(day: EpochDay) {
        tab = .calendar
        var view = calendarView
        view.firstDay = TPCalendar.CalendarViewState.clampDay(day)
        setCalendarView(view)
    }

    /// The calendar tab on `day` with `minutes` of it revealed (the editor's "Show in calendar" of a timed task): the
    /// calendar opens a night that hides it (the reveal rule).
    public func show(day: EpochDay, revealing minutes: ClosedRange<Int>) {
        show(day: day)
        calendarReveal = CalendarReveal(
            id: (calendarReveal?.id ?? 0) + 1, day: day, startMin: minutes.lowerBound, endMin: minutes.upperBound
        )
    }

    /// `calendar.toggleNightOpen`'s effect.
    public func toggleCalendarNight() { calendarNightOpen.toggle() }

    /// The calendar shows `span` days (Day 1, 3 days, Week 7; a phone in portrait shows a week as 3 days).
    public func setCalendarSpan(_ span: Int) {
        var view = calendarView
        view.span = span
        setCalendarView(view)
    }

    /// The editor on `target` (opened, or re-targeted while open).
    public func openEditor(_ target: EditorTarget) { editor = target }

    /// The editor closed (its own close, a drag down, a navigation away).
    public func closeEditor() {
        if editor != nil { editor = nil }
    }

    /// Whether the editor is open on task `id` (its reminder then shows no banner).
    public func isEditing(_ id: String) -> Bool {
        if case .task(id, _)? = editor { return true }
        return false
    }

    /// Settings, pushed on the Tasks tab.
    public func openSettings() {
        tab = .tasks
        if tasksPath.last != .settings { tasksPath.append(.settings) }
    }

    /// The editor's target for a ＋ (spec §7.2): Calendar — a new task on the shown day at the next whole hour of now
    /// when that day is today (no later than 23:00, so the default hour fits the day), at 9:00 on another day; Tasks — a
    /// task without a date in the shown list (Inbox when nil).
    public static func draft(for context: NewTaskContext, today: EpochDay, nowMinute: Int) -> EditorTarget {
        switch context {
        case .calendar(let day):
            let minute = day == today ? min((nowMinute / 60 + 1) * 60, 23 * 60) : 9 * 60
            return .draft(EditorDraft(when: .at(day: day, minute: minute)))
        case .tasks(let listID):
            return .draft(EditorDraft(when: .none, listId: listID))
        }
    }

    /// The capture screen closed.
    func endCapture() { capturing = false }

    /// The feature that handled `pendingLink` takes it.
    public func consume() { pendingLink = nil }

    /// The calendar reported its view state at rest (a span, a scroll, a zoom): kept and written to the device.
    public func setCalendarView(_ view: TPCalendar.CalendarViewState) {
        guard view != calendarView else { return }
        calendarView = view
        do {
            defaults.set(try JSONEncoder().encode(view), forKey: Keys.calendar)
        } catch {
            // A struct of numbers always encodes; the next change writes again.
            Faults.report(area: "shell.view.save", error: error)
        }
    }

    /// The Tasks screen reported a new view state: kept and written to the device.
    public func setSidebarView(_ view: SidebarView) {
        guard view != sidebarView else { return }
        sidebarView = view
        do {
            defaults.set(try JSONEncoder().encode(StoredValue.object(view.toMap())), forKey: Keys.sidebar)
        } catch {
            // A map of strings, numbers and booleans always encodes; the next change writes again.
            Faults.report(area: "shell.view.save", error: error)
        }
    }

    private static func loadCalendarView(_ defaults: UserDefaults) -> TPCalendar.CalendarViewState? {
        guard let data = defaults.data(forKey: Keys.calendar) else { return nil }
        do {
            return try JSONDecoder().decode(TPCalendar.CalendarViewState.self, from: data)
        } catch {
            // Another build's shape (the decoder takes garbage field by field; a non-object lands here): start fresh.
            return nil
        }
    }

    enum Keys {
        static let calendar = "tp.view.calendar"
        static let sidebar = "tp.view.sidebar"
    }
}
