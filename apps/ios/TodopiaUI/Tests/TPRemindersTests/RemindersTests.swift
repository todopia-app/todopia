// The module's object: what the shell and the editor call.
import Foundation
import Testing
import TPCore
import TPProto
import TPShared
@testable import TPReminders

struct RemindersTests {
    private func make(status: ReminderAuthorization = .notDetermined, tasks: [String: PbTask] = [:]) -> (Reminders, FakeCenter, FakeStore, VirtualScheduler, NotificationCenter) {
        let center = FakeCenter()
        center.status = status
        let store = FakeStore(tasks: tasks)
        let timers = VirtualScheduler()
        let notifications = NotificationCenter()
        let reminders = Reminders(
            store: store, center: center, actionQueue: nil, isReady: { true }, clock: FixedClock(NOW), timers: timers,
            environment: ReminderEnvironment(
                zone: { berlin }, locale: { Locale(identifier: "en_US") }, words: { .english }
            ),
            notifications: notifications
        )
        return (reminders, center, store, timers, notifications)
    }

    @Test func startRegistersTheCategoryOnceAndListens() {
        let (reminders, center, store, _, _) = make()
        reminders.start()
        #expect(center.categories == 1)
        #expect(store.listenerCount == 1)
        reminders.stop()
        #expect(store.listenerCount == 0)
    }

    @Test func theFirstReminderAsksThenPlansWhenGranted() async {
        let (reminders, center, store, _, _) = make(status: .notDetermined)
        store.tasks = tasks(timedTask("t1"))
        #expect(center.prompts == 0)
        #expect(await reminders.requestPermission() == .authorized)
        #expect(center.prompts == 1)
        #expect(center.pending(.planned).count == 1)
    }

    @Test func theAskAtTheStartPromptsOnceAndPlansWhenGranted() async {
        let (reminders, center, store, _, _) = make(status: .notDetermined)
        store.tasks = tasks(timedTask("t1"))
        let name = "tp.test.reminders.\(UUID().uuidString)"
        let defaults = UserDefaults(suiteName: name)!
        defaults.removePersistentDomain(forName: name)
        await reminders.askAtStart(defaults: defaults)
        #expect(center.prompts == 1)
        #expect(center.pending(.planned).count == 1)
        await reminders.askAtStart(defaults: defaults)
        #expect(center.prompts == 1)
    }

    @Test func aDeniedUserIsNotAskedAndNothingIsPlanned() async {
        let (reminders, center, store, _, _) = make(status: .denied)
        store.tasks = tasks(timedTask("t1"))
        #expect(await reminders.requestPermission() == .denied)
        #expect(center.prompts == 0)
        #expect(center.pending(.planned).isEmpty)
    }

    @Test func replanAndClearGoThroughTheScheduler() async {
        let (reminders, center, store, _, _) = make(status: .authorized)
        store.tasks = tasks(timedTask("t1"))
        await reminders.replan()
        #expect(center.pending(.planned).count == 1)
        await reminders.clear()
        #expect(center.pending(.planned).isEmpty)
    }

    @Test func theWhenFollowsTheUsersTimeFormatNotTheDevicesClock() async {
        // The synced time_format, as the server's push (owner 2026-12-15): 24-hour unless the user chose 12-hour, on an
        // en_US device too. A pending request whose words changed is replaced.
        let (reminders, center, store, _, _) = make(status: .authorized)
        store.tasks = tasks(timedTask("t1"))
        await reminders.replan()
        #expect(center.pending(.planned).map(\.title) == ["Call mum · 12:00"])
        var row = PbUserSettings()
        row.timeFormat = .h12
        store.settings = row
        await reminders.replan()
        #expect(center.pending(.planned).map(\.title) == ["Call mum · 12:00 PM"])
    }

    @Test func theHostIsTheRespondersAndHeldWeakly() async {
        let (reminders, _, _, _, _) = make()
        var host: FakeHost? = FakeHost()
        reminders.host = host
        #expect(reminders.host === host)
        host = nil
        #expect(reminders.host == nil)
    }

    @Test func theSettingsLinkIsTheSystemsNotificationSettings() {
        #expect(Reminders.notificationSettingsURL != nil)
    }

    @Test func theSystemEnvironmentResolvesTheDeviceZoneByName() {
        let zone = ReminderEnvironment.system.zone()
        #expect(Zones.zone(named: zone.identifier) != nil)
    }
}
