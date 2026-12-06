// Port of the Reminders cases of apps/android/feature/account/src/test/kotlin/com/todopia/feature/account/
// SettingsScreenTest.kt with the phone's permission (iOS asks once, then only the system's settings can change it): the
// permission row, the two default lists, the zone all-day reminders use, and the reminder labels.
import Foundation
import Observation
import TPCommands
import TPModel
import TPProto
import Testing

@testable import TPAccount

@MainActor
struct SettingsRemindersTests {
    // MARK: The permission

    @Test func theNotificationRowFollowsThePermission() {
        let f = SettingsFixture(permission: .notDetermined)
        let m = f.model()
        #expect(m.notificationRow == .allow && !m.notificationsDenied)
        f.notifications.state = .authorized
        #expect(m.notificationRow == .allowed)
        f.notifications.state = .denied
        #expect(m.notificationsDenied)
        #expect(m.notificationRow == .openSettings(URL(string: "app-settings:fake")!), "only Settings can turn it on")
    }

    @Test func aDeniedPermissionWithoutASettingsAddressIsOnlyShown() {
        let f = SettingsFixture(permission: .denied)
        f.notifications.systemSettingsURL = nil
        #expect(f.model().notificationRow == .off)
    }

    @Test func theNotificationRowIsObservable() {
        let f = SettingsFixture(permission: .notDetermined)
        let m = f.model()
        #expect(
            invalidates({ m.notificationRow }, by: { f.notifications.state = .denied }),
            "the row redraws when the user comes back from the system's settings"
        )
    }

    @Test func allowAsksOnceAndRefreshReadsTheStandingDecision() async {
        let f = SettingsFixture(permission: .notDetermined)
        let m = f.model()
        await m.allowNotifications()
        #expect(f.notifications.requests == 1 && m.notificationRow == .allowed)
        await m.refreshNotifications()
        #expect(f.notifications.refreshes == 1)
    }

    // MARK: Default reminders

    @Test func defaultRemindersAreAddedFromThePresetsAndRemoved() async throws {
        let f = SettingsFixture()
        let m = f.model()
        #expect(m.defaultReminders(.timed).isEmpty)
        await m.addDefaultReminder(.timed, .timed(beforeMin: 0))
        #expect(f.row?.defaultRemindersTimed.map(\.beforeMin) == [0])
        #expect(try #require(f.lastStep).first?.mask.paths == ["default_reminders_timed"])
        await m.addDefaultReminder(.timed, .timed(beforeMin: 60))
        #expect(f.row?.defaultRemindersTimed.map(\.beforeMin) == [60, 0], "canonical: earliest fire first")
        m.removeDefaultReminder(.timed, .timed(beforeMin: 0))
        #expect(m.defaultReminders(.timed) == [.timed(beforeMin: 60)])
        #expect(f.store.sent.allSatisfy { $0.entity == .userSettings })
        #expect(!f.runner.canUndo, "a preference is no undo step")
        #expect(f.store.calls.count == 3)
    }

    @Test func allDayDefaultsHaveTheirOwnPresetsAndTheirOwnList() async {
        let f = SettingsFixture()
        let m = f.model()
        #expect(m.addableReminders(.allDay).map { m.reminderLabel($0) } == [
            "On the day · 9:00 AM", "The day before · 9:00 AM", "2 days before · 9:00 AM", "1 week before · 9:00 AM",
        ])
        await m.addDefaultReminder(.allDay, .allDay(daysBefore: 0, minute: 540))
        let added = f.row?.defaultRemindersAllDay
        #expect(added?.count == 1 && added?.first?.day.minute == 540 && added?.first?.day.daysBefore == 0)
        #expect(f.row?.defaultRemindersTimed.isEmpty == true, "the other kind is untouched")
        #expect(m.addableReminders(.allDay).count == 3, "a preset already in the list is not offered again")
    }

    @Test func theAddMenuOffersTheTimedPresetsNotYetInTheList() async {
        let f = SettingsFixture()
        let m = f.model()
        #expect(m.addableReminders(.timed).map { m.reminderLabel($0) } == [
            "At start", "5 min before", "10 min before", "15 min before", "30 min before", "1 h before", "2 h before",
            "1 day before",
        ])
        await m.addDefaultReminder(.timed, .timed(beforeMin: 15))
        #expect(!m.addableReminders(.timed).contains(.timed(beforeMin: 15)))
    }

    @Test func aFullListOffersNothingMoreAndRefusesAnother() async {
        let f = SettingsFixture()
        let m = f.model()
        for b in [0, 5, 10, 15, 30] { await m.addDefaultReminder(.timed, .timed(beforeMin: b)) }
        #expect(m.defaultReminders(.timed).count == 5 && m.addableReminders(.timed).isEmpty)
        await m.addDefaultReminder(.timed, .timed(beforeMin: 60))
        #expect(m.defaultReminders(.timed).count == 5)
        #expect(f.store.calls.count == 5)
    }

    @Test func aReminderOfTheOtherKindOrOneAlreadyThereChangesNothing() async {
        let f = SettingsFixture()
        let m = f.model()
        await m.addDefaultReminder(.timed, .allDay(daysBefore: 0, minute: 540))
        await m.addDefaultReminder(.timed, .timed(beforeMin: 0))
        await m.addDefaultReminder(.timed, .timed(beforeMin: 0))
        m.removeDefaultReminder(.timed, .timed(beforeMin: 30))
        #expect(f.store.calls.count == 1)
    }

    @Test func addingADefaultBeforeTheUserWasEverAskedAsksForNotifications() async {
        let f = SettingsFixture(permission: .notDetermined)
        let m = f.model()
        await m.addDefaultReminder(.timed, .timed(beforeMin: 0))
        #expect(f.store.calls.count == 1, "the list is updated")
        #expect(f.notifications.requests == 1)
        #expect(m.notificationRow == .allowed)
    }

    @Test func addingADefaultAsksNothingOnceTheUserAnswered() async {
        for state in [SettingsNotificationState.authorized, .denied] {
            let f = SettingsFixture(permission: state)
            await f.model().addDefaultReminder(.timed, .timed(beforeMin: 0))
            #expect(f.notifications.requests == 0, "\(state): the system would not ask again")
        }
    }

    @Test func removingADefaultNeverAsks() async {
        let f = SettingsFixture(
            row: settingsRow { $0.defaultRemindersTimed = toPb([.timed(beforeMin: 0)]) }, permission: .notDetermined
        )
        let m = f.model()
        m.removeDefaultReminder(.timed, .timed(beforeMin: 0))
        #expect(m.defaultReminders(.timed).isEmpty && f.notifications.requests == 0)
    }

    // MARK: The zone

    @Test func theAllDayZoneIsUsedFromTheDevice() {
        let f = SettingsFixture()
        let m = f.model()
        #expect(m.storedZone == "" && m.deviceZone == "Europe/Berlin" && m.canUseDeviceZone)
        m.useDeviceZone()
        #expect(f.row?.timezone == "Europe/Berlin")
        #expect(f.lastStep?.first?.mask.paths == ["timezone"])
        #expect(!m.canUseDeviceZone, "the chip goes once the zone is set")
        f.zone = TimeZone(identifier: "Asia/Tokyo")!
        #expect(m.canUseDeviceZone, "and comes back when the device moves")
    }

    @Test func noZoneIsOfferedWithoutTheRow() {
        let m = SettingsFixture(row: nil).model()
        #expect(!m.canUseDeviceZone)
    }

    // MARK: Labels (the web's reminderLabel)

    @Test(arguments: [
        (Reminder.timed(beforeMin: 0), false, "At start"),
        (.timed(beforeMin: 5), false, "5 min before"),
        (.timed(beforeMin: 60), false, "1 h before"),
        (.timed(beforeMin: 90), false, "1 h 30 min before"),
        (.timed(beforeMin: 1440), false, "1 day before"),
        (.timed(beforeMin: 2 * 1440 + 3 * 60), false, "2 days 3 h before"),
        (.allDay(daysBefore: 0, minute: 540), false, "On the day · 09:00"),
        (.allDay(daysBefore: 0, minute: 540), true, "On the day · 9:00 AM"),
        (.allDay(daysBefore: 1, minute: 540), false, "The day before · 09:00"),
        (.allDay(daysBefore: 3, minute: 600), false, "3 days before · 10:00"),
        (.allDay(daysBefore: 7, minute: 540), true, "1 week before · 9:00 AM"),
        (.allDay(daysBefore: 14, minute: 17 * 60), true, "2 weeks before · 5:00 PM"),
    ])
    func remindersAreLabelledAsOnTheWeb(_ reminder: Reminder, _ hour12: Bool, _ label: String) {
        #expect(ReminderLabels.label(reminder, hour12: hour12) == label)
    }

    @Test func theLabelsFollowTheClockStyleSetting() {
        let f = SettingsFixture(row: settingsRow { $0.timeFormat = .h24 })
        let m = f.model()
        #expect(m.reminderLabel(.allDay(daysBefore: 0, minute: 540)) == "On the day · 09:00")
        f.store.deliver([remoteUpdate(["time_format"]) { $0.timeFormat = .h12 }])
        #expect(m.reminderLabel(.allDay(daysBefore: 0, minute: 540)) == "On the day · 9:00 AM")
    }
}
