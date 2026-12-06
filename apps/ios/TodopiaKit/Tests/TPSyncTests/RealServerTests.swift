// Port of apps/android/sync/src/test/kotlin/com/todopia/sync/RealServerTest.kt: the engine against the real Go server
// and Postgres (`make test-ios-sync`, scripts/ios-sync-it.sh): two devices of one user exchange mutations and deltas
// over the real WebSocket with a bearer session, a restart hydrates from SQLite, and revoking the session stops them.
// Skipped unless TP_SYNC_SERVER is set.
import Foundation
import Testing
@testable import TPSync
import TPCore
import TPProto

private let env = ProcessInfo.processInfo.environment

@MainActor
@Suite(.serialized, .enabled(if: env["TP_SYNC_SERVER"] != nil, "set TP_SYNC_SERVER (scripts/ios-sync-it.sh)"))
struct RealServerTests {
    private let url = env["TP_SYNC_SERVER"] ?? ""
    private let token = env["TP_SYNC_IT_TOKEN"] ?? ""
    private let userID = env["TP_SYNC_IT_USER"] ?? ""
    private let workspaceID = env["TP_SYNC_IT_WORKSPACE"] ?? ""
    private let inboxID = env["TP_SYNC_IT_INBOX"] ?? ""

    private func engine(_ file: String, _ net: URLSessionNetwork) -> Engine {
        let token = self.token
        return Engine(
            config: EngineConfig(baseURL: url, workspaceID: workspaceID, userID: userID) { token },
            persistence: SqlitePersistence(path: file),
            network: net.network
        )
    }

    private func until(_ what: String, seconds: Double = 15, _ check: () -> Bool) async throws {
        let deadline = ContinuousClock.now + .milliseconds(Int(seconds * 1000))
        while !check() {
            if ContinuousClock.now > deadline { throw NetworkError("timed out waiting for: \(what)") }
            try await Task.sleep(for: .milliseconds(50))
        }
    }

    @Test func twoDevicesConvergeOverTheRealServerAndARevokedSessionStopsThem() async throws {
        let dir = try TempDir("tp-sync-it")
        defer { dir.remove() }
        let net = URLSessionNetwork()
        defer { net.invalidate() }
        let a = engine(dir.file("a.db"), net)
        let b = engine(dir.file("b.db"), net)
        try await a.hydrate()
        try await b.hydrate()
        a.start()
        b.start()
        try await until("both synced") { a.status == .synced && b.status == .synced }
        try await until("the inbox arrived on b") { b.lists[inboxID] != nil }
        #expect(b.lists[inboxID]?.kind == .inbox)

        // A list and a task created on a, seen live on b, acked on a.
        let listID = Ids.uuidv7()
        let taskID = Ids.uuidv7()
        try a.mutate([
            mut(Ids.uuidv7(), .create, listID, PbList.with {
                $0.id = listID
                $0.name = "Errands"
                $0.sortKey = "V"
                $0.kind = .custom
                $0.color = "green"
            }, ["name", "parent_id", "color", "emoji", "sort_key", "kind"]),
            mut(Ids.uuidv7(), .create, taskID, PbTask.with {
                $0.id = taskID
                $0.listID = listID
                $0.title = "Buy milk"
                $0.status = .todo
                $0.scheduleKind = .none
                $0.sortKey = "V"
            }, ["list_id", "title", "status", "priority", "schedule_kind", "sort_key"]),
        ])
        try await until("b received the task") { b.tasks[taskID]?.title == "Buy milk" }
        try await until("a's outbox drained") { a.pending == 0 }
        #expect(b.tasks[taskID]?.hasCreatedAt == true, "the server stamps created_at")

        // A field edit on b reaches a (field-level LWW, full-row delta).
        try b.mutate([mut(Ids.uuidv7(), .update, taskID, PbTask.with { $0.title = "Buy oat milk" }, ["title"])])
        try await until("a saw the rename") { a.tasks[taskID]?.title == "Buy oat milk" }

        // A trash on a reaches b with the batch id.
        let batch = Ids.uuidv7()
        try a.mutate([mut(Ids.uuidv7(), .delete, taskID, batch: batch, entity: .task)])
        try await until("b saw the trash") { b.tasks[taskID]?.hasDeletedAt == true }
        #expect(b.tasks[taskID]?.trashBatchID == batch)
        await a.flush()

        // A third device starts from a's database without the network and shows the same state.
        a.stop()
        let c = engine(dir.file("a.db"), net)
        try await c.hydrate()
        #expect(c.tasks[taskID]?.title == "Buy oat milk")
        #expect(c.lists[listID]?.name == "Errands")

        // Revoking the session (sign out with the bearer) closes b's socket with 4401: the session is lost.
        var signOut = URLRequest(url: try #require(URL(string: "\(url)/api/auth/signout")))
        signOut.httpMethod = "POST"
        signOut.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        signOut.setValue("native", forHTTPHeaderField: "X-TP-Client")
        let (_, response) = try await URLSession.shared.data(for: signOut)
        #expect((response as? HTTPURLResponse)?.statusCode == 204)
        try await until("b lost its session") { b.status == .sessionLost }
        b.stop()
        await a.close()
        await b.close()
        await c.close()
    }
}
