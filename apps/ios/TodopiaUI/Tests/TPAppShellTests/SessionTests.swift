// The signed-in session's lifecycle (Android's PlannerSession / AppGraph behaviour): sign-in makes a session that
// hydrates off the main actor, sign-out and another user's sign-in wipe, a lost session halts and reports.
import Foundation
import Testing
import TPAccount
import TPAuth
import TPCore
import TPProto
import TPShared
import TPSync
@testable import TPAppShell

@MainActor
@Suite(.serialized)
struct SessionTests {
    @Test func aStoredAccountOpensASessionThatHydratesFromThePreparedRead() async throws {
        let rig = try ShellRig()
        defer { rig.remove() }
        await rig.launch()
        let session = try #require(rig.shell.session)
        #expect(session.account == accountA)
        #expect(session.isHydrated)
        #expect(session.engine.isHydrated)
        // One read of the database: the session took the read the launch prepared before the account was confirmed.
        #expect(rig.counter["load"] == 1)
        #expect(FileManager.default.fileExists(
            atPath: rig.databaseDirectory(userA).appendingPathComponent(DatabaseLocations.fileName).path
        ))
    }

    @Test func signedOutAtLaunchHasNoSession() async throws {
        let rig = try ShellRig(stored: nil)
        defer { rig.remove() }
        await rig.launch()
        #expect(rig.shell.account.state == .signedOut)
        #expect(rig.shell.session == nil)
        #expect(rig.counter["load"] == 0)
    }

    @Test func signingInOpensASessionAtOnce() async throws {
        let rig = try ShellRig(stored: nil)
        defer { rig.remove() }
        await rig.launch()
        rig.auth.route("POST", "signin", 200, sessionJSON(user: userB, workspace: workspaceB, token: tokenB))
        let result = await rig.shell.account.signIn(email: "b@example.com", password: "correct horse")
        #expect(result.value != nil)
        let session = try #require(rig.shell.session)
        #expect(session.account.userId == userB)
        await session.awaitHydrated()
        #expect(session.isHydrated)
    }

    @Test func signOutClosesTheSessionDeletesTheDatabaseAndTheQueuesAndWritesTheSignedOutSnapshot() async throws {
        let rig = try ShellRig()
        defer { rig.remove() }
        await rig.launch()
        let session = try #require(rig.shell.session)
        try rig.group.captureQueue.append(captureEntry("buy milk"))
        try rig.group.actionQueue.append(ActionEntry(id: Ids.uuidv7(), kind: .complete, task: Ids.uuidv7(), occ: nil, at: 1))
        try Data("{}".utf8).write(to: rig.group.snapshotStore.url)

        await rig.shell.account.signOut()

        #expect(rig.shell.account.state == .signedOut)
        #expect(rig.shell.session == nil)
        #expect(!session.engine.isHydrated || session.engine.tasks.isEmpty)
        #expect(rig.counter["wipe"] == 1)
        #expect(!FileManager.default.fileExists(atPath: rig.databases.path))
        #expect(try rig.group.captureQueue.peek().isEmpty)
        #expect(try rig.group.actionQueue.peek().isEmpty)
        let snapshot = try #require(rig.group.snapshotStore.read())
        #expect(!snapshot.signedIn)
        #expect(snapshot.days.isEmpty)
        #expect(rig.widgetReloads == 1)
        #expect(rig.networksReleased == 1)
        // The file work ran inside a background-task assertion, and every assertion ended.
        #expect(rig.assertions.begun.contains("shell.wipe"))
        #expect(rig.assertions.open.isEmpty)
    }

    @Test func aSignOutWithNothingOnDiskStillSucceeds() async throws {
        let rig = try ShellRig()
        defer { rig.remove() }
        await rig.launch()
        try FileManager.default.removeItem(at: rig.databases) // nothing to delete is not a failure
        await rig.shell.account.signOut()
        #expect(rig.shell.account.state == .signedOut)
        #expect(rig.widgetReloads == 1)
    }

    @Test func anotherUsersSignInWipesTheFirstUsersDataFirst() async throws {
        let rig = try ShellRig()
        defer { rig.remove() }
        await rig.launch()
        let first = try #require(rig.shell.session)
        try rig.group.captureQueue.append(captureEntry("A's thought"))
        rig.shell.account.onSessionLost(token: tokenA)
        #expect(await eventually(rig) { rig.shell.account.state == .sessionLost(accountA) })
        #expect(rig.shell.session === first) // a lost session keeps its local data

        rig.auth.route("POST", "signin", 200, sessionJSON(user: userB, workspace: workspaceB, token: tokenB))
        let result = await rig.shell.account.signIn(email: "b@example.com", password: "correct horse")
        #expect(result.value != nil)

        let second = try #require(rig.shell.session)
        #expect(second !== first)
        #expect(second.account.userId == userB)
        #expect(!FileManager.default.fileExists(atPath: rig.databaseDirectory(userA).path))
        #expect(try rig.group.captureQueue.peek().isEmpty)
        await second.awaitHydrated()
        #expect(second.isHydrated)
    }

    @Test func theSameUserSigningInAgainResumesTheSameSession() async throws {
        let rig = try ShellRig()
        defer { rig.remove() }
        await rig.launch()
        let first = try #require(rig.shell.session)
        rig.shell.account.onSessionLost(token: tokenA)
        #expect(await eventually(rig) { rig.shell.account.state == .sessionLost(accountA) })
        rig.auth.route("POST", "signin", 200, sessionJSON(user: userA, workspace: workspaceA, token: tokenB))
        _ = await rig.shell.account.signIn(email: "a@example.com", password: "correct horse")
        #expect(rig.shell.session === first)
        #expect(first.account.token == tokenB)
        #expect(rig.counter["wipe"] == 0)
    }

    @Test func theEnginesLostSessionReachesTheAccount() async throws {
        let rig = try ShellRig()
        defer { rig.remove() }
        rig.http.bootstrapStatus = 401
        await rig.launch()
        let session = try #require(rig.shell.session)
        rig.scheduler.runCurrent() // the link's first attempt: the bootstrap answers 401
        #expect(await eventually(rig) { rig.shell.account.state == .sessionLost(accountA) })
        #expect(session.status == .sessionLost)
        #expect(rig.shell.session === session) // the data stays for the same user's next sign-in
    }

    @Test func anUnreadableDatabaseIsDroppedAndTheAccountBootstrapsAfresh() async throws {
        let rig = try ShellRig()
        defer { rig.remove() }
        let dir = rig.databaseDirectory(userA)
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        try Data(repeating: 0x5A, count: 8192).write(to: dir.appendingPathComponent(DatabaseLocations.fileName))
        await rig.launch()
        #expect(await eventually(rig) { rig.shell.session?.isHydrated == true })
        let session = try #require(rig.shell.session)
        #expect(session.engine.tasks.isEmpty)
        #expect(rig.shell.reopen == nil)
    }

    @Test func aDatabaseLockedBeforeTheFirstUnlockIsKeptAndOpenedLater() async throws {
        let rig = try ShellRig()
        defer { rig.remove() }
        let dir = rig.databaseDirectory(userA)
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        let file = dir.appendingPathComponent(DatabaseLocations.fileName)
        try Data(repeating: 0x5A, count: 8192).write(to: file) // unreadable, as a locked file is
        rig.protectedData = false
        await rig.launch()
        #expect(await eventually(rig) { rig.shell.reopen == accountA })
        #expect(rig.shell.session == nil)
        #expect(FileManager.default.fileExists(atPath: file.path)) // never deleted while locked

        try FileManager.default.removeItem(at: file) // the first unlock: the file reads (here: a fresh one)
        rig.protectedData = true
        rig.shell.protectedDataBecameAvailable()
        let session = try #require(rig.shell.session)
        await session.awaitHydrated()
        #expect(session.isHydrated)
        #expect(rig.shell.reopen == nil)
    }

    @Test func theCaptureDrainKeepsEntriesUntilASinkTakesThem() async throws {
        let rig = try ShellRig()
        defer { rig.remove() }
        await rig.launch()
        let session = try #require(rig.shell.session)
        let entry = captureEntry("call the bank")
        try rig.group.captureQueue.append(entry)

        let refusing = RecordingSink(accepts: false)
        await CaptureQueueDrain(queue: rig.group.captureQueue, sink: refusing, assertions: rig.assertions)
            .drain(into: session)
        #expect(try rig.group.captureQueue.peek() == [entry]) // a refusal keeps the entry

        let sink = RecordingSink()
        await CaptureQueueDrain(queue: rig.group.captureQueue, sink: sink, assertions: rig.assertions)
            .drain(into: session)
        #expect(sink.taken == [entry])
        #expect(try rig.group.captureQueue.peek().isEmpty)
        #expect(rig.assertions.begun.contains("capture.peek"))
        #expect(rig.assertions.begun.contains("capture.drain"))
        #expect(rig.assertions.open.isEmpty)
    }

    @Test func databaseDirectoriesNeverLeaveTheRoot() {
        #expect(DatabaseLocations.component(userA.uppercased()) == userA)
        #expect(DatabaseLocations.component("../etc") == "_%2E%2E%2Fetc")
        #expect(!DatabaseLocations.component("").isEmpty)
    }
}

@MainActor
final class RecordingSink: CaptureSink {
    private let accepts: Bool
    private(set) var taken: [CaptureEntry] = []

    init(accepts: Bool = true) { self.accepts = accepts }

    func take(_ entry: CaptureEntry, into session: PlannerSession) -> Bool {
        if accepts { taken.append(entry) }
        return accepts
    }
}
