// The features of one signed-in session as the shell mounts them (Android's MainShell.kt `remember(session)` of the
// hosts: CalendarHost.kt, TasksHost.kt, the search engine, the settings' ports): made once when the session opens, so a
// tab's model, the search index and the calendar's memo live as long as the account's session and no longer.
import Foundation
public import Observation
import TPAccount
import TPCalendar
import TPComponents
import TPCore
import TPDesign
import TPEditor
import TPModel
import TPPlatform
import TPReminders
import TPSearchUI
import TPTasks
import UIKit

/// The session's screens: the Tasks screen's model, the search model (one index per session), the calendar's snapshot
/// memo and its command host, the cover photos, and Settings' view of the notification permission. Main actor.
@Observable
@MainActor
public final class SessionScreens {
    @ObservationIgnored public let tasks: TasksModel
    @ObservationIgnored public let search: SearchModel
    @ObservationIgnored public let calendar = CalendarFeature()
    @ObservationIgnored public let calendarHost: CalendarHost
    @ObservationIgnored let notifications: ReminderSettings
    /// The surfaces a calendar card or bar dragged beyond the calendar's edge hands its task over to (the wide layout:
    /// the Tasks panel's lists, TPTasks' `PanelDropZone`; the calendar drives the drag, TPComponents' `CrossDrag`).
    @ObservationIgnored let dropZones = TaskDropZones()
    @ObservationIgnored let covers: CoverImages
    /// Cover photos that finished loading since the session opened: the calendar redraws its cards when it moves.
    public private(set) var coversLoaded = 0

    @ObservationIgnored private var requested: Set<String> = []
    @ObservationIgnored private var styles: (theme: ThemeID, style: CalendarStyle)?

    init(session: PlannerSession, router: ShellRouter, covers: CoverImages) {
        self.covers = covers
        let planner = session.planner
        session.hideScheduled = router.sidebarView.hideScheduled
        tasks = TasksModel(
            context: planner,
            view: router.sidebarView,
            seams: TasksSeams(
                openTask: { [weak router] id, occurrence in router?.openEditor(.task(id: id, occurrence: occurrence)) },
                // The editor has no entry point at its date panel: the task opens, its schedule chip one tap away.
                schedule: { [weak router] id in router?.openEditor(.task(id: id)) },
                openSettings: { [weak router] in router?.openSettings() },
                openSearch: { [weak router] in router?.searching = true },
                viewChanged: { [weak router, weak session] view in
                    router?.setSidebarView(view)
                    session?.hideScheduled = view.hideScheduled
                },
                panelChanged: { [weak session] panel in session?.panel = panel }
            )
        )
        search = SearchModel(
            context: planner,
            seams: SearchSeams(
                // The editor opens over the search sheet; closing it returns to the results.
                openTask: { [weak router] id in router?.openEditor(.task(id: id)) },
                close: { [weak router] in router?.searching = false }
            )
        )
        calendarHost = CalendarHost(
            runner: session.commands,
            reader: { planner.reader },
            open: { [weak router] task, occurrence in router?.openEditor(.task(id: task, occurrence: occurrence)) },
            newTask: { [weak router] draft in router?.openEditor(.draft(EditorDraft(when: .schedule(draft.schedule)))) },
            toggleNight: { [weak router] in router?.toggleCalendarNight() }
        )
        notifications = ReminderSettings(reminders: { [weak session] in session?.reminders })
        dropZones.register(tasks.dropZone)
    }

    /// The calendar's style for `theme`, made once per theme (fonts and colours resolved in it).
    func calendarStyle(_ theme: ThemeID) -> CalendarStyle {
        if let styles, styles.theme == theme { return styles.style }
        let style = CalendarStyle(theme: theme)
        styles = (theme, style)
        return style
    }

    /// The calendar's photo of `url` when it is in memory; otherwise the load starts and the calendar redraws once it
    /// is there (`coversLoaded`). A failed load is reported by the loader and shows the cover's colour.
    func coverImage(_ url: URL) -> UIImage? {
        let key = url.absoluteString
        if let hit = covers.cached(key) { return hit }
        guard requested.insert(key).inserted else { return nil }
        Task { [weak self, covers] in
            let image = await covers.load(key)
            guard let self else { return }
            self.requested.remove(key)
            if image != nil { self.coversLoaded += 1 }
        }
        return nil
    }
}

/// Settings' view of the notification permission over the session's reminders (TPReminders' `ReminderPermission`).
@MainActor
final class ReminderSettings: SettingsNotifications {
    private let reminders: () -> Reminders?

    init(reminders: @escaping () -> Reminders?) { self.reminders = reminders }

    var state: SettingsNotificationState {
        switch reminders()?.permission.status ?? .notDetermined {
        case .notDetermined: .notDetermined
        case .denied: .denied
        case .authorized: .authorized
        }
    }

    var systemSettingsURL: URL? { Reminders.notificationSettingsURL }

    func refresh() async { _ = await reminders()?.permission.refresh() }

    func request() async { _ = await reminders()?.requestPermission() }
}

/// The About group's journal when the process has none (its directory could not be made): nothing to show.
nonisolated struct NoJournal: SettingsJournal {
    func entries() async -> [JournalEntry] { [] }
    func clear() async {}
}
