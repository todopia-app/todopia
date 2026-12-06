// The permission: asked once at the start and when the first reminder is set while never asked. Ports Android's `ReminderPermissionsTest`
// (needs the permission until granted; enabled follows the grant).
import Foundation
import Testing
import TPCore
import TPProto
import TPShared
@testable import TPReminders

struct ReminderPermissionTests {
    @Test func startsUndeterminedAndReadsTheStandingDecision() async {
        let center = FakeCenter()
        let permission = ReminderPermission(center: center)
        #expect(permission.status == .notDetermined && !permission.isAuthorized)
        center.status = .denied
        #expect(await permission.refresh() == .denied)
        #expect(permission.status == .denied)
        center.status = .authorized
        _ = await permission.refresh()
        #expect(permission.isAuthorized)
    }

    @Test func requestShowsThePromptOnceWhenNeverAsked() async {
        let center = FakeCenter()
        center.status = .notDetermined
        let permission = ReminderPermission(center: center)
        #expect(await permission.request() == .authorized)
        #expect(center.prompts == 1)
        _ = await permission.request()
        #expect(center.prompts == 1, "answered, not asked again")
    }

    @Test func aRefusalIsKeptAndNeverPromptedAgain() async {
        let center = FakeCenter()
        center.status = .notDetermined
        center.grant = false
        let permission = ReminderPermission(center: center)
        #expect(await permission.request() == .denied)
        #expect(await permission.request() == .denied)
        #expect(center.prompts == 1)
    }

    @Test func aPromptThatFailsIsReportedAndReadsAsNotGranted() async {
        await withFaults { faults in
            let center = FakeCenter()
            center.status = .notDetermined
            center.promptFails = true
            let permission = ReminderPermission(center: center)
            #expect(await permission.request() == .notDetermined)
            #expect(faults.areas == ["reminders.permission"])
        }
    }

    @Test func statusIsObservable() async {
        let center = FakeCenter()
        let permission = ReminderPermission(center: center)
        final class Flag: @unchecked Sendable {
            nonisolated(unsafe) var fired = false
        }
        let flag = Flag()
        withObservationTracking { _ = permission.status } onChange: { flag.fired = true }
        center.status = .denied
        _ = await permission.refresh()
        #expect(flag.fired)
    }
}

/// The ask at the start (owner 2026-11-28): the prompt once when the main screen first shows, never a nag.
struct StartAskTests {
    /// A defaults suite of its own, empty.
    private func defaults() -> UserDefaults {
        let name = "tp.test.startAsk.\(UUID().uuidString)"
        let d = UserDefaults(suiteName: name)!
        d.removePersistentDomain(forName: name)
        return d
    }

    @Test func theRuleAsksOnlyAUserNeverAskedAndNotAskedBefore() {
        #expect(StartAsk.shouldAsk(.notDetermined, alreadyAsked: false))
        #expect(!StartAsk.shouldAsk(.notDetermined, alreadyAsked: true))
        #expect(!StartAsk.shouldAsk(.denied, alreadyAsked: false))
        #expect(!StartAsk.shouldAsk(.authorized, alreadyAsked: false))
    }

    @Test func aUserNeverAskedIsPromptedOnceAndNotAgain() async {
        let center = FakeCenter()
        center.status = .notDetermined
        let permission = ReminderPermission(center: center)
        let d = defaults()
        #expect(await permission.askAtStart(defaults: d))
        #expect(center.prompts == 1)
        #expect(permission.status == .authorized)
        #expect(await !permission.askAtStart(defaults: d))
        #expect(center.prompts == 1)
    }

    @Test func aDeniedUserIsNeverPromptedAtTheStart() async {
        let center = FakeCenter()
        center.status = .denied
        let permission = ReminderPermission(center: center)
        let d = defaults()
        #expect(await !permission.askAtStart(defaults: d))
        #expect(center.prompts == 0)
        // Turned back to "never asked" (a reset of the system's privacy settings): the answer was already found once.
        center.status = .notDetermined
        #expect(await !permission.askAtStart(defaults: d))
        #expect(center.prompts == 0)
    }

    @Test func aDeclineAtTheStartIsFinal() async {
        let center = FakeCenter()
        center.status = .notDetermined
        center.grant = false
        let permission = ReminderPermission(center: center)
        let d = defaults()
        #expect(await permission.askAtStart(defaults: d))
        #expect(permission.status == .denied)
        #expect(await !permission.askAtStart(defaults: d))
        #expect(center.prompts == 1)
    }

    @Test func aPromptThatFailedIsNotRetriedAtTheStart() async {
        await withFaults { _ in
            let center = FakeCenter()
            center.status = .notDetermined
            center.promptFails = true
            let permission = ReminderPermission(center: center)
            let d = defaults()
            #expect(await permission.askAtStart(defaults: d))
            #expect(permission.status == .notDetermined)
            #expect(await !permission.askAtStart(defaults: d), "already asked")
            #expect(center.prompts == 1)
            // The first reminder still asks while undetermined.
            center.promptFails = false
            #expect(await permission.request() == .authorized)
            #expect(center.prompts == 2)
        }
    }
}
