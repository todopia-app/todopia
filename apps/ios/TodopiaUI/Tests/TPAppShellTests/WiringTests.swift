// The integration's wiring that is logic: the router's editor, settings and view state; every seam of the session's
// screens; "Show in calendar"; the completion-mode anchor; the widget snapshot writer's lifecycle and the signed-out
// snapshot; the fixture session's seeding and its network that never connects.
import Foundation
import Testing
import TPCalendar
import TPCommands
import TPCore
import TPEditor
import TPModel
import TPProto
import TPShared
import TPSync
import TPWidgets
@testable import TPAppShell

@MainActor
@Suite(.serialized)
struct WiringTests {
    private func defaults() throws -> UserDefaults {
        try #require(UserDefaults(suiteName: "tp-wiring-\(UUID().uuidString)"))
    }

    // MARK: - The router

    @Test func aPlusOpensADraftOfItsTabsContext() {
        let today = 20_000
        #expect(ShellRouter.draft(for: .calendar(day: today), today: today, nowMinute: 10 * 60 + 20)
            == .draft(EditorDraft(when: .at(day: today, minute: 11 * 60))))
        // Late in the evening the default hour still fits the day.
        #expect(ShellRouter.draft(for: .calendar(day: today), today: today, nowMinute: 23 * 60 + 30)
            == .draft(EditorDraft(when: .at(day: today, minute: 23 * 60))))
        #expect(ShellRouter.draft(for: .calendar(day: today + 3), today: today, nowMinute: 600)
            == .draft(EditorDraft(when: .at(day: today + 3, minute: 9 * 60))))
        #expect(ShellRouter.draft(for: .tasks(listID: "l1"), today: today, nowMinute: 600)
            == .draft(EditorDraft(when: .none, listId: "l1")))
    }

    @Test func theEditorOpensRetargetsAndClosesAndAnswersIsEditing() throws {
        let router = ShellRouter(defaults: try defaults(), narrowDevice: true)
        router.openEditor(.task(id: "a"))
        #expect(router.isEditing("a"))
        router.openEditor(.task(id: "b", occurrence: "2026-11-27"))
        #expect(!router.isEditing("a"))
        #expect(router.isEditing("b"))
        router.closeEditor()
        #expect(router.editor == nil)
        #expect(!router.isEditing("b"))
    }

    @Test func settingsIsPushedOnceOnTheTasksTab() throws {
        let router = ShellRouter(defaults: try defaults(), narrowDevice: true)
        router.openSettings()
        router.openSettings()
        #expect(router.tab == .tasks)
        #expect(router.tasksPath == [.settings])
    }

    @Test func theSpanAndADayAreTheCalendarsViewState() throws {
        let router = ShellRouter(defaults: try defaults(), narrowDevice: true)
        router.tab = .tasks
        router.setCalendarSpan(3)
        router.show(day: 20_123)
        #expect(router.tab == .calendar)
        #expect(router.calendarView.span == 3)
        #expect(router.calendarView.firstDay == 20_123)
    }

    @Test func theTasksScreensViewStateIsKeptPerDevice() throws {
        let store = try defaults()
        let router = ShellRouter(defaults: store, narrowDevice: true)
        #expect(router.sidebarView == SidebarView())
        let view = SidebarView(groupBy: .priority, collapsed: ["p1"], hideScheduled: false)
        router.setSidebarView(view)
        #expect(ShellRouter(defaults: store, narrowDevice: true).sidebarView == view)
        store.set(Data("not json".utf8), forKey: ShellRouter.Keys.sidebar)
        #expect(ShellRouter(defaults: store, narrowDevice: true).sidebarView == SidebarView())
    }

    // MARK: - The session's screens

    @Test func theTasksScreensSeamsReachTheRouterAndTheSession() async throws {
        let rig = try ShellRig()
        defer { rig.remove() }
        let id = Ids.uuidv7()
        let session = try await rig.ready(seededSnapshot(tasks: [seededTask(id)]))
        let screens = try #require(session.screens)
        let router = rig.shell.router

        screens.tasks.openSettings()
        #expect(router.tasksPath == [.settings])
        screens.tasks.openSearch()
        #expect(router.searching)
        router.searching = false

        #expect(session.hideScheduled)
        screens.tasks.toggleHideScheduled()
        #expect(!session.hideScheduled)
        #expect(!router.sidebarView.hideScheduled)

        screens.tasks.openBacklog()
        #expect(session.panel == .backlog)
        screens.tasks.showLists()
        #expect(session.panel == .lists)

        screens.tasks.open(id)
        #expect(router.editor == .task(id: id))
    }

    @Test func searchAndTheCalendarOpenTheEditor() async throws {
        let rig = try ShellRig()
        defer { rig.remove() }
        let id = Ids.uuidv7()
        let session = try await rig.ready(seededSnapshot(tasks: [seededTask(id)]))
        let screens = try #require(session.screens)
        let router = rig.shell.router

        router.searching = true
        screens.search.open(id)
        #expect(router.editor == .task(id: id))
        screens.search.close()
        #expect(!router.searching)

        router.closeEditor()
        let day = 20_500
        screens.calendarHost.actions().draft(day, 9 * 60, 10 * 60)
        guard case .draft(let draft)? = router.editor, case .schedule(let schedule) = draft.when,
              case .timed(let timed) = schedule else {
            Issue.record("a drawn slot opens a draft with its schedule")
            return
        }
        #expect(localDay(timed.startAt, .current) == day)
        #expect(timed.endAt.timeIntervalSince(timed.startAt) == 3600)
    }

    @Test func showInCalendarClosesTheEditorAndShowsTheTasksDay() async throws {
        let rig = try ShellRig()
        defer { rig.remove() }
        let id = Ids.uuidv7()
        _ = try await rig.ready(seededSnapshot(tasks: [seededTask(id) {
            $0.scheduleKind = .allDay
            $0.startDate = "2026-12-24"
            $0.endDate = "2026-12-24"
        }]))
        let router = rig.shell.router
        router.tab = .tasks
        router.openEditor(.task(id: id))
        router.searching = true
        rig.shell.showInCalendar(taskId: id, occurrence: nil)
        #expect(router.editor == nil)
        #expect(!router.searching)
        #expect(router.tab == .calendar)
        #expect(router.calendarView.firstDay == epochDayOfCivil(2026, 12, 24))

        rig.shell.showInCalendar(taskId: id, occurrence: "2027-01-05")
        #expect(router.calendarView.firstDay == epochDayOfCivil(2027, 1, 5))
    }

    @Test func aTaskLinkWaitsInTheRouterForTheShell() throws {
        let rig = try ShellRig(stored: nil)
        defer { rig.remove() }
        let id = Ids.uuidv7()
        rig.shell.router.route(.task(id: id, occurrence: nil))
        #expect(rig.shell.router.pendingLink == .task(id: id, occurrence: nil))
        #expect(rig.shell.router.editor == nil) // MainShell opens it once the store has hydrated
    }

    // MARK: - setDone's anchor

    @Test func aCompletionModeSeriesCompletesOnlyOnItsAnchorDay() async throws {
        let rig = try ShellRig()
        defer { rig.remove() }
        let id = Ids.uuidv7()
        let session = try await rig.ready(seededSnapshot(tasks: [seededTask(id) {
            $0.scheduleKind = .allDay
            $0.startDate = "2026-11-27"
            $0.endDate = "2026-11-27"
            $0.rrule = "FREQ=DAILY"
            $0.repeatMode = .completion
        }]))
        let steps = StepCounter(session.planner.runner)
        // A stale entry: the series has moved on from the day the action was taken on.
        #expect(session.setDone(taskId: id, occurrence: nil, done: true, anchor: "2026-11-26") == nil)
        #expect(steps.steps.isEmpty)
        #expect(session.setDone(taskId: id, occurrence: nil, done: true, anchor: "2026-11-27") != nil)
        #expect(steps.steps.map(\.label.id) == [TaskCloseCommands.toggleDone.id])
        // The series stayed open and moved on: the same entry replayed does nothing.
        #expect(session.engine.tasks[id]?.startDate != "2026-11-27")
        #expect(session.setDone(taskId: id, occurrence: nil, done: true, anchor: "2026-11-27") == nil)
        #expect(steps.steps.count == 1)
    }

    @Test func aTimedSeriesMatchesItsAnchorInItsOwnZoneOrTheDevices() {
        var task = PbTask()
        task.scheduleKind = .timed
        // 23:30 on 27 November in Tokyo is 15:30 the same day in Berlin and 6:30 in Los Angeles.
        let tokyo = TimeZone(identifier: "Asia/Tokyo")!
        task.startAt = Instants.timestamp(of: atWallTime(epochDayOfCivil(2026, 11, 27), 23 * 60 + 30, tokyo))
        task.endAt = Instants.timestamp(of: atWallTime(epochDayOfCivil(2026, 11, 28), 0, tokyo))
        task.tz = tokyo.identifier
        let honolulu = TimeZone(identifier: "Pacific/Honolulu")!
        #expect(PlannerSession.startDays(task, zone: honolulu) == ["2026-11-27"])
        let auckland = TimeZone(identifier: "Pacific/Auckland")!
        // 23:30 in Tokyo is 03:30 the next day in Auckland: both days are the series' day.
        #expect(PlannerSession.startDays(task, zone: auckland) == ["2026-11-27", "2026-11-28"])
    }

    @Test func onlyACorruptDatabaseIsDropped() {
        struct Failure: Error, CustomStringConvertible { let description: String }
        // TPSync's rule (its own tests cover the SQLite codes); a non-SQLite error is never corruption.
        #expect(!AppShell.isCorruption(Failure(description: "SQLite error 26: file is not a database")))
        #expect(!AppShell.isCorruption(URLError(.cannotOpenFile)))
    }

    // MARK: - Widgets

    @Test func theWidgetSnapshotIsWrittenWhenReadyAfterAChangeAndSignedOutOnSignOut() async throws {
        let rig = try ShellRig()
        defer { rig.remove() }
        let id = Ids.uuidv7()
        let session = try await rig.ready(seededSnapshot(tasks: [seededTask(id) {
            $0.title = "Today's task"
            $0.scheduleKind = .allDay
            $0.startDate = isoOfEpochDay(localDay(Date(), .current))
            $0.endDate = $0.startDate
        }]))
        let widgets = try #require(session.widgets)
        // The bootstrap's change, settled by the debounce.
        rig.scheduler.advance(by: SessionWidgets.debounceMs)
        #expect(await eventually(rig) { rig.group.snapshotStore.read() != nil })
        await widgets.awaitWrite()
        var snapshot = try #require(rig.group.snapshotStore.read())
        #expect(snapshot.signedIn)
        #expect(snapshot.days.count == WidgetSnapshotBuilder.windowDays)
        #expect(snapshot.days.first?.allDay.map(\.title) == ["Today's task"])
        #expect(rig.assertions.begun.contains("widgets.write"))
        let reloads = rig.widgetReloads

        session.planner.run(TaskEditCommands.rename, TaskRename(id, "Renamed"))
        rig.scheduler.advance(by: SessionWidgets.debounceMs - 1)
        await rig.settle()
        #expect(rig.group.snapshotStore.read()?.days.first?.allDay.map(\.title) == ["Today's task"]) // debounced
        rig.scheduler.advance(by: 1)
        #expect(await eventually(rig) { rig.group.snapshotStore.read()?.days.first?.allDay.map(\.title) == ["Renamed"] })
        await widgets.awaitWrite()
        #expect(rig.widgetReloads == reloads + 1)

        // The action drain asks for a rebuild at once (the seam), with nothing changed: no write, no reload.
        rig.shell.rebuildWidgetSnapshot?(session)
        await widgets.awaitWrite()
        #expect(rig.widgetReloads == reloads + 1)

        await rig.shell.account.signOut()
        snapshot = try #require(rig.group.snapshotStore.read())
        #expect(!snapshot.signedIn)
        #expect(snapshot.days.isEmpty)
        #expect(rig.assertions.open.isEmpty)
    }

    @Test func aStoreWithoutTheAccountsDataWritesNoSnapshot() async throws {
        let rig = try ShellRig()
        defer { rig.remove() }
        await rig.launch() // hydrated, never bootstrapped: no Inbox yet
        let session = try #require(rig.shell.session)
        #expect(!session.hasData)
        session.widgets?.rebuild()
        await session.widgets?.awaitWrite()
        #expect(rig.group.snapshotStore.read() == nil)
    }

    // MARK: - The fixture

    @Test func theFixtureSessionIsSeededAndNeverConnects() async throws {
        let root = FileManager.default.temporaryDirectory.appendingPathComponent("tp-fixture-test-\(UUID().uuidString)")
        defer { try? FileManager.default.removeItem(at: root) }
        let shell = AppShell(environment: .fixture(.signedIn, root: root, defaultsSuite: "tp-fixture-\(UUID().uuidString)"))
        #expect(shell.isFixture)
        #expect(shell.config.uiTest)
        shell.start()
        await shell.awaitLaunch()
        let session = try #require(shell.session)
        await session.awaitHydrated()
        #expect(session.hasData)
        let reader = session.planner.reader
        #expect(reader.lists[FixtureData.inboxID]?.kind == .inbox)
        #expect(reader.tasks.values.contains { $0.title == FixtureData.Titles.now && $0.scheduleKind == .timed })
        for title in FixtureData.Titles.inbox {
            #expect(reader.tasks.values.contains { $0.title == title && $0.listID == FixtureData.inboxID })
        }
        #expect(reader.tasks.values.contains { $0.status == .note })
        #expect(reader.tasks.values.contains { !$0.rrule.isEmpty })
        #expect(reader.tasks.values.contains { !$0.parentTaskID.isEmpty })
        #expect(reader.lists.values.contains { !$0.parentID.isEmpty })
        #expect(!reader.taskTags.isEmpty)
        #expect(reader.settings?.userID == FixtureData.userID)
        // Every id is a UUID, as the server's (links and deep links rely on it).
        #expect(reader.tasks.keys.allSatisfy(Ids.isUuid))
        #expect(reader.lists.keys.allSatisfy(Ids.isUuid))

        // The real runner and engine: a command applies at once and its mutation stays in the outbox.
        let outcome = session.planner.run(TaskEditCommands.create, TaskCreate(title: "From the fixture"))
        guard case .ran = outcome else {
            Issue.record("task.create ran")
            return
        }
        #expect(reader.tasks.values.contains { $0.title == "From the fixture" })
        #expect(session.engine.pending > 0)
        try await Task.sleep(for: .milliseconds(50))
        #expect(session.status != .synced)
        #expect(session.engine.pending > 0)
    }

    @Test func theSignedOutFixtureShowsTheSignInScreen() async throws {
        let root = FileManager.default.temporaryDirectory.appendingPathComponent("tp-fixture-test-\(UUID().uuidString)")
        defer { try? FileManager.default.removeItem(at: root) }
        let shell = AppShell(environment: .fixture(.signedOut, root: root, defaultsSuite: "tp-fixture-\(UUID().uuidString)"))
        shell.start()
        await shell.awaitLaunch()
        #expect(shell.account.state == .signedOut)
        #expect(shell.session == nil)
    }

    @Test func fixtureModesComeFromTheLaunchArguments() {
        #expect(FixtureMode(arguments: ["app"]) == nil)
        #expect(FixtureMode(arguments: ["app", "-tp-ui-test"]) == .signedIn)
        #expect(FixtureMode(arguments: ["app", "-tp-ui-test-signed-out"]) == .signedOut)
        #expect(FixtureMode(arguments: ["app", "-tp-ui-test", "-tp-ui-test-signed-out"]) == .signedOut)
    }
}
