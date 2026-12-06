// The theme from the synced settings and the device's mirror; deep links, the capture route, the quick action and the
// calendar's view state.
import Foundation
import Testing
import TPAuth
import TPCalendar
import TPCore
import TPDesign
import TPProto
import UIKit
import TPEditor
@testable import TPAppShell

@MainActor
struct ThemeTests {
    private func defaults() throws -> UserDefaults {
        try #require(UserDefaults(suiteName: "tp-theme-\(UUID().uuidString)"))
    }

    private func settings(theme: String = "", light: String = "", dark: String = "") -> PbUserSettings {
        PbUserSettings.with {
            $0.id = Ids.uuidv7()
            $0.userID = userA
            $0.theme = theme
            $0.themeLight = light
            $0.themeDark = dark
        }
    }

    @Test func aFreshDeviceMatchesTheSystemWithTheDefaults() throws {
        let state = ThemeState(defaults: try defaults(), systemDark: false)
        #expect(state.choice == ThemeChoice())
        #expect(state.resolved == .light)
        state.systemAppearance(dark: true)
        #expect(state.resolved == .dark)
    }

    @Test func aSettingsRowIsResolvedWithTheSystemAndMirrored() throws {
        let store = try defaults()
        let state = ThemeState(defaults: store, systemDark: true)
        state.update(from: settings(light: "paper", dark: "midnight"))
        #expect(state.resolved == .midnight)
        state.systemAppearance(dark: false)
        #expect(state.resolved == .paper)
        state.update(from: settings(theme: "forest"))
        #expect(state.resolved == .forest) // a single theme ignores the system

        // The next cold start paints the mirrored choice in its first frame, before any store.
        let next = ThemeState(defaults: store, systemDark: false)
        #expect(next.choice == ThemeChoice(theme: "forest"))
        #expect(next.resolved == .forest)
    }

    @Test func noSettingsRowKeepsTheMirror() throws {
        let store = try defaults()
        let state = ThemeState(defaults: store, systemDark: false)
        state.update(from: settings(theme: "paper"))
        state.update(from: nil) // a session before its first bootstrap
        #expect(state.resolved == .paper)
    }

    @Test func anUnknownThemeFallsBackToTheSystemsDefault() throws {
        let state = ThemeState(defaults: try defaults(), systemDark: true)
        state.update(from: settings(theme: "from-a-newer-web"))
        #expect(state.resolved == .dark)
    }

    @Test func theSessionsSettingsDriveTheTheme() async throws {
        let rig = try ShellRig()
        defer { rig.remove() }
        rig.http.snapshot = PbSnapshot.with {
            $0.syncID = 1
            $0.userSettings = [settings(theme: "olive")]
        }
        await rig.launch()
        #expect(rig.shell.theme.resolved == .light)
        try await rig.connect()
        #expect(rig.shell.theme.choice == ThemeChoice(theme: "olive"))
        #expect(rig.shell.theme.resolved == .olive)
        #expect(rig.defaults.string(forKey: ThemeState.Keys.theme) == "olive")
    }

    @Test func aWindowTakesTheThemesTraitStyleAndTint() {
        let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 100, height: 100))
        ThemeState.apply(.midnight, to: window)
        #expect(window.traitOverrides.contains(ThemeTrait.self))
        #expect(window.traitCollection.themeID == .midnight)
        #expect(window.overrideUserInterfaceStyle == .dark)
        ThemeState.apply(.paper, to: window)
        #expect(window.overrideUserInterfaceStyle == .light)
    }
}

@MainActor
struct RouteTests {
    let task = "0190a1b2-c3d4-7e5f-8a6b-7c8d9e0f1a2b"

    @Test func captureShowsOverEverythingAndClosesBackToTheShell() throws {
        let rig = try ShellRig(stored: nil)
        defer { rig.remove() }
        #expect(rig.shell.open(try #require(URL(string: "todopia://capture"))))
        #expect(rig.shell.router.capturing)
        let model = try #require(rig.shell.captureModel)
        rig.shell.showCapture() // a second request keeps the screen and what is typed
        #expect(rig.shell.captureModel === model)
        rig.shell.closeCapture()
        #expect(!rig.shell.router.capturing)
        #expect(rig.shell.captureModel == nil)
    }

    @Test func aCapturedTitleLandsInTheAppGroupQueue() throws {
        let rig = try ShellRig(stored: nil)
        defer { rig.remove() }
        rig.shell.showCapture()
        let model = try #require(rig.shell.captureModel)
        model.text = "water the plants"
        #expect(model.submit())
        #expect(try rig.group.captureQueue.peek().map(\.title) == ["water the plants"])
    }

    @Test func aDayLinkShowsThatDayOnTheCalendar() throws {
        let rig = try ShellRig(stored: nil)
        defer { rig.remove() }
        rig.shell.router.tab = .tasks
        #expect(rig.shell.open(try #require(URL(string: "todopia://day/2026-12-24"))))
        #expect(rig.shell.router.tab == .calendar)
        #expect(rig.shell.router.calendarView.firstDay == epochDayOfCivil(2026, 12, 24))
        #expect(rig.shell.router.pendingLink == nil)
    }

    @Test func aTaskLinkWaitsForTheEditor() throws {
        let rig = try ShellRig(stored: nil)
        defer { rig.remove() }
        #expect(rig.shell.open(try #require(URL(string: "todopia://task/\(task)?occ=2026-11-27"))))
        #expect(rig.shell.router.pendingLink == .task(id: task, occurrence: "2026-11-27"))
        rig.shell.router.consume()
        #expect(rig.shell.router.pendingLink == nil)
    }

    @Test func theOpenLinkOnlyBringsTheAppUp() throws {
        let rig = try ShellRig(stored: nil)
        defer { rig.remove() }
        #expect(rig.shell.open(try #require(URL(string: "todopia://open"))))
        #expect(!rig.shell.router.capturing)
        #expect(rig.shell.router.pendingLink == nil)
        #expect(!rig.shell.open(try #require(URL(string: "https://todopia.app/somewhere"))))
    }

    @Test func theQuickActionOpensCapture() throws {
        let rig = try ShellRig(stored: nil)
        defer { rig.remove() }
        #expect(QuickActions.items.map(\.type) == [QuickActions.newTask])
        #expect(!rig.shell.performShortcut(type: "com.example.other"))
        #expect(!rig.shell.router.capturing)
        #expect(rig.shell.performShortcut(type: QuickActions.newTask))
        #expect(rig.shell.router.capturing)
    }

    @Test func newTaskOpensTheEditorOnADraftAndCaptureWithoutAnEditor() throws {
        let rig = try ShellRig(stored: nil)
        defer { rig.remove() }
        rig.shell.requestNewTask(.tasks(listID: nil))
        #expect(rig.shell.router.editor == .draft(EditorDraft(when: .none)))
        #expect(!rig.shell.router.capturing)
        rig.shell.router.closeEditor()

        rig.shell.newTask = nil
        rig.shell.requestNewTask(.calendar(day: 20_000))
        #expect(rig.shell.router.capturing)
        #expect(rig.shell.router.editor == nil)
    }

    @Test func theCalendarsViewStateIsKeptPerDevice() throws {
        let store = try #require(UserDefaults(suiteName: "tp-view-\(UUID().uuidString)"))
        let router = ShellRouter(defaults: store, narrowDevice: true)
        #expect(router.calendarView == CalendarViewState.initial(narrow: true))
        router.setCalendarView(CalendarViewState(span: 3, scale: 1.5, firstDay: 20_500))
        let next = ShellRouter(defaults: store, narrowDevice: true)
        #expect(next.calendarView == CalendarViewState(span: 3, scale: 1.5, firstDay: 20_500))

        store.set(Data("not json".utf8), forKey: ShellRouter.Keys.calendar)
        #expect(ShellRouter(defaults: store, narrowDevice: false).calendarView == .initial(narrow: false))
    }
}
