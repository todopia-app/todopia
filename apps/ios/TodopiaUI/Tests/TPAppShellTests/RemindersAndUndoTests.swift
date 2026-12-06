// The session's reminders as the shell wires them (TPReminders' "What the shell does"): planned once the store has
// data, the host routing a tap and running a Complete, cleared on sign-out; the reminder zone written once when the
// device's zone differs (Android's `syncReminderZone`); the undo surface over the real engine.
import Foundation
import Testing
import TPCommands
import TPCore
import TPDesign
import TPModel
import TPProto
import TPReminders
import TPShared
import TPSync
@testable import TPAppShell

/// A to-do with a reminder 10 minutes before a start tomorrow.
func remindedTask(_ id: String) -> PbTask {
    seededTask(id) {
        let start = Date().addingTimeInterval(86_400)
        $0.scheduleKind = .timed
        $0.startAt = Instants.timestamp(of: start)
        $0.endAt = Instants.timestamp(of: start.addingTimeInterval(3_600))
        $0.tz = "Europe/Berlin"
        $0.reminders = [PbReminder.with { $0.beforeMin = 10 }]
    }
}

func reminderRequest(_ id: String, task: String) -> ReminderRequest {
    ReminderRequest(
        id: id, kind: .planned, fireAt: Date().addingTimeInterval(3_600), title: "t", subtitle: nil,
        target: ReminderTarget(taskId: task, occurrence: nil)
    )
}

@MainActor
@Suite(.serialized)
struct RemindersTests {
    @Test func aSessionPlansItsRemindersOnceTheStoreHasThem() async throws {
        let rig = try ShellRig()
        defer { rig.remove() }
        let id = Ids.uuidv7()
        let session = try await rig.ready(seededSnapshot(tasks: [remindedTask(id)]))
        #expect(session.reminders != nil)
        #expect(rig.reminderCenter.categories == 1)
        // The bootstrap's change replans after the scheduler's debounce (virtual time).
        let planned = await eventually(rig) {
            rig.scheduler.advance(by: 600)
            return rig.reminderCenter.requests.keys.contains { $0.hasPrefix("tp.reminder.\(id).") }
        }
        #expect(planned)
    }

    @Test func theHostOpensTheTaskCompletesItAndAsksTheEditor() async throws {
        let rig = try ShellRig()
        defer { rig.remove() }
        let id = Ids.uuidv7()
        let session = try await rig.ready(seededSnapshot(tasks: [seededTask(id)]))
        let host = try #require(session.reminderHost)

        host.openTask(ReminderTarget(taskId: id, occurrence: "2026-01-02"))
        #expect(rig.shell.router.pendingLink == .task(id: id, occurrence: "2026-01-02"))

        #expect(!host.isEditing(taskId: id))
        rig.shell.isEditing = { $0 == id }
        #expect(host.isEditing(taskId: id))

        #expect(await host.completeTask(ReminderTarget(taskId: id, occurrence: nil)))
        #expect(session.engine.tasks[id]?.status == .done)
        #expect(await host.completeTask(ReminderTarget(taskId: id, occurrence: nil))) // done already: nothing to queue
        #expect(session.engine.tasks[id]?.status == .done)

        await rig.shell.account.signOut()
        #expect(!(await host.completeTask(ReminderTarget(taskId: id, occurrence: nil)))) // the session ended
    }

    @Test func signOutClearsOurNotificationsBeforeTheWipe() async throws {
        let rig = try ShellRig()
        defer { rig.remove() }
        let id = Ids.uuidv7()
        _ = try await rig.ready(seededSnapshot(tasks: [seededTask(id)]))
        try await rig.reminderCenter.add(reminderRequest("tp.reminder.\(id).-.1", task: id))
        try await rig.reminderCenter.add(reminderRequest("another.feature", task: id))
        rig.reminderCenter.deliveredIds = ["tp.reminder.\(id).-.0", "another.delivered"]

        await rig.shell.account.signOut()
        #expect(Array(rig.reminderCenter.requests.keys) == ["another.feature"])
        #expect(rig.reminderCenter.deliveredIds == ["another.delivered"])
    }

    @Test func theReminderZoneIsWrittenOnceWhenTheDeviceZoneDiffers() async throws {
        let rig = try ShellRig()
        defer { rig.remove() }
        rig.zone = "Europe/Berlin"
        let session = try await rig.ready(seededSnapshot(tasks: [remindedTask(Ids.uuidv7())], timezone: "UTC"))
        #expect(await eventually(rig) { session.engine.settings?.timezone == "Europe/Berlin" })
        #expect(rig.defaults.string(forKey: ReminderZone.writtenKey) == "Europe/Berlin")

        // Another device (or the web) chose a zone: this device leaves it until its own zone changes.
        session.planner.run(SettingsCommands.timeZone, "Pacific/Auckland")
        rig.shell.syncReminderZone(session)
        #expect(session.engine.settings?.timezone == "Pacific/Auckland")

        rig.zone = "Asia/Tokyo"
        rig.shell.syncReminderZone(session)
        #expect(session.engine.settings?.timezone == "Asia/Tokyo")
        rig.shell.syncReminderZone(session)
        #expect(rig.defaults.string(forKey: ReminderZone.writtenKey) == "Asia/Tokyo")
    }

    @Test func noReminderZoneIsWrittenWithoutReminders() async throws {
        let rig = try ShellRig()
        defer { rig.remove() }
        rig.zone = "Europe/Berlin"
        let session = try await rig.ready(seededSnapshot(tasks: [seededTask(Ids.uuidv7())], timezone: "UTC"))
        rig.shell.syncReminderZone(session)
        #expect(session.engine.settings?.timezone == "UTC")
        #expect(rig.defaults.string(forKey: ReminderZone.writtenKey) == nil)
    }
}

@MainActor
@Suite(.serialized)
struct UndoSurfaceTests {
    @Test func aDeleteSaysSoAndItsUndoBringsTheTaskBack() async throws {
        let rig = try ShellRig()
        defer { rig.remove() }
        let id = Ids.uuidv7()
        let session = try await rig.ready(seededSnapshot(tasks: [seededTask(id)]))
        let commands = session.commands

        commands.run(TaskCloseCommands.delete, Subject(id))
        #expect(session.engine.tasks[id]?.hasDeletedAt == true)
        #expect(await eventually(rig) { commands.snackbar.current?.actionLabel != nil })

        commands.snackbar.performAction()
        #expect(await eventually(rig) { session.engine.tasks[id]?.hasDeletedAt == false })
        #expect(commands.snackbar.current == nil)
    }

    @Test func aCommandThatFailsSaysSoWithoutAnAction() async throws {
        let rig = try ShellRig()
        defer { rig.remove() }
        let session = try await rig.ready()
        struct Broken: Error {}
        let failing = Command<Void>("test.fail", "Fail") { _, _ in throw Broken() }

        guard case .failed = session.commands.run(failing, ()) else {
            Issue.record("the command did not fail")
            return
        }
        #expect(await eventually(rig) { session.commands.snackbar.current != nil })
        #expect(session.commands.snackbar.current?.actionLabel == nil)
    }

    @Test func aCaptureIsNoNoticeAndTheSessionsEndTakesTheNoticeAway() async throws {
        let rig = try ShellRig()
        defer { rig.remove() }
        let id = Ids.uuidv7()
        try rig.group.captureQueue.append(captureEntry("quiet"))
        let session = try await rig.ready(seededSnapshot(tasks: [seededTask(id)]))
        await rig.settle()
        #expect(session.commands.snackbar.current == nil)

        session.commands.run(TaskCloseCommands.toggleDone, Subject(id))
        #expect(await eventually(rig) { session.commands.snackbar.current != nil })
        await rig.shell.account.signOut()
        #expect(session.commands.snackbar.current == nil)
    }
}
